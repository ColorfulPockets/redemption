const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

async function main() {
  const context = vm.createContext({
    navigator: {},
    window: {},
    console,
    setTimeout,
    clearTimeout,
  });
  const source = new vm.SourceTextModule(
    fs.readFileSync("src/audio/client.js", "utf8"),
    { context },
  );
  await source.link(
    () =>
      new vm.SyntheticModule(
        ["Device"],
        function () {
          this.setExport("Device", class {});
        },
        { context },
      ),
  );
  await source.evaluate();
  const { AudioClient } = source.namespace;
  const updates = [];
  const sent = [];
  const client = new AudioClient({
    commit: (type, payload) => sent.push([type, payload]),
    update: (value) => updates.push(value),
    mediaDevices: {},
    Context: class {},
  });
  const response = client.request("join");
  client.response({ requestId: sent[0][1].requestId, result: { epoch: 1 } });
  assert.equal((await response).epoch, 1);
  const denied = client.request("consume");
  client.response({
    requestId: sent[1][1].requestId,
    error: { code: "MEDIA_DENIED", message: "Denied" },
  });
  await assert.rejects(denied, { code: "MEDIA_DENIED" });
  const pending = client.request("join");
  client.cleanup();
  await assert.rejects(pending, /connection ended/);

  class Context {
    constructor() {
      this.state = "running";
    }
    async resume() {}
    async close() {
      this.state = "closed";
    }
  }
  class Device {
    async load() {}
    createRecvTransport() {
      return { on() {}, close() {} };
    }
  }
  const requests = [];
  const listener = new AudioClient({
    commit() {},
    update: (value) => updates.push(value),
    DeviceClass: Device,
    Context,
    mediaDevices: {
      getUserMedia: async () => {
        throw new Error("Permission denied");
      },
    },
  });
  listener.request = async (method) => {
    requests.push(method);
    return method === "join" ? { epoch: 1, rtpCapabilities: {} } : {};
  };
  await listener.join();
  assert.equal(listener.joined, true);
  assert.ok(
    updates.some(
      (value) => value.listenOnly && /Permission denied/.test(value.error),
    ),
  );
  assert.equal(requests.includes("produce"), false);
  listener.leave();

  const closed = [];
  const changing = new AudioClient({
    commit() {},
    update: (value) => updates.push(value),
    mediaDevices: {},
    Context,
  });
  changing.epoch = 1;
  changing.consumers.set("private", { id: "retained" });
  changing.removeConsumer = (id) => {
    closed.push(id);
    changing.consumers.delete(id);
  };
  changing.track = { enabled: true, removeEventListener() {} };
  changing.state({
    epoch: 2,
    muted: true,
    notice: "Whisper ended. Unmute to speak publicly.",
    producers: [],
  });
  assert.deepEqual(closed, ["private"]);
  assert.equal(changing.track.enabled, false);
  assert.ok(updates.some((value) => /Whisper ended/.test(value.status || "")));
  changing.state({ epoch: 3, status: "unavailable", producers: [] });
  assert.ok(updates.some((value) => /unavailable/.test(value.error || "")));
  console.log(
    "Audio client: correlated RPC, failure cleanup, permission-denied listening, revocation and public mute checks passed.",
  );
  const bounded = new AudioClient({
    commit() {},
    update() {},
    mediaDevices: {},
    Context,
  });
  bounded.joined = true;
  bounded.recv = {};
  bounded.consume = (info) => bounded.inflight.set(info.producerId, {});
  bounded.state({
    epoch: 1,
    producers: Array.from({ length: 20 }, (_, index) => ({
      producerId: String(index),
      peerId: String(index),
      gainDb: 0,
    })),
  });
  assert.equal(
    bounded.inflight.size,
    4,
    "Consumer setup must be bounded below the relay pending-request limit",
  );
  const unmuting = new AudioClient({
    commit() {},
    update() {},
    mediaDevices: {},
    Context,
  });
  unmuting.joined = true;
  unmuting.epoch = 1;
  unmuting.track = { enabled: false };
  unmuting.producer = {};
  let acknowledge;
  unmuting.request = (method, params) => {
    assert.equal(
      params.epoch,
      unmuting.epoch,
      "Unmute is bound to the current authorization epoch",
    );
    return new Promise((resolve) => {
      acknowledge = resolve;
    });
  };
  const unmute = unmuting.setMuted(false);
  unmuting.state({ epoch: 1, muted: true, producers: [] });
  acknowledge({});
  await unmute;
  assert.equal(
    unmuting.track.enabled,
    true,
    "An older already-muted snapshot must not cancel a pending explicit unmute",
  );
  const interrupted = unmuting.setMuted(false);
  unmuting.state({
    epoch: 2,
    muted: true,
    producers: [],
  });
  acknowledge({});
  await interrupted;
  assert.equal(
    unmuting.track.enabled,
    false,
    "A changed authorization epoch must cancel an in-flight unmute even without a notice",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
