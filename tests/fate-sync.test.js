const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

const sent = [];
const updates = [];
const store = {
  state: {
    session: {},
    town: { id: "tfhg" },
    logbook: { isNight: false },
    fates: { available: ["conversion", "crossroads", "echoes"] },
    npcs: [],
    players: {
      players: [
        {
          name: "Player",
          id: "p1",
          role: { id: "secret", type: "townsfolk" },
          fates: ["conversion"],
        },
      ],
    },
  },
  getters: {},
  commit(type, payload) {
    updates.push([type, payload]);
  },
  dispatch(type, payload) {
    updates.push([type, payload]);
  },
};
const socketContext = vm.createContext({
  console,
  roleNotification: "",
  window: { location: { protocol: "http:", hostname: "localhost" } },
  Audio: function () {},
});
const source = fs
  .readFileSync("src/store/socket.js", "utf8")
  .replace(/^import .*;$/gm, "")
  .replace("export default (store) =>", "const plugin = (store) =>");
vm.runInContext(
  source + "\nglobalThis.LiveSession = LiveSession;",
  socketContext,
);
const session = new socketContext.LiveSession(store);
session._isSpectator = false;
session._sendDirect = (id, type, payload) => sent.push([id, type, payload]);
session._send = (type, payload) => sent.push(["", type, payload]);
session.sendGamestate("new-player");
assert.equal(sent[0][1], "town");
const snapshot = sent[1][2];
assert.equal(snapshot.fates.assignments[0][0], "conversion");
assert.equal(
  snapshot.gamestate[0].roleId,
  undefined,
  "Secret roles are not sent publicly",
);
session.sendGamestate("", true);
assert.equal(sent[2][2].fates.assignments[0][0], "conversion");
session.sendFates();
assert.equal(sent[3][1], "fates");
session._isSpectator = true;
session._updateGamestate({ ...snapshot, isLightweight: true });
assert.equal(updates.filter(([type]) => type === "fates/restore").length, 1);
session._handleMessage({ data: JSON.stringify(["fates", snapshot.fates]) });
assert.equal(updates.filter(([type]) => type === "fates/restore").length, 2);
const sentCount = sent.length;
session.sendFates();
assert.equal(
  sent.length,
  sentCount,
  "Players do not rebroadcast Fate snapshots",
);
store.state.audio = { available: true };
session._handleMessage({
  data: JSON.stringify(["audioResponse", { requestId: "test", result: {} }]),
});
assert.equal(updates.at(-1)[0], "audio/setResponse");
session._handleMessage({
  data: JSON.stringify(["audioState", { epoch: 1, producers: [] }]),
});
assert.equal(updates.at(-1)[0], "audio/setState");
store.state.audio.available = false;
const updatesCount = updates.length;
session._handleMessage({
  data: JSON.stringify(["audioState", { epoch: 2, producers: [] }]),
});
assert.equal(
  updates.length,
  updatesCount,
  "Disabled clients ignore media state",
);

// Exercise actual relay handlers without binding a shared port.
let relay;
class Server extends EventEmitter {
  constructor() {
    super();
    this.clients = new Set();
    relay = this;
  }
}
const warnings = [];
const serverContext = vm.createContext({
  require(name) {
    if (name === "ws") return { Server, OPEN: 1, CONNECTING: 0 };
    if (name === "https") return { createServer: () => new EventEmitter() };
    if (name === "./spatial.cjs") return require("../server/spatial.cjs");
    return require(name);
  },
  process: { env: { NODE_ENV: "development" } },
  console: { log() {}, warn: (...args) => warnings.push(args) },
  setInterval: () => 1,
  clearInterval() {},
});
vm.runInContext(fs.readFileSync("server/index.js", "utf8"), serverContext);
function connect(id) {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.sent = [];
  socket.send = (value) => socket.sent.push(JSON.parse(value));
  socket.ping = () => {};
  socket.close = () => {};
  socket._socket = { remoteAddress: "127.0.0.1" };
  relay.clients.add(socket);
  relay.emit("connection", socket, { url: `/test/${id}` });
  return socket;
}
const host = connect("host");
const player = connect("player");
const observer = connect("observer");
player.emit("message", JSON.stringify(["fates", snapshot.fates]));
assert.equal(observer.sent.length, 0);
player.emit("message", JSON.stringify(["gs", snapshot]));
assert.equal(observer.sent.length, 0);
player.emit(
  "message",
  JSON.stringify(["direct", { observer: ["fates", snapshot.fates] }]),
);
assert.equal(observer.sent.length, 0);
assert.equal(warnings.length, 3);
host.emit("message", JSON.stringify(["fates", snapshot.fates]));
assert.equal(observer.sent[0][0], "fates");
assert.equal(player.sent[0][0], "fates");
console.log(
  "Fate reconnect snapshots, role privacy, and Keeper-only relay checks passed.",
);
