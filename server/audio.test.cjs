const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AudioRoom, AudioError, createAudioService } = require("./audio.cjs");

function setup() {
  let serial = 0;
  const transports = [];
  const router = {
    rtpCapabilities: { codecs: [] },
    canConsume: () => true,
    async createWebRtcTransport() {
      const transport = {
        id: `t${++serial}`,
        closed: false,
        close() {
          this.closed = true;
        },
        async connect() {},
        async produce() {
          return {
            id: `p${++serial}`,
            closed: false,
            paused: true,
            close() {
              this.closed = true;
            },
            async pause() {
              this.paused = true;
            },
            async resume() {
              this.paused = false;
            },
          };
        },
        async consume() {
          return {
            id: `c${++serial}`,
            kind: "audio",
            rtpParameters: {},
            closed: false,
            paused: true,
            close() {
              this.closed = true;
            },
            async resume() {
              this.paused = false;
            },
          };
        },
      };
      transports.push(transport);
      return transport;
    },
  };
  const sockets = Object.fromEntries(
    ["a", "b", "c", "d", "e"].map((id) => [
      id,
      {
        messages: [],
        send(data) {
          this.messages.push(JSON.parse(data));
        },
      },
    ]),
  );
  const spatial = { night: false, members: new Map(), positions: new Map() };
  for (const [i, id] of Object.keys(sockets).entries()) {
    spatial.members.set(id, { connection: sockets[id] });
    spatial.positions.set(id, { x: 500 + i * 10, y: 350, inCircle: true });
  }
  const timers = new Map();
  let now = 1000;
  const room = new AudioRoom(spatial, Promise.resolve(router), {
    now: () => now,
    setTimer(fn, delay) {
      const key = Symbol();
      timers.set(key, { fn, at: now + delay });
      return key;
    },
    clearTimer(key) {
      timers.delete(key);
    },
  });
  const req = (id, method, params = {}) =>
    room.request(id, sockets[id], method, {
      ...(method === "setMuted" ? { epoch: room.epoch } : {}),
      ...params,
    });
  return {
    room,
    req,
    sockets,
    spatial,
    router,
    transports,
    timers,
    tick(ms) {
      now += ms;
      for (const [key, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(key);
          timer.fn();
        }
      }
    },
  };
}
async function joinAll(t) {
  for (const id of Object.keys(t.sockets)) await t.req(id, "join");
}
async function sendProducer(t, id) {
  const transport = await t.req(id, "createTransport", { direction: "send" });
  const producer = await t.req(id, "produce", {
    transportId: transport.id,
    kind: "audio",
    rtpParameters: {},
  });
  return { transport, producer };
}
async function receiver(t, id, producerId) {
  const transport = await t.req(id, "createTransport", { direction: "recv" });
  const consumer = await t.req(id, "consume", {
    transportId: transport.id,
    producerId,
    rtpCapabilities: {},
    epoch: t.room.epoch,
  });
  await t.req(id, "resume", { consumerId: consumer.id, epoch: t.room.epoch });
  return { transport, consumer };
}
async function pair(t, a, b) {
  const { invitationId } = await t.req(a, "whisperInvite", { targetId: b });
  await t.req(b, "whisperAccept", { invitationId });
}

test("authenticated membership, bounded media, ownership, and teardown", async () => {
  const t = setup();
  await assert.rejects(t.room.request("a", {}, "join"), {
    code: "NOT_SPATIAL_MEMBER",
  });
  await assert.rejects(t.req("a", "createTransport", { direction: "send" }), {
    code: "NOT_AUDIO_MEMBER",
  });
  await joinAll(t);
  const { transport, producer } = await sendProducer(t, "a");
  assert.equal(t.room.producers.get(producer.id).producer.paused, true);
  await assert.rejects(t.req("a", "createTransport", { direction: "send" }), {
    code: "TRANSPORT_EXISTS",
  });
  await assert.rejects(
    t.req("b", "produce", { transportId: transport.id, kind: "audio" }),
    { code: "TRANSPORT_OWNERSHIP" },
  );
  await assert.rejects(
    t.req("b", "produce", { transportId: transport.id, kind: "video" }),
    { code: "AUDIO_ONLY" },
  );
  const { consumer } = await receiver(t, "b", producer.id);
  await assert.rejects(
    t.req("b", "consume", {
      transportId: "wrong",
      producerId: producer.id,
      epoch: t.room.epoch,
    }),
    { code: "TRANSPORT_OWNERSHIP" },
  );
  assert.equal(t.room.consumers.get(consumer.id).consumer.paused, false);
  await t.req("a", "leave");
  assert.equal(t.room.producers.size, 0);
  assert.equal(t.room.consumers.size, 0);
  assert.equal(t.transports[0].closed, true);
  await assert.rejects(t.req("a", "setMuted", { muted: false }), {
    code: "NOT_AUDIO_MEMBER",
  });
});

