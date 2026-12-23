const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const net = require("node:net");
const { setTimeout: delay } = require("node:timers/promises");
const WebSocket = require("ws");

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function identity(index) {
  const secret = Buffer.alloc(32, index + 1);
  const salt = Buffer.from([
    155, 113, 7, 193, 229, 225, 124, 147, 153, 27, 254, 60, 164, 234, 108, 10,
  ]);
  return {
    id:
      "__s_" +
      crypto
        .createHash("sha256")
        .update(Buffer.concat([salt, secret]))
        .digest("base64url"),
    secret: secret.toString("base64url"),
  };
}

async function main() {
  const port = await freePort();
  const child = spawn(process.execPath, ["server/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "development",
      SPATIAL_ENABLED: "1",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (data) => {
    logs = (logs + data).slice(-12000);
  });
  child.stderr.on("data", (data) => {
    logs = (logs + data).slice(-12000);
  });
  const connections = [];
  async function connect(room, id, query = "") {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/${room}/${id}${query}`,
      { origin: "http://localhost" },
    );
    const messages = [];
    socket.on("message", (data) => messages.push(JSON.parse(data)));
    socket.on("ping", () => socket.pong());
    connections.push(socket);
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    return {
      socket,
      messages,
      send: (command, params) => socket.send(JSON.stringify([command, params])),
    };
  }
  async function wait(predicate, description) {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > 4000)
        throw new Error(`Timed out: ${description}\n${logs}`);
      await delay(20);
    }
  }
  const latest = (peer) =>
    peer.messages.filter(([command]) => command === "spatialState").at(-1)?.[1];
  const errors = (peer) =>
    peer.messages.filter(([command]) => command === "spatialError");
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt++) {
      const probe = net.connect(port, "127.0.0.1");
      ready = await new Promise((resolve) => {
        probe.once("connect", () => {
          probe.destroy();
          resolve(true);
        });
        probe.once("error", () => resolve(false));
      });
      if (!ready) await delay(20);
    }
    assert.equal(ready, true, logs);
    const keeperSecret = "c".repeat(64);
    let host = await connect(
      "m1-test",
      "host",
      `?keeperSecret=${keeperSecret}`,
    );
    const ids = Array.from({ length: 20 }, (_, index) => identity(index));
    const players = [];
    for (const player of ids)
      players.push(
        await connect("m1-test", player.id, `?secret=${player.secret}`),
      );
    const roster = ids.map((player, index) => ({
      id: player.id,
      name: `Player ${index + 1}`,
    }));
    host.send("spatialConfigure", { players: roster, night: false });
    host.send("spatialJoin", {});
    for (const player of players) player.send("spatialJoin", {});
    await wait(
      () => latest(host)?.participants.length === 21,
      "21 authenticated participants",
    );
    const before = structuredClone(latest(host));
    const startingFrames = host.messages.length;
    for (let sequence = 1; sequence <= 20; sequence++) {
      await delay(80);
      for (const [index, player] of [host, ...players].entries()) {
        const position = before.participants.find(
          (person) => person.id === (index ? ids[index - 1].id : "host"),
        );
        player.send("spatialMove", {
          epoch: before.epoch,
          sequence,
          x: position.x + sequence * 8,
          y: position.y,
        });
      }
    }
    await wait(
      () =>
        latest(host).participants.every(
          (person) =>
            person.x ===
            before.participants.find((original) => original.id === person.id)
              .x +
              160,
        ),
      "21 moving participants",
    );
    assert.ok(
      host.messages.length - startingFrames >= 15,
      "Snapshots should support smooth interpolation",
    );
    assert.equal([host, ...players].flatMap(errors).length, 0, logs);
    assert.deepEqual(
      latest(host).participants.map((person) => person.name),
      before.participants.map((person) => person.name),
    );
    const attacker = players[0];
    let errorCount = errors(attacker).length;
    for (const [command, params] of [
      ["spatialConfigure", { players: [], night: true }],
      ["spatialState", { participants: [], night: true }],
      ["spatialMove", { epoch: 0, sequence: 21, x: 0, y: 0 }],
      ["spatialMove", { epoch: before.epoch, sequence: 21, x: -1, y: 0 }],
      ["spatialMove", { epoch: before.epoch, sequence: 21, x: "NaN", y: 0 }],
      ["spatialMove", { epoch: before.epoch, sequence: 21, x: 0, y: 0 }],
    ]) {
      attacker.send(command, params);
      await wait(() => errors(attacker).length > errorCount, command);
      errorCount = errors(attacker).length;
    }
    const own = latest(host).participants.find(
      (person) => person.id === ids[0].id,
    );
    const keeperPosition = {
      ...latest(host).participants.find((person) => person.id === "host"),
    };
    attacker.send("spatialMove", {
      epoch: before.epoch,
      sequence: 21,
      x: own.x + 1,
      y: own.y,
      identity: "host",
    });
    await wait(
      () =>
        latest(host).participants.find((person) => person.id === ids[0].id)
          .x ===
        own.x + 1,
      "own movement",
    );
    assert.deepEqual(
      latest(host).participants.find((person) => person.id === "host"),
      keeperPosition,
    );
    attacker.socket.send(
      ' [ "spatialState" , {"night":true,"participants":[]} ] ',
    );
    await wait(
      () => errors(attacker).length > errorCount,
      "whitespace forgery rejected",
    );
    attacker.send("direct", {
      host: ["spatialState", { night: true, participants: [] }],
    });
    await delay(100);
    assert.equal(latest(host).night, false);
    const unseatedIdentity = identity(22);
    const observer = await connect(
      "m1-test",
      unseatedIdentity.id,
      `?secret=${unseatedIdentity.secret}`,
    );
    observer.send("spatialJoin", {});
    await wait(() => errors(observer).length > 0, "unseated admission denied");
    const impostor = await connect(
      "m1-test",
      "host",
      "?keeperSecret=" + "d".repeat(64),
    );
    await wait(
      () => impostor.socket.readyState === WebSocket.CLOSED,
      "Keeper impersonation closed",
    );
    const forged = await connect(
      "m1-test",
      identity(23).id,
      "?secret=" + identity(24).secret,
    );
    await wait(
      () => forged.socket.readyState === WebSocket.CLOSED,
      "player impersonation closed",
    );
    const secondHost = await connect(
      "other-room",
      "host",
      "?keeperSecret=" + "e".repeat(64),
    );
    const outsider = await connect(
      "other-room",
      ids[0].id,
      `?secret=${ids[0].secret}`,
    );
    outsider.send("spatialJoin", {});
    await wait(
      () => errors(outsider).length > 0,
      "cross-room admission denied",
    );
    const positions = latest(host).participants.map(({ id, x, y }) => ({
      id,
      x,
      y,
    }));
    host.send("spatialConfigure", { players: roster, night: true });
    await wait(() => latest(attacker)?.night, "night phase");
    attacker.send("spatialMove", {
      epoch: latest(attacker).epoch,
      sequence: 22,
      x: own.x + 2,
      y: own.y,
    });
    await wait(
      () => errors(attacker).at(-1)?.[1].includes("night"),
      "night movement denied",
    );
    host.send("spatialConfigure", { players: roster, night: false });
    await wait(() => latest(host).night === false, "day phase");
    assert.deepEqual(
      latest(host).participants.map(({ id, x, y }) => ({ id, x, y })),
      positions,
    );
    const expectedReconnect = structuredClone(
      latest(host).participants.find((person) => person.id === ids[1].id),
    );
    players[1].socket.close(1000);
    await wait(
      () => latest(host).participants.length === 20,
      "disconnect cleanup",
    );
    const reconnect = await connect(
      "m1-test",
      ids[1].id,
      `?secret=${ids[1].secret}`,
    );
    reconnect.send("spatialJoin", {});
    await wait(
      () => latest(host).participants.length === 21,
      "reconnect snapshot",
    );
    assert.deepEqual(
      latest(host).participants.find((person) => person.id === ids[1].id),
      expectedReconnect,
    );
    host.socket.close(1000);
    await wait(
      () => latest(reconnect).participants.length === 20,
      "Keeper disconnect",
    );
    host = await connect("m1-test", "host", `?keeperSecret=${keeperSecret}`);
    host.send("spatialJoin", {});
    await wait(
      () => latest(reconnect).participants.length === 21,
      "authenticated Keeper reconnect",
    );
    secondHost.socket.close(1000);
    const earlyPlayer = await connect(
      "late-keeper",
      ids[2].id,
      `?secret=${ids[2].secret}`,
    );
    const lateHost = await connect(
      "late-keeper",
      "host",
      "?keeperSecret=" + "f".repeat(64),
    );
    lateHost.send("spatialConfigure", { players: [roster[2]], night: false });
    lateHost.send("spatialJoin", {});
    earlyPlayer.send("spatialJoin", {});
    await wait(
      () => latest(lateHost)?.participants.length === 2,
      "player arriving before Keeper",
    );
    earlyPlayer.socket.close(1000);
    await wait(
      () => latest(lateHost)?.participants.length === 1,
      "late-created room disconnect cleanup",
    );
    console.log(
      "Real relay: 21 moving clients, admission/forgery isolation, snapshots, night and reconnect checks passed.",
    );
  } finally {
    for (const socket of connections) socket.terminate();
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
