const { route, BACKGROUND_GAIN } = require("./media-prototype/policy.cjs");
const { WORLD, inside } = require("./spatial.cjs");
const { randomUUID } = require("node:crypto");

class AudioError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

class AudioRoom {
  constructor(spatial, routerPromise, options = {}) {
    this.spatial = spatial;
    this.routerPromise = routerPromise;
    this.listenIp = options.listenIp || "127.0.0.1";
    this.announcedAddress = options.announcedAddress;
    this.iceServers = options.iceServers || [];
    this.send =
      options.send || ((ws, message) => ws.send(JSON.stringify(message)));
    this.now = options.now || Date.now;
    this.setTimer = options.setTimer || setTimeout;
    this.clearTimer = options.clearTimer || clearTimeout;
    this.pending = Promise.resolve();
    this.policyPending = 0;
    this.epoch = 1;
    this.joined = new Map();
    this.transports = new Map();
    this.producers = new Map();
    this.consumers = new Map();
    this.invites = new Map();
    this.pairs = new Map();
    this.pairTimers = new Map();
    this.muted = new Map();
    this.notices = new Map();
    this.failed = false;
    this.phaseKey = this.currentPhaseKey();
    this.routerPromise
      .then((router) => {
        if (this.failed) router.close?.();
      })
      .catch(() => {});
  }
  enqueue(fn) {
    const result = this.pending.then(fn);
    this.pending = result.catch(() => {});
    return result;
  }
  invalidate() {
    this.epoch++;
    for (const { consumer } of this.consumers.values()) consumer.close();
    this.consumers.clear();
  }
  member(id, ws) {
    return this.spatial.members.get(id)?.connection === ws;
  }
  check(id, ws, epoch) {
    if (this.failed) throw new AudioError("MEDIA_UNAVAILABLE");
    if (!this.member(id, ws)) throw new AudioError("NOT_SPATIAL_MEMBER");
    if (epoch !== this.epoch) throw new AudioError("STALE_EPOCH");
  }
  gain(source, listener) {
    if (
      this.failed ||
      source === listener ||
      !this.joined.has(source) ||
      !this.joined.has(listener) ||
      !this.spatial.members.has(source) ||
      !this.spatial.members.has(listener)
    )
      return null;
    if (this.spatial.night)
      return this.awake(source) && this.awake(listener) ? 0 : null;
    const a = this.spatial.positions.get(source),
      b = this.spatial.positions.get(listener);
    if (!a || !b) return null;
    const partner = this.pairs.get(source);
    if (partner) return partner === listener ? 0 : null;
    if (a.inCircle && b.inCircle)
      return this.pairs.has(listener) ? 20 * Math.log10(BACKGROUND_GAIN) : 0;
    // The prototype's circle is geometric; spatial membership is hysteretic.
    // For the boundary strip calculate its ordinary proximity rule directly.
    const bothGeometricallyInside = [a, b].every(
      (p) =>
        Math.hypot(p.x - WORLD.circle.x, p.y - WORLD.circle.y) <=
        WORLD.circle.radius,
    );
    let gain;
    if (bothGeometricallyInside) {
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      gain = d < WORLD.radius ? 1 - d / WORLD.radius : 0;
    } else {
      const policy = {
        phase: "day",
        radius: WORLD.radius,
        circle: WORLD.circle,
        positions: { [source]: a, [listener]: b },
        whispers: [],
        wakeGroup: [],
      };
      gain = route(
        policy,
        new Map([
          [source, { audio: true }],
          [listener, { audio: true }],
        ]),
        source,
        listener,
      ).gain;
    }
    return gain > 0 ? 20 * Math.log10(gain) : null;
  }
  awake(id) {
    return (
      !this.spatial.night ||
      Boolean(
        this.spatial.members.has("host") && this.spatial.wakeGroup?.has(id),
      )
    );
  }
  currentPhaseKey() {
    return JSON.stringify([
      this.spatial.night,
      [...(this.spatial.wakeGroup || [])].sort(),
      this.spatial.night && this.spatial.members.has("host"),
    ]);
  }
  state(id) {
    return {
      epoch: this.epoch,
      status: this.failed ? "unavailable" : "ready",
      night: this.spatial.night,
      awake: this.awake(id),
      producers: [...this.producers.values()].flatMap(({ owner, producer }) => {
        const gainDb = this.gain(owner, id);
        return gainDb === null
          ? []
          : [{ peerId: owner, producerId: producer.id, gainDb }];
      }),
      whispers: {
        invites: [...this.invites.values()]
          .filter((i) => i.from === id || i.to === id)
          .map(({ invitationId, from, to, expiresAt }) => ({
            invitationId,
            from,
            to,
            expiresAt,
          })),
        active: [...this.pairs.keys()],
      },
      muted: this.muted.get(id) !== false,
      ...(this.notices.has(id) ? { notice: this.notices.get(id) } : {}),
    };
  }
  broadcast() {
    for (const [id, member] of this.spatial.members) {
      try {
        this.send(member.connection, ["audioState", this.state(id)]);
      } catch (error) {
        console.error("Audio state delivery failed:", error?.name || "Error");
      }
    }
    this.notices.clear();
  }
  removeInvite(key) {
    const invite = this.invites.get(key);
    if (invite) {
      this.clearTimer(invite.timer);
      this.invites.delete(key);
    }
  }
  async mute(id, notice) {
    this.muted.set(id, true);
    if (notice) this.notices.set(id, notice);
    const entry = [...this.producers.values()].find((p) => p.owner === id);
    if (entry && !entry.producer.closed) {
      try {
        await entry.producer.pause();
      } catch (error) {
        console.error("Audio producer pause failed:", error?.name || "Error");
        this.notices.set(
          id,
          "Microphone could not be muted and was closed. Rejoin audio to speak.",
        );
        try {
          entry.producer.close();
          this.producers.delete(entry.producer.id);
        } catch (closeError) {
          console.error(
            "Audio producer close failed:",
            closeError?.name || "Error",
          );
          this.fail();
        }
      }
    }
  }
  async endPair(
    id,
    notice = "Whisper ended. Your microphone is muted; unmute to speak publicly.",
  ) {
    const other = this.pairs.get(id);
    if (!other) return;
    const timer = this.pairTimers.get(id);
    if (timer) {
      this.clearTimer(timer.handle);
      this.pairTimers.delete(id);
      this.pairTimers.delete(other);
    }
    this.pairs.delete(id);
    this.pairs.delete(other);
    await this.mute(id, notice);
    await this.mute(other, notice);
  }
  async reconcile() {
    for (const [id, ws] of this.joined)
      if (!this.member(id, ws)) await this.removeMember(id);
    for (const [key, invite] of this.invites) {
      if (
        this.spatial.night ||
        !this.spatial.members.has(invite.from) ||
        !this.spatial.members.has(invite.to) ||
        !this.spatial.positions.get(invite.from)?.inCircle ||
        !this.spatial.positions.get(invite.to)?.inCircle ||
        invite.expiresAt <= this.now()
      )
        this.removeInvite(key);
    }
    for (const id of [...this.pairs.keys()]) {
      const other = this.pairs.get(id);
      if (
        other &&
        (this.spatial.night ||
          !this.spatial.members.has(id) ||
          !this.spatial.members.has(other) ||
          !this.spatial.positions.get(id)?.inCircle ||
          !this.spatial.positions.get(other)?.inCircle)
      )
        await this.endPair(id);
    }
    const phaseKey = this.currentPhaseKey();
    if (phaseKey !== this.phaseKey) {
      this.phaseKey = phaseKey;
      for (const id of this.spatial.members.keys())
        await this.mute(
          id,
          this.spatial.night
            ? this.awake(id)
              ? "Wake group changed. Your microphone is muted; unmute to speak to this group."
              : "You are sleeping. Your microphone is muted."
            : "Day has begun. Your microphone is muted; unmute to speak publicly.",
        );
    }
    for (const [id, entry] of this.transports)
      if (!this.member(entry.owner, entry.ws)) {
        entry.transport.close();
        this.transports.delete(id);
      }
    for (const [id, entry] of this.producers)
      if (!this.member(entry.owner, entry.ws)) {
        entry.producer.close();
        this.producers.delete(id);
        this.muted.delete(entry.owner);
      }
  }
  async removeMember(id) {
    await this.endPair(id);
    for (const [key, invite] of this.invites)
      if (invite.from === id || invite.to === id) this.removeInvite(key);
    for (const [key, entry] of this.transports)
      if (entry.owner === id) {
        entry.transport.close();
        this.transports.delete(key);
      }
    for (const [key, entry] of this.producers)
      if (entry.owner === id) {
        entry.producer.close();
        this.producers.delete(key);
      }
    this.joined.delete(id);
    this.muted.delete(id);
  }
  moveChangesAudio(id, params) {
    const previous = this.spatial.positions.get(id);
    if (
      this.policyPending ||
      !previous ||
      !params ||
      !Number.isFinite(params.x) ||
      !Number.isFinite(params.y)
    )
      return true;
    const next = {
      x: params.x,
      y: params.y,
      inCircle: inside(params, previous.inCircle),
    };
    if (
      previous.inCircle !== next.inCircle &&
      (this.pairs.has(id) ||
        [...this.invites.values()].some((i) => i.from === id || i.to === id))
    )
      return true;
    const before = [...this.joined.keys()].map((other) => [
      other,
      this.gain(id, other) !== null,
      this.gain(other, id) !== null,
    ]);
    this.spatial.positions.set(id, next);
    try {
      return before.some(
        ([other, outgoing, incoming]) =>
          (this.gain(id, other) !== null) !== outgoing ||
          (this.gain(other, id) !== null) !== incoming,
      );
    } finally {
      this.spatial.positions.set(id, previous);
    }
  }
  change(work, invalidate = true) {
    if (invalidate) this.invalidate();
    const epoch = this.epoch;
    this.policyPending++;
    return this.enqueue(async () => {
      try {
        await work();
      } finally {
        try {
          await this.reconcile();
          if (this.epoch === epoch) this.broadcast();
        } finally {
          this.policyPending--;
        }
      }
    });
  }
  expire(key) {
    if (!this.invites.has(key)) return;
    this.change(() => this.removeInvite(key)).catch((error) => {
      console.error(
        "Audio invitation expiration failed:",
        error?.name || "Error",
      );
      this.fail();
    });
  }
  expirePair(id, timer) {
    if (this.pairTimers.get(id) !== timer) return;
    this.change(async () => {
      if (this.pairTimers.get(id) === timer)
        await this.endPair(
          id,
          "Whisper expired. Your microphone is muted; unmute to speak publicly.",
        );
    }).catch((error) => {
      console.error("Audio whisper expiration failed:", error?.name || "Error");
      this.fail();
    });
  }
  request(id, ws, method, params = {}) {
    const policyChange =
      this.member(id, ws) &&
      this.joined.get(id) === ws &&
      (method === "leave" ||
        (method === "whisperEnd" && this.pairs.has(id)) ||
        (method === "whisperAccept" &&
          this.invites.get(params?.invitationId)?.to === id));
    if (policyChange) {
      this.invalidate();
      this.policyPending++;
    }
    const epoch = this.epoch;
    const result = this.enqueue(async () => {
      this.check(id, ws, epoch);
      if (method !== "join" && this.joined.get(id) !== ws)
        throw new AudioError("NOT_AUDIO_MEMBER");
      if (!params || typeof params !== "object" || Array.isArray(params))
        throw new AudioError("INVALID_PARAMS");
      const router = await this.routerPromise.catch(() => {
        throw new AudioError("MEDIA_UNAVAILABLE");
      });
      this.check(id, ws, epoch);
      const owned = (transportId, direction) => {
        const entry = this.transports.get(transportId);
        if (
          !entry ||
          entry.owner !== id ||
          entry.ws !== ws ||
          (direction && entry.direction !== direction)
        )
          throw new AudioError("TRANSPORT_OWNERSHIP");
        return entry.transport;
      };
      const validEpoch = () => {
        if (params.epoch !== this.epoch) throw new AudioError("STALE_EPOCH");
      };
      switch (method) {
        case "join":
          if (this.joined.get(id) === ws)
            return {
              identity: id,
              epoch: this.epoch,
              rtpCapabilities: router.rtpCapabilities,
              iceServers: this.iceServers,
            };
          this.joined.set(id, ws);
          this.muted.set(id, true);
          this.broadcast();
          return {
            identity: id,
            epoch: this.epoch,
            rtpCapabilities: router.rtpCapabilities,
            iceServers: this.iceServers,
          };
        case "leave":
          await this.removeMember(id);
          if (epoch === this.epoch) this.broadcast();
          return {};
        case "createTransport": {
          if (!["send", "recv"].includes(params.direction))
            throw new AudioError("INVALID_DIRECTION");
          if (
            [...this.transports.values()].some(
              (t) => t.owner === id && t.direction === params.direction,
            )
          )
            throw new AudioError("TRANSPORT_EXISTS");
          const info = {
            protocol: "udp",
            ip: this.listenIp,
            ...(this.announcedAddress
              ? { announcedAddress: this.announcedAddress }
              : {}),
          };
          const transport = await router.createWebRtcTransport({
            listenInfos: [info],
            enableSctp: false,
          });
          try {
            this.check(id, ws, epoch);
          } catch (e) {
            transport.close();
            throw e;
          }
          this.transports.set(transport.id, {
            owner: id,
            ws,
            direction: params.direction,
            transport,
          });
          return {
            id: transport.id,
            iceParameters: transport.iceParameters,
            iceCandidates: transport.iceCandidates,
            dtlsParameters: transport.dtlsParameters,
          };
        }
        case "connectTransport": {
          const transport = owned(params.transportId);
          await transport.connect({ dtlsParameters: params.dtlsParameters });
          this.check(id, ws, epoch);
          return {};
        }
        case "produce": {
          if (params.kind !== "audio") throw new AudioError("AUDIO_ONLY");
          if (!this.awake(id)) throw new AudioError("MEDIA_DENIED");
          if ([...this.producers.values()].some((p) => p.owner === id))
            throw new AudioError("PRODUCER_EXISTS");
          const producer = await owned(params.transportId, "send").produce({
            kind: "audio",
            rtpParameters: params.rtpParameters,
            paused: true,
          });
          try {
            this.check(id, ws, epoch);
          } catch (e) {
            producer.close();
            throw e;
          }
          this.producers.set(producer.id, { owner: id, ws, producer });
          this.muted.set(id, true);
          this.broadcast();
          return { id: producer.id };
        }
        case "consume": {
          validEpoch();
          const entry = this.producers.get(params.producerId),
            transport = owned(params.transportId, "recv");
          if (!entry || this.gain(entry.owner, id) === null)
            throw new AudioError("MEDIA_DENIED");
          if (
            [...this.consumers.values()].some(
              (c) => c.owner === id && c.source === entry.owner,
            )
          )
            throw new AudioError("CONSUMER_EXISTS");
          if (
            !router.canConsume({
              producerId: params.producerId,
              rtpCapabilities: params.rtpCapabilities,
            })
          )
            throw new AudioError("INCOMPATIBLE_CODECS");
          const consumer = await transport.consume({
            producerId: params.producerId,
            rtpCapabilities: params.rtpCapabilities,
            paused: true,
          });
          try {
            this.check(id, ws, epoch);
          } catch (e) {
            consumer.close();
            throw e;
          }
          this.consumers.set(consumer.id, {
            owner: id,
            source: entry.owner,
            consumer,
          });
          return {
            id: consumer.id,
            producerId: params.producerId,
            kind: consumer.kind,
            rtpParameters: consumer.rtpParameters,
            epoch,
            gainDb: this.gain(entry.owner, id),
          };
        }
        case "resume": {
          validEpoch();
          const entry = this.consumers.get(params.consumerId);
          if (!entry || entry.owner !== id)
            throw new AudioError("CONSUMER_OWNERSHIP");
          if (this.gain(entry.source, id) === null)
            throw new AudioError("MEDIA_DENIED");
          await entry.consumer.resume();
          try {
            this.check(id, ws, epoch);
          } catch (e) {
            entry.consumer.close();
            this.consumers.delete(params.consumerId);
            throw e;
          }
          return {};
        }
        case "setMuted": {
          if (typeof params.muted !== "boolean")
            throw new AudioError("INVALID_PARAMS");
          const entry = [...this.producers.values()].find(
            (p) => p.owner === id,
          );
          if (!entry) throw new AudioError("NO_PRODUCER");
          if (!params.muted && !this.awake(id))
            throw new AudioError("MEDIA_DENIED");
          if (!params.muted) validEpoch();
          if (params.muted) await this.mute(id);
          else {
            await entry.producer.resume();
            try {
              this.check(id, ws, epoch);
            } catch (e) {
              await this.mute(id);
              throw e;
            }
            this.muted.set(id, false);
          }
          if (epoch === this.epoch) this.broadcast();
          return {};
        }
        case "whisperInvite": {
          const to = params.targetId,
            a = this.spatial.positions.get(id),
            b = this.spatial.positions.get(to);
          if (
            this.spatial.night ||
            to === id ||
            !this.joined.has(to) ||
            !this.spatial.members.has(to) ||
            !a?.inCircle ||
            !b?.inCircle ||
            Math.hypot(a.x - b.x, a.y - b.y) > WORLD.entryRadius ||
            this.pairs.has(id) ||
            this.pairs.has(to)
          )
            throw new AudioError("WHISPER_DENIED");
          if (
            [...this.invites.values()].some(
              (i) => [i.from, i.to].includes(id) || [i.from, i.to].includes(to),
            )
          )
            throw new AudioError("WHISPER_BUSY");
          const key = randomUUID(),
            expiresAt = this.now() + 30000;
          const timer = this.setTimer(() => this.expire(key), 30000);
          timer?.unref?.();
          this.invites.set(key, {
            invitationId: key,
            from: id,
            to,
            expiresAt,
            timer,
          });
          this.broadcast();
          return { invitationId: key };
        }
        case "whisperAccept": {
          const key = params.invitationId,
            invite = this.invites.get(key),
            a = this.spatial.positions.get(id),
            b = this.spatial.positions.get(invite?.from);
          if (
            !invite ||
            invite.to !== id ||
            invite.expiresAt <= this.now() ||
            this.spatial.night ||
            this.pairs.has(id) ||
            this.pairs.has(invite.from) ||
            !this.joined.has(invite.from) ||
            !this.spatial.members.has(invite.from) ||
            !a?.inCircle ||
            !b?.inCircle ||
            Math.hypot(a.x - b.x, a.y - b.y) > WORLD.entryRadius
          )
            throw new AudioError("WHISPER_DENIED");
          const pairTimer = {};
          pairTimer.handle = this.setTimer(
            () => this.expirePair(id, pairTimer),
            30000,
          );
          pairTimer.handle?.unref?.();
          this.removeInvite(key);
          this.pairs.set(id, invite.from);
          this.pairs.set(invite.from, id);
          this.pairTimers.set(id, pairTimer);
          this.pairTimers.set(invite.from, pairTimer);
          this.broadcast();
          return {};
        }
        case "whisperDecline": {
          const key = params.invitationId;
          if (this.invites.get(key)?.to !== id)
            throw new AudioError("WHISPER_DENIED");
          this.removeInvite(key);
          this.broadcast();
          return {};
        }
        case "whisperEnd": {
          if (!this.pairs.has(id)) throw new AudioError("WHISPER_DENIED");
          await this.endPair(id);
          if (epoch === this.epoch) this.broadcast();
          return {};
        }
        default:
          throw new AudioError("UNKNOWN_METHOD");
      }
    });
    return result
      .catch((error) => {
        if (
          epoch === this.epoch &&
          ["whisperAccept", "whisperEnd", "leave"].includes(method)
        )
          this.broadcast();
        throw error;
      })
      .finally(() => {
        if (policyChange) this.policyPending--;
      });
  }
  fail() {
    if (this.failed) return;
    this.failed = true;
    this.invalidate();
    for (const entry of this.transports.values()) entry.transport.close();
    this.transports.clear();
    this.producers.clear();
    for (const key of this.invites.keys()) this.removeInvite(key);
    for (const timer of new Set(this.pairTimers.values()))
      this.clearTimer(timer.handle);
    this.pairTimers.clear();
    this.pairs.clear();
    this.broadcast();
    this.joined.clear();
    this.routerPromise.then((router) => router.close?.()).catch(() => {});
  }
  close() {
    this.fail();
  }
}