test("two simultaneous whispers, private invitations, isolation, and fail-safe end", async () => {
  const t = setup();
  await joinAll(t);
  const p = {};
  for (const id of Object.keys(t.sockets)) {
    p[id] = (await sendProducer(t, id)).producer;
    await t.req(id, "setMuted", { muted: false });
  }
  const invitation = await t.req("a", "whisperInvite", { targetId: "b" });
  assert.equal(t.room.state("c").whispers.invites.length, 0);
  await assert.rejects(t.req("c", "whisperAccept", invitation), {
    code: "WHISPER_DENIED",
  });
  await t.req("b", "whisperAccept", invitation);
  await pair(t, "c", "d");
  assert.deepEqual(
    new Set(t.room.state("e").whispers.active),
    new Set(["a", "b", "c", "d"]),
  );
  assert.equal(t.room.gain("a", "b"), 0);
  assert.equal(t.room.gain("a", "c"), null);
  assert.equal(t.room.gain("a", "e"), null);
  assert.ok(Math.abs(t.room.gain("e", "a") + 18) < 1e-8);
  assert.equal(t.room.gain("c", "a"), null);
  await assert.rejects(t.req("e", "whisperInvite", { targetId: "a" }), {
    code: "WHISPER_DENIED",
  });
  await t.req("a", "whisperEnd");
  assert.equal(t.room.muted.get("a"), true);
  assert.equal(t.room.muted.get("b"), true);
  assert.equal(t.room.producers.get(p.a.id).producer.paused, true);
  assert.equal(t.room.producers.get(p.b.id).producer.paused, true);
  assert.equal(t.room.pairs.get("c"), "d");
  assert.equal(
    t.room.state("a").producers.some((x) => x.peerId === "e"),
    true,
  );
});

test("moves, night, disconnect, invitation expiry, and in-flight requests fail closed", async () => {
  const t = setup();
  await joinAll(t);
  const { producer } = await sendProducer(t, "a");
  const { transport, consumer } = await receiver(t, "b", producer.id);
  const heldConsumer = t.room.consumers.get(consumer.id).consumer;
  const oldEpoch = t.room.epoch;
  const mutation = t.room.change(() => {
    t.spatial.positions.set("a", { x: 900, y: 600, inCircle: false });
  });
  assert.equal(
    heldConsumer.closed,
    true,
    "revocation is synchronous before queued policy work",
  );
  await mutation;
  await assert.rejects(
    t.req("b", "consume", {
      transportId: transport.id,
      producerId: producer.id,
      epoch: oldEpoch,
    }),
    { code: "STALE_EPOCH" },
  );
  await assert.rejects(
    t.req("b", "consume", {
      transportId: transport.id,
      producerId: producer.id,
      epoch: t.room.epoch,
    }),
    { code: "MEDIA_DENIED" },
  );
  await t.room.change(() =>
    t.spatial.positions.set("a", { x: 500, y: 350, inCircle: true }),
  );
  const invite = await t.req("a", "whisperInvite", { targetId: "b" });
  t.tick(30001);
  await t.room.pending;
  await assert.rejects(t.req("b", "whisperAccept", invite), {
    code: "WHISPER_DENIED",
  });
  await pair(t, "a", "b");
  await t.req("a", "setMuted", { muted: false });
  await t.room.change(() => {
    t.spatial.night = true;
  });
  assert.equal(t.room.pairs.size, 0);
  assert.equal(t.room.muted.get("a"), true);
  assert.equal(t.timers.size, 0);
  assert.equal(t.room.gain("a", "b"), null);
  assert.equal(t.room.state("a").awake, false);
  await assert.rejects(t.req("a", "setMuted", { muted: false }), {
    code: "MEDIA_DENIED",
  });
  await t.room.change(() => {
    t.spatial.night = false;
  });
  await pair(t, "a", "b");
  await t.room.change(() => t.spatial.members.delete("a"));
  assert.equal(t.room.pairs.size, 0);
  assert.equal(t.room.producers.size, 0);
  assert.equal(t.room.muted.get("b"), true);
  assert.equal(t.timers.size, 0);
});

