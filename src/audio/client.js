import { Device } from "mediasoup-client";

export const REQUEST_TIMEOUT = 10000;

export class AudioClient {
  constructor({ commit, update, DeviceClass = Device, mediaDevices, Context }) {
    this.commit = commit;
    this.update = update;
    this.DeviceClass = DeviceClass;
    this.mediaDevices = mediaDevices || navigator.mediaDevices;
    this.Context = Context || window.AudioContext || window.webkitAudioContext;
    this.pending = new Map();
    this.consumers = new Map();
    this.inflight = new Map();
    this.failedConsumers = new Map();
    this.serial = 0;
    this.muteRevision = 0;
    this.generation = 0;
    this.epoch = null;
    this.joined = false;
    this.intent = false;
    this.muted = true;
  }

  request(method, params = {}) {
    const requestId = `${Date.now()}-${++this.serial}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Audio request ${method} timed out.`));
      }, REQUEST_TIMEOUT);
      this.pending.set(requestId, { resolve, reject, timer });
      this.commit("audio/request", { requestId, method, params });
    });
  }

  response({ requestId, result, error }) {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);
    if (error) {
      const failure = new Error(error.message || String(error));
      failure.code = error.code;
      pending.reject(failure);
    } else pending.resolve(result);
  }

  async devices() {
    if (!this.mediaDevices?.enumerateDevices) return [];
    return (await this.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === "audioinput")
      .map(({ deviceId, label }) => ({ deviceId, label }));
  }

  async join({ listenOnly = false, deviceId = "" } = {}) {
    if (this.joined || this.joining) return;
    this.intent = true;
    this.joining = true;
    const generation = ++this.generation;
    this.update({ status: "Joining audio…", error: "", muted: true });
    try {
      if (!this.Context) throw new Error("Web Audio is not available.");
      if (!this.context || this.context.state === "closed")
        this.context = new this.Context();
      try {
        await this.context.resume();
      } catch (error) {
        this.update({
          playbackBlocked: true,
          error: `Audio playback blocked: ${error.message}. Select Resume audio playback.`,
        });
      }
      this.check(generation);
      let microphoneError = "";
      if (!listenOnly) {
        try {
          if (!this.mediaDevices?.getUserMedia)
            throw new Error("Microphone access is unavailable.");
          const stream = await this.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            },
            video: false,
          });
          if (generation !== this.generation) {
            stream.getTracks().forEach((track) => track.stop());
            this.check(generation);
          }
          this.stream = stream;
          this.track = this.stream.getAudioTracks()[0];
          if (!this.track) throw new Error("No microphone track was returned.");
          this.track.enabled = false;
          this.track.addEventListener("ended", this.trackEnded);
        } catch (error) {
          if (generation !== this.generation) throw error;
          this.stream?.getTracks().forEach((track) => track.stop());
          this.stream = null;
          this.track = null;
          microphoneError = `Microphone unavailable: ${error.message}. Joined listen-only.`;
        }
      }
      const joined = await this.request("join");
      this.check(generation);
      this.epoch = joined.epoch;
      this.device = new this.DeviceClass();
      await this.device.load({ routerRtpCapabilities: joined.rtpCapabilities });
      this.check(generation);
      const receive = await this.request("createTransport", {
        direction: "recv",
      });
      this.check(generation);
      this.recv = this.device.createRecvTransport({
        ...receive,
        iceServers: joined.iceServers,
      });
      this.bindTransport(this.recv, generation);
      if (this.track) {
        const send = await this.request("createTransport", {
          direction: "send",
        });
        this.check(generation);
        this.send = this.device.createSendTransport({
          ...send,
          iceServers: joined.iceServers,
        });
        this.bindTransport(this.send, generation);
        this.send.on("produce", ({ kind, rtpParameters }, resolve, reject) => {
          this.request("produce", {
            transportId: this.send.id,
            kind,
            rtpParameters,
          }).then(resolve, reject);
        });
        const producer = await this.send.produce({
          track: this.track,
          codecOptions: {
            opusStereo: false,
            opusDtx: true,
            opusMaxAverageBitrate: 32000,
          },
        });
        if (generation !== this.generation) {
          producer.close();
          this.check(generation);
        }
        this.producer = producer;
        this.check(generation);
        this.setupInputMeter();
      }
      this.joined = true;
      this.update({
        joined: true,
        muted: true,
        listenOnly: !this.track,
        status:
          microphoneError ||
          (this.track ? "Microphone muted." : "Listen-only audio."),
        ...(microphoneError ? { error: microphoneError } : {}),
      });
      if (this.latestState) this.state(this.latestState);
      this.startMeter();
    } catch (error) {
      if (generation === this.generation) {
        this.intent = false;
        this.cleanup({ notify: true });
        this.update({
          error: `Audio could not join: ${error.message}`,
          status: "",
        });
      }
    } finally {
      if (generation === this.generation) this.joining = false;
    }
  }

  check(generation) {
    if (generation !== this.generation) throw new Error("Audio session ended.");
  }

  bindTransport(transport, generation) {
    transport.on("connect", ({ dtlsParameters }, resolve, reject) => {
      this.request("connectTransport", {
        transportId: transport.id,
        dtlsParameters,
      }).then(resolve, reject);
    });
    transport.on("connectionstatechange", (state) => {
      if (
        generation === this.generation &&
        (state === "failed" || state === "closed")
      ) {
        this.intent = false;
        this.cleanup({ notify: true });
        this.update({
          error: `Audio transport ${state}. Rejoin audio to try again.`,
        });
      }
    });
  }

  trackEnded = () => {
    this.intent = false;
    this.cleanup({ notify: true });
    this.update({
      error: "Microphone disconnected. Rejoin audio to try again.",
    });
  };

  async setMuted(muted) {
    if (!this.joined || !this.track || !this.producer) return;
    const revision = ++this.muteRevision;
    if (muted) this.track.enabled = false;
    try {
      await this.request("setMuted", { muted, epoch: this.epoch });
      if (!this.joined || revision !== this.muteRevision) return;
      this.muted = muted;
      this.track.enabled = !muted;
      this.update({
        muted,
        status: muted ? "Microphone muted." : "Microphone on.",
        error: "",
      });
    } catch (error) {
      if (!this.joined || revision !== this.muteRevision) return;
      if (this.track) this.track.enabled = false;
      this.muted = true;
      this.update({
        muted: true,
        error: `Could not change mute: ${error.message}`,
      });
    }
  }

  state(value) {
    this.latestState = value;
    if (!value) return;
    if (value.status === "unavailable") {
      this.cleanup();
      this.update({
        error: "Audio service is unavailable. Rejoin audio when it recovers.",
        status: "",
      });
      return;
    }
    if (value.muted && this.track) {
      if (
        !this.muted ||
        value.notice ||
        (this.epoch !== null && this.epoch !== value.epoch)
      )
        ++this.muteRevision;
      this.track.enabled = false;
      this.muted = true;
    }
    if (value.notice || value.muted) {
      this.update({
        ...(value.muted ? { muted: true } : {}),
        ...(value.notice ? { status: value.notice } : {}),
      });
    }
    const desired = new Map(
      (value.producers || []).map((p) => [p.producerId, p]),
    );
    for (const id of this.desired?.keys() || []) {
      if (!desired.has(id) || this.epoch !== value.epoch) {
        this.authorizations?.delete(id);
        this.failedConsumers.delete(id);
      }
    }
    if (!this.authorizations) this.authorizations = new Map();
    for (const id of desired.keys()) {
      if (!this.authorizations.has(id)) this.authorizations.set(id, {});
    }
    if (this.epoch !== value.epoch) {
      for (const id of this.consumers.keys()) this.removeConsumer(id);
      this.epoch = value.epoch;
    }
    for (const id of this.consumers.keys()) {
      if (!desired.has(id)) this.removeConsumer(id);
    }
    this.desired = desired;
    if (!this.joined || !this.recv) return;
    for (const [id, info] of desired) {
      const entry = this.consumers.get(id);
      if (entry) this.setGain(entry, info.gainDb);
      else if (
        !this.inflight.has(id) &&
        this.inflight.size < 4 &&
        this.failedConsumers.get(id) !== this.authorizations.get(id)
      )
        this.consume(
          info,
          value.epoch,
          this.generation,
          this.authorizations.get(id),
        );
    }
  }

  async consume(info, epoch, generation, authorization) {
    const id = info.producerId;
    const attempt = {};
    this.inflight.set(id, attempt);
    let consumer;
    const valid = () =>
      generation === this.generation &&
      epoch === this.epoch &&
      authorization === this.authorizations?.get(id) &&
      this.desired?.has(id);
    try {
      const params = await this.request("consume", {
        transportId: this.recv.id,
        producerId: id,
        rtpCapabilities: this.device.rtpCapabilities,
        epoch,
      });
      if (!valid()) return;
      consumer = await this.recv.consume(params);
      if (!valid()) {
        consumer.close();
        return;
      }
      const stream = new MediaStream([consumer.track]);
      const source = this.context.createMediaStreamSource(stream);
      const gain = this.context.createGain();
      const analyser = this.context.createAnalyser();
      gain.gain.value = 0;
      source.connect(analyser);
      analyser.connect(gain);
      gain.connect(this.context.destination);
      const element = document.createElement("audio");
      element.autoplay = true;
      element.muted = true;
      element.srcObject = stream;
      const entry = {
        consumer,
        source,
        gain,
        analyser,
        element,
        peerId: info.peerId,
      };
      this.consumers.set(id, entry);
      consumer.on("transportclose", () => this.removeConsumer(id));
      consumer.on("trackended", () => this.removeConsumer(id));
      try {
        await element.play();
      } catch (error) {
        this.update({
          playbackBlocked: true,
          error: `Audio playback blocked: ${error.message}. Select Resume audio playback.`,
        });
      }
      if (!valid()) {
        this.removeConsumer(id);
        return;
      }
      await this.request("resume", { consumerId: consumer.id, epoch });
      if (!valid()) {
        this.removeConsumer(id);
        return;
      }
      this.setGain(entry, this.desired.get(id).gainDb);
    } catch (error) {
      if (consumer) {
        if (this.consumers.get(id)?.consumer === consumer)
          this.removeConsumer(id);
        else consumer.close();
      }
      if (valid() && error.code !== "STALE_EPOCH") {
        this.failedConsumers.set(id, authorization);
        this.update({ error: `Could not receive audio: ${error.message}` });
      }
    } finally {
      if (this.inflight.get(id) === attempt) this.inflight.delete(id);
      if (generation === this.generation && this.joined && this.latestState)
        this.state(this.latestState);
    }
  }

  setGain(entry, gainDb = 0) {
    const gain = Number.isFinite(gainDb) ? Math.pow(10, gainDb / 20) : 0;
    entry.gain.gain.setTargetAtTime(gain, this.context.currentTime, 0.04);
  }

  removeConsumer(id) {
    const entry = this.consumers.get(id);
    if (!entry) return;
    this.consumers.delete(id);
    entry.gain.gain.cancelScheduledValues(this.context.currentTime);
    entry.gain.gain.setValueAtTime(0, this.context.currentTime);
    entry.source.disconnect();
    entry.analyser.disconnect();
    entry.gain.disconnect();
    entry.element.pause();
    entry.element.srcObject = null;
    entry.consumer.close();
  }

  setupInputMeter() {
    this.inputSource = this.context.createMediaStreamSource(this.stream);
    this.inputAnalyser = this.context.createAnalyser();
    this.inputSource.connect(this.inputAnalyser);
  }

  async resumePlayback() {
    try {
      await this.context?.resume();
      await Promise.all(
        [...this.consumers.values()].map((entry) => entry.element.play()),
      );
      this.update({ playbackBlocked: false, error: "" });
    } catch (error) {
      this.update({
        playbackBlocked: true,
        error: `Audio playback blocked: ${error.message}. Select Resume audio playback.`,
      });
    }
  }

  startMeter() {
    const level = (analyser) => {
      const samples = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(samples);
      return Math.sqrt(
        samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) /
          samples.length,
      );
    };
    const tick = () => {
      if (!this.joined) return;
      const speaking = {};
      for (const entry of this.consumers.values()) {
        if (level(entry.analyser) > 0.025) speaking[entry.peerId] = true;
      }
      const inputLevel = this.inputAnalyser ? level(this.inputAnalyser) : 0;
      this.update({ inputLevel, speaking });
      this.meter = setTimeout(tick, 150);
    };
    tick();
  }

  cleanup({ preserveIntent = false, notify = false } = {}) {
    const shouldNotify = notify && (this.joined || this.joining);
    ++this.generation;
    ++this.muteRevision;
    this.joined = false;
    this.joining = false;
    if (!preserveIntent) this.intent = false;
    clearTimeout(this.meter);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Audio connection ended."));
    }
    this.pending.clear();
    for (const id of this.consumers.keys()) this.removeConsumer(id);
    this.inflight.clear();
    this.failedConsumers.clear();
    this.track?.removeEventListener("ended", this.trackEnded);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.producer?.close();
    this.recv?.close();
    this.send?.close();
    this.inputSource?.disconnect();
    this.inputAnalyser?.disconnect();
    this.stream = this.track = this.producer = this.recv = this.send = null;
    this.inputSource = this.inputAnalyser = null;
    this.latestState = null;
    this.desired = null;
    this.authorizations = null;
    this.muted = true;
    this.update({
      joined: false,
      muted: true,
      inputLevel: 0,
      speaking: {},
      snapshot: null,
      playbackBlocked: false,
    });
    if (!preserveIntent && this.context) {
      const context = this.context;
      this.context = null;
      context
        .close()
        .catch((error) =>
          this.update({ error: `Audio cleanup failed: ${error.message}` }),
        );
    }
    if (shouldNotify)
      this.request("leave").catch((error) =>
        this.update({ error: `Audio leave failed: ${error.message}` }),
      );
  }

  leave() {
    this.cleanup({ notify: true });
  }
}