function createAudioService(options = {}) {
  const rooms = new Map();
  let worker,
    closed = false;
  const workerPromise = Promise.resolve()
    .then(() => (options.mediasoup || require("mediasoup")).createWorker())
    .then((w) => {
      worker = w;
      if (closed) {
        w.close();
        throw new Error("Audio service is closed");
      }
      w.on("died", () => {
        console.error("mediasoup worker died; audio disabled");
        for (const room of rooms.values()) room.fail();
      });
      return w;
    });
  workerPromise.catch((error) => {
    console.error("mediasoup startup failed:", error.message);
    for (const room of rooms.values()) room.fail();
  });
  return {
    room(channel, spatial) {
      if (!rooms.has(channel)) {
        const router = workerPromise.then((w) =>
          w.createRouter({
            mediaCodecs: [
              {
                kind: "audio",
                mimeType: "audio/opus",
                clockRate: 48000,
                channels: 2,
              },
            ],
          }),
        );
        const room = new AudioRoom(spatial, router, options);
        router.catch((error) => {
          console.error("mediasoup router failed:", error.message);
          room.fail();
        });
        rooms.set(channel, room);
      }
      return rooms.get(channel);
    },
    delete(channel) {
      const room = rooms.get(channel);
      if (room) room.close();
      rooms.delete(channel);
    },
    close() {
      closed = true;
      for (const room of rooms.values()) room.close();
      rooms.clear();
      worker?.close();
    },
  };
}
module.exports = { AudioRoom, AudioError, createAudioService };