test("policy preempts an in-flight consume and closes its late consumer", async () => {
  const t = setup();
  await joinAll(t);
  const { producer } = await sendProducer(t, "a");
  const transportInfo = await t.req("b", "createTransport", {
    direction: "recv",
  });
  const transport = t.room.transports.get(transportInfo.id).transport;
  let release, started;
  const signal = new Promise((resolve) => {
    started = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let late;
  transport.consume = async () => {
    started();
    await gate;
    return (late = {
      id: "late",
      close() {
        this.closed = true;
      },
      kind: "audio",
    });
  };
  const consuming = t.req("b", "consume", {
    transportId: transportInfo.id,
    producerId: producer.id,
    rtpCapabilities: {},
    epoch: t.room.epoch,
  });
  await signal;
  const change = t.room.change(() => {
    t.spatial.night = true;
  });
  release();
  await assert.rejects(consuming, { code: "STALE_EPOCH" });
  await change;
  assert.equal(late.closed, true);
  assert.equal(t.room.consumers.size, 0);
});

test("night wake groups ignore geometry, isolate sleepers and mute every access transition", async () => {
  const t = setup();
  t.sockets.host = {
    messages: [],
    send(data) {
      this.messages.push(JSON.parse(data));
    },
  };
  t.spatial.members.set("host", { connection: t.sockets.host });
  t.spatial.positions.set("host", { x: 0, y: 0, inCircle: false });
  t.spatial.wakeGroup = new Set();
  await joinAll(t);
  const producers = {};
  for (const id of ["host", "a", "b", "c"])
    producers[id] = (await sendProducer(t, id)).producer;
  await pair(t, "a", "b");
  const { invitationId } = await t.req("c", "whisperInvite", { targetId: "d" });
  await t.room.change(() => {
    t.spatial.night = true;
  });
  assert.equal(t.room.pairs.size, 0);
  assert.equal(t.room.invites.size, 0);
  assert.equal(t.timers.size, 0);
  await assert.rejects(t.req("d", "whisperAccept", { invitationId }), {
    code: "WHISPER_DENIED",
  });
  await assert.rejects(t.req("c", "setMuted", { muted: false }), {
    code: "MEDIA_DENIED",
  });
  const sleepSend = await t.req("d", "createTransport", { direction: "send" });
  await assert.rejects(
    t.req("d", "produce", { transportId: sleepSend.id, kind: "audio" }),
    { code: "MEDIA_DENIED" },
  );
  await t.room.change(() => {
    t.spatial.wakeGroup = new Set(["host", "a", "b"]);
  });
  assert.equal(t.room.gain("host", "a"), 0, "Wake audio ignores distance");
  assert.equal(t.room.gain("a", "b"), 0);
  assert.equal(t.room.gain("a", "c"), null);
  assert.equal(t.room.gain("c", "a"), null);
  await t.req("a", "setMuted", { muted: false });
  const { consumer, transport } = await receiver(t, "b", producers.a.id);
  const resource = t.room.consumers.get(consumer.id).consumer;
  await t.room.change(() => {}, false);
  assert.equal(
    t.room.muted.get("a"),
    false,
    "Unchanged night reconciliation must not re-mute an awake speaker",
  );
  const epoch = t.room.epoch;
  const changing = t.room.change(() => {
    t.spatial.wakeGroup = new Set(["host", "b", "c"]);
  });
  assert.equal(
    resource.closed,
    true,
    "Group replacement immediately revokes old consumers",
  );
  await changing;
  for (const id of ["host", "a", "b", "c"])
    assert.equal(t.room.muted.get(id), true);
  await assert.rejects(
    t.req("b", "consume", {
      producerId: producers.a.id,
      transportId: transport.id,
      rtpCapabilities: {},
      epoch,
    }),
    { code: "STALE_EPOCH" },
  );
  await assert.rejects(
    t.req("b", "consume", {
      producerId: producers.a.id,
      transportId: transport.id,
      rtpCapabilities: {},
      epoch: t.room.epoch,
    }),
    { code: "MEDIA_DENIED" },
  );
  assert.equal(t.room.gain("b", "c"), 0);
  await assert.rejects(t.req("b", "setMuted", { muted: false, epoch }), {
    code: "STALE_EPOCH",
  });
  assert.equal(
    t.room.muted.get("b"),
    true,
    "Old-group unmute must not publish speech to the new group",
  );
  await t.room.change(() => {
    t.spatial.members.delete("host");
  });
  assert.equal(
    t.room.gain("b", "c"),
    null,
    "No night audio without the connected Keeper",
  );
  assert.equal(t.room.state("b").awake, false);
  await t.room.change(() => {
    t.spatial.night = false;
    t.spatial.wakeGroup.clear();
  });
  assert.equal(
    t.room.muted.get("b"),
    true,
    "Day return requires explicit public unmute",
  );
  t.room.close();
});

test("wake-group replacement preempts late consumers and in-flight unmute", async () => {
  const t = setup();
  t.spatial.members.set("host", { connection: { send() {} } });
  await joinAll(t);
  const { producer } = await sendProducer(t, "a");
  await t.room.change(() => {
    t.spatial.night = true;
    t.spatial.wakeGroup = new Set(["host", "a", "b"]);
  });
  const recv = await t.req("b", "createTransport", { direction: "recv" });
  const transport = t.room.transports.get(recv.id).transport;
  let start, release, late;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  transport.consume = async () => {
    start();
    await gate;
    return (late = {
      id: "late-wake",
      kind: "audio",
      close() {
        this.closed = true;
      },
    });
  };
  const consuming = t.req("b", "consume", {
    transportId: recv.id,
    producerId: producer.id,
    rtpCapabilities: {},
    epoch: t.room.epoch,
  });
  await started;
  const unmuting = t.req("a", "setMuted", { muted: false });
  const replacing = t.room.change(() => {
    t.spatial.wakeGroup = new Set(["host", "b", "c"]);
  });
  release();
  await assert.rejects(consuming, { code: "STALE_EPOCH" });
  await assert.rejects(unmuting, { code: "STALE_EPOCH" });
  await replacing;
  assert.equal(late.closed, true);
  assert.equal(t.room.consumers.size, 0);
  assert.equal(t.room.producers.get(producer.id).producer.paused, true);
  t.room.close();
});

test("ordinary movement preserves authorized consumers and updates gain", async () => {
  const t = setup();
  await joinAll(t);
  const { producer } = await sendProducer(t, "a");
  const { consumer } = await receiver(t, "b", producer.id);
  const resource = t.room.consumers.get(consumer.id).consumer;
  const epoch = t.room.epoch;
  const next = { x: 510, y: 350 };
  assert.equal(t.room.moveChangesAudio("a", next), false);
  await t.room.change(
    () => t.spatial.positions.set("a", { ...next, inCircle: true }),
    false,
  );
  assert.equal(t.room.epoch, epoch);
  assert.equal(resource.closed, false);
  assert.equal(t.room.moveChangesAudio("a", { x: 900, y: 600 }), true);
});

test("M4 personal-radius hard limit, circle sharing and calls preserve audio policy", async () => {
  const t = setup();
  await joinAll(t);
  t.spatial.positions.set("a", { x: 100, y: 100, inCircle: false });
  t.spatial.positions.set("b", { x: 159, y: 100, inCircle: false });
  assert.ok(
    t.room.gain("a", "b") < -30,
    "Outside-circle audio fades near the 60-unit hard limit",
  );
  t.spatial.positions.set("b", { x: 160, y: 100, inCircle: false });
  assert.equal(
    t.room.gain("a", "b"),
    null,
    "No forwarding at or beyond 60 units",
  );
  t.spatial.positions.set("a", { x: 380, y: 350, inCircle: true });
  t.spatial.positions.set("b", { x: 620, y: 350, inCircle: true });
  assert.equal(
    t.room.gain("a", "b"),
    0,
    "All ordinary central-circle participants still share audio",
  );
  await assert.rejects(t.req("a", "whisperInvite", { targetId: "b" }), {
    code: "WHISPER_DENIED",
  });
  t.room.close();
});

test("active whispers expire independently, revoke forwarding and mute before public routing", async () => {
  const t = setup();
  await joinAll(t);
  const a = (await sendProducer(t, "a")).producer;
  const b = (await sendProducer(t, "b")).producer;
  await t.req("a", "setMuted", { muted: false });
  await t.req("b", "setMuted", { muted: false });
  await pair(t, "a", "b");
  const { consumer } = await receiver(t, "b", a.id);
  const forwarding = t.room.consumers.get(consumer.id).consumer;
  t.tick(10000);
  await pair(t, "c", "d");
  t.tick(19999);
  await t.room.pending;
  assert.equal(t.room.pairs.get("a"), "b");
  const epoch = t.room.epoch;
  t.tick(1);
  assert.equal(forwarding.closed, true);
  assert.equal(t.room.epoch, epoch + 1);
  await t.room.pending;
  assert.equal(t.room.pairs.has("a"), false);
  assert.equal(t.room.pairs.get("c"), "d");
  assert.equal(t.room.producers.get(a.id).producer.paused, true);
  assert.equal(t.room.producers.get(b.id).producer.paused, true);
  for (const id of ["a", "b"]) {
    const state = t.sockets[id].messages
      .filter(([type]) => type === "audioState")
      .at(-1)[1];
    assert.match(state.notice, /expired.*muted.*publicly/i);
    assert.equal(state.muted, true);
  }
  await t.req("c", "whisperEnd");
  assert.equal(t.timers.size, 0);
  await pair(t, "a", "b");
  t.room.close();
  assert.equal(t.timers.size, 0);
});

test("acceptance rechecks invitees remain within entry radius", async () => {
  const t = setup();
  await joinAll(t);
  const invite = await t.req("a", "whisperInvite", { targetId: "b" });
  await t.room.change(() => {
    t.spatial.positions.set("a", { x: 350, y: 350, inCircle: true });
    t.spatial.positions.set("b", { x: 650, y: 350, inCircle: true });
  });
  await assert.rejects(t.req("b", "whisperAccept", invite), {
    code: "WHISPER_DENIED",
  });
  assert.equal(t.room.pairs.size, 0);
  t.room.close();
});

test("pause and delivery failures are logged and pause failure closes producer with notice", async () => {
  const t = setup();
  await joinAll(t);
  const a = (await sendProducer(t, "a")).producer;
  await t.req("a", "setMuted", { muted: false });
  await pair(t, "a", "b");
  const producer = t.room.producers.get(a.id).producer;
  producer.pause = async () => {
    throw new Error("sensitive pause error");
  };
  t.sockets.e.send = () => {
    throw new Error("socket failure");
  };
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args);
  try {
    await t.req("a", "whisperEnd");
    assert.equal(producer.closed, true);
    assert.equal(t.room.producers.has(a.id), false);
    assert.equal(t.room.muted.get("a"), true);
    const state = t.sockets.a.messages
      .filter(([type]) => type === "audioState")
      .at(-1)[1];
    assert.match(state.notice, /could not be muted.*closed/i);
    assert.ok(logs.some(([line]) => /pause failed/.test(line)));
    assert.ok(logs.some(([line]) => /delivery failed/.test(line)));
    assert.equal(JSON.stringify(logs).includes("sensitive"), false);
  } finally {
    t.room.close();
    console.error = original;
  }
});

test("expiry failure is logged and fails the room closed", async () => {
  const t = setup();
  await joinAll(t);
  await pair(t, "a", "b");
  t.room.endPair = async () => {
    throw new Error("failure");
  };
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args);
  try {
    t.tick(30000);
    await t.room.pending;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.room.failed, true);
    assert.equal(t.timers.size, 0);
    assert.ok(logs.some(([line]) => /whisper expiration failed/.test(line)));
  } finally {
    console.error = original;
  }
});

