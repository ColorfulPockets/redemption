const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  SpatialRoom,
  WORLD,
  inside,
  proximity,
} = require("../server/spatial.cjs");

const secret = "a".repeat(64);
const identities = Array.from(
  { length: 20 },
  (_, index) =>
    "__s_" +
    crypto.createHash("sha256").update(String(index)).digest("base64url"),
);
const roster = identities.map((id, index) => ({
  id,
  name: `Player ${index + 1}`,
}));
const room = new SpatialRoom(secret);
assert.equal(room.authenticateKeeper(secret), true);
assert.equal(room.authenticateKeeper("b".repeat(64)), false);
assert.equal(room.authenticateKeeper("host"), false);
assert.throws(
  () => room.configure(identities[0], { players: roster, night: false }),
  /Keeper/,
);
assert.throws(
  () =>
    room.configure("host", { players: [...roster, roster[0]], night: false }),
  /Invalid/,
);
assert.throws(
  () =>
    room.configure("host", {
      players: [{ id: "seat-0", name: "A" }],
      night: false,
    }),
  /identities/,
);
room.configure("host", { players: roster, night: false });
assert.throws(() => room.join("unseated", {}), /seat/);
const peers = ["host", ...identities].map(() => ({}));
["host", ...identities].forEach((id, index) =>
  room.join(id, peers[index], 1000),
);
assert.equal(room.snapshot().participants.length, 21);
const id = identities[0];
const position = { ...room.positions.get(id) };
assert.throws(
  () =>
    room.move(
      id,
      {},
      { epoch: 1, sequence: 1, x: position.x, y: position.y },
      1100,
    ),
  /Join/,
);
for (const params of [
  { epoch: 0, sequence: 1, x: position.x, y: position.y },
  { epoch: 1, sequence: NaN, x: position.x, y: position.y },
  { epoch: 1, sequence: 1, x: Infinity, y: position.y },
  { epoch: 1, sequence: 1, x: -1, y: position.y },
  { epoch: 1, sequence: 1, x: WORLD.width + 1, y: position.y },
  { epoch: 1, sequence: 1, x: position.x + 200, y: position.y },
])
  assert.throws(() => room.move(id, peers[1], params, 1100));
assert.deepEqual(room.positions.get(id), position);
room.move(
  id,
  peers[1],
  { epoch: 1, sequence: 1, x: position.x + 10, y: position.y },
  1100,
);
assert.throws(
  () =>
    room.move(
      id,
      peers[1],
      { epoch: 1, sequence: 1, x: position.x + 10, y: position.y },
      1200,
    ),
  /Stale/,
);
assert.equal(room.positions.get(id).x, position.x + 10);
const beforeNight = structuredClone(room.snapshot().participants);
room.configure("host", { players: roster, night: true });
assert.equal(room.epoch, 2);
assert.throws(
  () =>
    room.move(
      id,
      peers[1],
      { epoch: 2, sequence: 2, x: position.x, y: position.y },
      1200,
    ),
  /night/,
);
room.configure("host", { players: roster, night: false });
assert.equal(room.epoch, 3);
assert.deepEqual(room.snapshot().participants, beforeNight);
room.leave(id, {});
assert.equal(room.members.size, 21);
room.leave(id, peers[1]);
assert.equal(room.members.size, 20);
const reconnected = {};
room.join(id, reconnected, 1300);
assert.equal(room.positions.get(id).x, position.x + 10);
assert.throws(() => room.join(id, peers[1], 1300), /active/);
room.configure("host", { players: roster.slice(1), night: false });
assert.equal(room.members.size, 20);
assert.equal(room.positions.has(id), false);
assert.throws(() => room.join(id, reconnected), /seat/);
assert.deepEqual(
  roster.map((player) => player.id),
  identities,
  "Movement cannot reorder seats",
);

