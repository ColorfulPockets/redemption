const crypto = require("node:crypto");
const { route, validatePolicy } = require("./policy.cjs");

class AdmissionError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

class MediaController {
  constructor(router, members) {
    this.router = router;
    this.members = new Map(members.map((member) => [member.id, { ...member }]));
    if (this.members.size !== members.length)
      throw new TypeError("Duplicate identity");
    this.credentials = new Map();
    this.transports = new Map();
    this.producers = new Map();
    this.consumers = new Map();
    this.epoch = 0;
    this.pending = Promise.resolve();
  }

  // Every async media operation and trusted policy change shares this lock.
  async exclusive(work) {
    const previous = this.pending;
    let release;
    this.pending = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  issueCredential(id, ttlMs = 60_000) {
    if (!this.members.get(id)?.audio || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new AdmissionError(403, "INELIGIBLE_MEMBER");
    }
    const token = crypto.randomBytes(32).toString("hex");
    this.credentials.set(token, { id, expires: Date.now() + ttlMs });
    return token;
  }

  authenticate(token) {
    const credential = this.credentials.get(token);
    if (!credential || credential.expires <= Date.now()) {
      throw new AdmissionError(401, "INVALID_CREDENTIAL");
    }
    return credential.id;
  }

  setPolicy(policy) {
    return this.exclusive(() => {
      validatePolicy(policy, this.members);
      this.policy = structuredClone(policy);
      this.epoch++;
      const revoked = [];
      for (const [id, entry] of this.consumers) {
        if (!this.eligibility(entry.source, entry.owner).allowed) {
          entry.consumer.close();
          this.consumers.delete(id);
          revoked.push(id);
        }
      }
      return { epoch: this.epoch, revoked };
    });
  }

  eligibility(source, listener) {
    if (!this.policy) return { allowed: false, gain: 0 };
    return route(this.policy, this.members, source, listener);
  }

  revokeMember(owner) {
    return this.exclusive(() => {
      if (!this.members.has(owner))
        throw new AdmissionError(403, "INELIGIBLE_MEMBER");
      for (const [id, entry] of this.consumers) {
        if (entry.owner === owner || entry.source === owner) {
          entry.consumer.close();
          this.consumers.delete(id);
        }
      }
      for (const [id, entry] of this.producers) {
        if (entry.owner === owner) {
          entry.producer.close();
          this.producers.delete(id);
        }
      }
      for (const [id, entry] of this.transports) {
        if (entry.owner === owner) {
          entry.transport.close();
          this.transports.delete(id);
        }
      }
      for (const [token, credential] of this.credentials) {
        if (credential.id === owner) this.credentials.delete(token);
      }
    });
  }

  ownedTransport(id, owner, direction) {
    const entry = this.transports.get(id);
    if (
      !entry ||
      entry.owner !== owner ||
      (direction && entry.direction !== direction)
    ) {
      throw new AdmissionError(403, "TRANSPORT_OWNERSHIP");
    }
    return entry.transport;
  }

  checkEpoch(epoch) {
    if (epoch !== this.epoch) throw new AdmissionError(409, "STALE_EPOCH");
  }

  request(token, method, params) {
    return this.exclusive(async () => {
      const owner = this.authenticate(token);
      switch (method) {
        case "join":
          return {
            identity: owner,
            epoch: this.epoch,
            rtpCapabilities: this.router.rtpCapabilities,
          };
        case "createTransport": {
          if (!["send", "recv"].includes(params.direction)) {
            throw new AdmissionError(400, "INVALID_DIRECTION");
          }
          if (
            [...this.transports.values()].some(
              (entry) =>
                entry.owner === owner && entry.direction === params.direction,
            )
          ) {
            throw new AdmissionError(409, "TRANSPORT_EXISTS");
          }
          const transport = await this.router.createWebRtcTransport({
            listenInfos: [{ protocol: "udp", ip: "127.0.0.1" }],
            enableSctp: false,
          });
          this.transports.set(transport.id, {
            owner,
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
          const transport = this.ownedTransport(params.transportId, owner);
          await transport.connect({ dtlsParameters: params.dtlsParameters });
          return {};
        }
        case "produce": {
          const transport = this.ownedTransport(
            params.transportId,
            owner,
            "send",
          );
          if (params.kind !== "audio")
            throw new AdmissionError(403, "AUDIO_ONLY");
          if (
            [...this.producers.values()].some((entry) => entry.owner === owner)
          ) {
            throw new AdmissionError(409, "PRODUCER_EXISTS");
          }
          const producer = await transport.produce({
            kind: "audio",
            rtpParameters: params.rtpParameters,
          });
          this.producers.set(producer.id, { owner, producer });
          return { id: producer.id };
        }
        case "consume": {
          this.checkEpoch(params.epoch);
          const transport = this.ownedTransport(
            params.transportId,
            owner,
            "recv",
          );
          const producer = this.producers.get(params.producerId);
          if (!producer || !this.eligibility(producer.owner, owner).allowed) {
            throw new AdmissionError(403, "MEDIA_DENIED");
          }
          if (
            [...this.consumers.values()].some(
              (entry) =>
                entry.owner === owner && entry.source === producer.owner,
            )
          ) {
            throw new AdmissionError(409, "CONSUMER_EXISTS");
          }
          if (
            !this.router.canConsume({
              producerId: params.producerId,
              rtpCapabilities: params.rtpCapabilities,
            })
          )
            throw new AdmissionError(400, "INCOMPATIBLE_CODECS");
          const consumer = await transport.consume({
            producerId: params.producerId,
            rtpCapabilities: params.rtpCapabilities,
            paused: true,
          });
          this.consumers.set(consumer.id, {
            owner,
            source: producer.owner,
            consumer,
          });
          return {
            id: consumer.id,
            producerId: params.producerId,
            kind: consumer.kind,
            rtpParameters: consumer.rtpParameters,
            epoch: this.epoch,
            gain: this.eligibility(producer.owner, owner).gain,
          };
        }
        case "resume": {
          this.checkEpoch(params.epoch);
          const entry = this.consumers.get(params.consumerId);
          if (!entry || entry.owner !== owner) {
            throw new AdmissionError(403, "CONSUMER_OWNERSHIP");
          }
          if (!this.eligibility(entry.source, owner).allowed) {
            throw new AdmissionError(403, "MEDIA_DENIED");
          }
          await entry.consumer.resume();
          return {};
        }
        default:
          throw new AdmissionError(400, "UNKNOWN_METHOD");
      }
    });
  }

  close() {
    for (const entry of this.transports.values()) entry.transport.close();
    this.transports.clear();
    this.producers.clear();
    this.consumers.clear();
    this.credentials.clear();
  }
}

module.exports = { MediaController, AdmissionError };