test("worker failure is explicit and revokes existing media", async () => {
  let died;
  const service = createAudioService({
    mediasoup: {
      async createWorker() {
        return {
          on(event, cb) {
            if (event === "died") died = cb;
          },
          async createRouter() {
            return { rtpCapabilities: {} };
          },
          close() {},
        };
      },
    },
  });
  const t = setup();
  const room = service.room("x", t.spatial);
  await room.request("a", t.sockets.a, "join");
  died();
  await assert.rejects(room.request("a", t.sockets.a, "join"), {
    code: "MEDIA_UNAVAILABLE",
  });
  service.close();
});

test("relay binds audio to authenticated spatial sockets and blocks direct spoofing", async () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const crypto = require("node:crypto");
  const { EventEmitter } = require("node:events");
  let relay;
  class Server extends EventEmitter {
    constructor() {
      super();
      this.clients = new Set();
      relay = this;
    }
  }
  const router = {
    rtpCapabilities: { codecs: [] },
    async createWebRtcTransport() {
      return { id: "relay-transport", close() {} };
    },
    close() {},
  };
  const fakeMediasoup = {
    async createWorker() {
      return {
        on() {},
        async createRouter() {
          return router;
        },
        close() {},
      };
    },
  };
  const loggedErrors = [];
  const sandbox = vm.createContext({
    require(name) {
      if (name === "ws") return { Server, OPEN: 1, CONNECTING: 0 };
      if (name === "https") return { createServer: () => new EventEmitter() };
      if (name === "./spatial.cjs") return require("./spatial.cjs");
      if (name === "./audio.cjs")
        return {
          AudioError,
          createAudioService: (options) =>
            createAudioService({ ...options, mediasoup: fakeMediasoup }),
        };
      return require(name);
    },
    process: {
      env: {
        NODE_ENV: "development",
        SPATIAL_ENABLED: "1",
        AUDIO_ENABLED: "1",
      },
    },
    console: {
      log() {},
      warn() {},
      error: (...args) => loggedErrors.push(args),
    },
    Buffer,
    setInterval: () => 1,
    clearInterval() {},
  });
  vm.runInContext(fs.readFileSync("server/index.js", "utf8"), sandbox);
  function connect(id, query = "") {
    const ws = new EventEmitter();
    ws.readyState = 1;
    ws.sent = [];
    ws.send = (data) => ws.sent.push(JSON.parse(data));
    ws.ping = () => {};
    ws.close = () => {};
    ws._socket = { remoteAddress: "127.0.0.1" };
    relay.clients.add(ws);
    relay.emit("connection", ws, { url: `/audio-test/${id}${query}` });
    return ws;
  }
  const send = (ws, type, params) =>
    ws.emit("message", JSON.stringify([type, params]));
  const flush = async () => {
    for (let i = 0; i < 4; i++)
      await new Promise((resolve) => setImmediate(resolve));
  };
  const secret = Buffer.alloc(32, 7);
  const salt = Buffer.from([
    155, 113, 7, 193, 229, 225, 124, 147, 153, 27, 254, 60, 164, 234, 108, 10,
  ]);
  const id =
    "__s_" +
    crypto
      .createHash("sha256")
      .update(Buffer.concat([salt, secret]))
      .digest("base64url");
  const host = connect("host", `?keeperSecret=${"a".repeat(64)}`);
  const player = connect(id, `?secret=${secret.toString("base64url")}`);
  const outsider = connect("outsider");
  send(host, "spatialConfigure", {
    players: [{ id, name: "Player" }],
    night: false,
  });
  send(host, "spatialJoin", {});
  send(player, "spatialJoin", {});
  await flush();
  send(player, "audioRequest", {
    requestId: "join",
    method: "join",
    params: {},
  });
  send(outsider, "audioRequest", {
    requestId: "bad",
    method: "join",
    params: {},
  });
  await flush();
  const response = (ws, rid) =>
    ws.sent.find(
      (m) => m[0] === "audioResponse" && m[1].requestId === rid,
    )?.[1];
  assert.equal(response(player, "join").result.identity, id);
  assert.equal(response(outsider, "bad").error.code, "NOT_SPATIAL_MEMBER");
  router.createWebRtcTransport = async () => {
    const error = new Error("sensitive-rtp-credentials");
    error.code = "sensitive-code";
    throw error;
  };
  send(player, "audioRequest", {
    requestId: "transport-failure",
    method: "createTransport",
    params: { direction: "send" },
  });
  await flush();
  assert.equal(response(player, "transport-failure").error.code, "MEDIA_ERROR");
  assert.equal(loggedErrors.length, 1);
  assert.equal(JSON.stringify(loggedErrors).includes("sensitive"), false);
  const prior = player.sent.length;
  send(outsider, "direct", {
    [id]: ["audioState", { epoch: 999, producers: ["forged"] }],
  });
  send(outsider, "audioState", { epoch: 999 });
  await flush();
  assert.equal(player.sent.length, prior);
  player.emit("close");
  await flush();
  send(player, "audioRequest", {
    requestId: "after-close",
    method: "join",
    params: {},
  });
  await flush();
  assert.equal(
    response(player, "after-close").error.code,
    "NOT_SPATIAL_MEMBER",
  );
  relay.emit("close");
});