assert.equal(inside({ x: 670, y: 350 }), true);
assert.equal(inside({ x: 675, y: 350 }), false);
assert.equal(inside({ x: 675, y: 350 }, true), true);
assert.equal(inside({ x: 681, y: 350 }, true), false);
assert.equal(proximity({ x: 0, y: 0 }, { x: 159, y: 0 }), true);
assert.equal(proximity({ x: 0, y: 0 }, { x: 170, y: 0 }), false);
assert.equal(proximity({ x: 0, y: 0 }, { x: 170, y: 0 }, true), true);
assert.equal(proximity({ x: 0, y: 0 }, { x: 180, y: 0 }, true), false);
const waking = new SpatialRoom(secret);
waking.configure("host", { players: roster.slice(0, 3), night: true });
const keeper = {};
const wakePeers = [{}, {}, {}];
waking.join("host", keeper);
identities
  .slice(0, 3)
  .forEach((playerId, index) => waking.join(playerId, wakePeers[index]));
assert.throws(
  () =>
    waking.wake(identities[0], wakePeers[0], {
      epoch: waking.epoch,
      playerIds: [identities[0]],
    }),
  /Keeper/,
);
assert.throws(
  () =>
    waking.wake(
      "host",
      {},
      { epoch: waking.epoch, playerIds: [identities[0]] },
    ),
  /Keeper/,
);
for (const playerIds of [[identities[0], identities[0]], ["host"], ["unknown"]])
  assert.throws(
    () => waking.wake("host", keeper, { epoch: waking.epoch, playerIds }),
    /Invalid/,
  );
assert.throws(
  () =>
    waking.wake("host", keeper, {
      epoch: waking.epoch - 1,
      playerIds: [identities[0]],
    }),
  /stale/,
);
waking.wake("host", keeper, {
  epoch: waking.epoch,
  playerIds: identities.slice(0, 2),
});
assert.deepEqual([...waking.wakeGroup], ["host", ...identities.slice(0, 2)]);
assert.equal(waking.snapshot(identities[0]).awake, true);
assert.equal(waking.snapshot(identities[2]).awake, false);
assert.deepEqual(waking.snapshot(identities[2]).wakeGroup, []);
assert.deepEqual(
  waking.snapshot(identities[2]).participants.map((p) => p.id),
  [identities[2]],
);
assert.deepEqual(
  waking.snapshot(identities[0]).participants.map((p) => p.id),
  ["host", ...identities.slice(0, 2)],
);
assert.throws(
  () =>
    waking.move(identities[0], wakePeers[0], {
      epoch: waking.epoch,
      sequence: 1,
      x: 500,
      y: 350,
    }),
  /night/,
);
waking.leave(identities[0], wakePeers[0]);
waking.join(identities[0], {});
assert.equal(
  waking.wakeGroup.has(identities[0]),
  false,
  "Reconnect never restores wake authorization",
);
waking.leave("host", keeper);
assert.equal(
  waking.wakeGroup.size,
  0,
  "Keeper disconnect puts every participant to sleep",
);
waking.join("host", keeper);
waking.wake("host", keeper, {
  epoch: waking.epoch,
  playerIds: [identities[1]],
});
waking.configure("host", { players: roster.slice(0, 1), night: true });
assert.equal(
  waking.wakeGroup.size,
  0,
  "Removing a selected seat revokes the group",
);
waking.configure("host", { players: roster.slice(0, 1), night: false });
assert.throws(
  () => waking.wake("host", keeper, { epoch: waking.epoch, playerIds: [] }),
  /night/,
);

const limited = new SpatialRoom(secret);
limited.configure("host", { players: [], night: false });
const connection = {};
limited.join("host", connection, 1000);
const origin = limited.positions.get("host");
for (let sequence = 0; sequence < 20; sequence++) {
  limited.move("host", connection, { ...origin, sequence, epoch: 1 }, 1000);
}
assert.throws(
  () =>
    limited.move(
      "host",
      connection,
      { ...origin, sequence: 20, epoch: 1 },
      1000,
    ),
  /rate/,
);
console.log(
  "Spatial authentication, 21-member identity, movement bounds/rate/epoch, reconnect and geometry checks passed.",
);
