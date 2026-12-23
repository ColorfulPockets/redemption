const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const Vue = require("vue");
const Vuex = require("vuex");
const reference = require("../src/night_order_reference.json");
const counts = require("../src/counts.json");

async function load(filename, imports, context) {
  const module = new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
    context,
  });
  await module.link((name) => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import ${name}`);
    return new vm.SyntheticModule(
      ["default"],
      function () {
        this.setExport("default", imports[name]);
      },
      { context },
    );
  });
  await module.evaluate();
  return module.namespace.default;
}

async function main() {
  const errors = [];
  const context = vm.createContext({
    console,
    alert: (message) => errors.push(message),
  });
  const fates = await load(
    "src/store/modules/fates.js",
    {
      "../../night_order_reference.json": reference,
      "../../counts.json": counts,
    },
    context,
  );
  const players = await load(
    "src/store/modules/players.js",
    {
      "../../night_order_reference.json": reference,
    },
    context,
  );
  const root = await load(
    "src/store/index.js",
    {
      vue: Vue,
      vuex: Vuex,
      "./persistence": () => {},
      "./socket": () => {},
      "./modules/fates": fates,
      "./modules/spatial": { state: () => ({ available: false }) },
      "./modules/audio": { state: () => ({ available: false }) },
      "./modules/players": players,
      "./modules/session": { state: () => ({ isSpectator: false }) },
      "../towns.json": require("../src/towns.json"),
      "../roles.json": require("../src/roles.json"),
      "../jinxes.json": [],
      "../assets/role-icons": {},
      "../assets/placeholders/role-icon.svg": "",
    },
    context,
  );
  const store = root;
  const town = store.state.town;
  const ids = store.getters["fates/deck"].map((fate) => fate.id);
  assert.equal(ids.length, 6);
  assert.equal(store.getters["fates/selectionSize"], 3);
  for (let index = 0; index < 15; index++)
    store.commit("players/add", `Player ${index}`);
  await store.dispatch("fates/configure", ids.slice(0, 3));
  const limit = counts[10].fatesUsed;
  assert.equal(store.getters["fates/limit"], limit);
  for (let index = 0; index < Math.min(3, limit); index++) {
    await store.dispatch("fates/assign", { id: ids[index], playerIndex: 0 });
  }
  assert.equal(store.state.players.players[0].fates.length, Math.min(3, limit));
  assert.equal(store.getters["fates/locked"], limit <= 3);
  await store.dispatch("fates/assign", { id: ids[0], playerIndex: 1 });
  assert.equal(errors.length, 1, "Cannot duplicate an assigned Fate");
  const snapshot = {
    available: [...store.state.fates.available],
    assignments: store.state.players.players.map((player) => [...player.fates]),
  };
  await store.dispatch("fates/configure", ids.slice(3, 6));
  assert.equal(
    errors.length,
    2,
    "Cannot replace availability while Fates are assigned",
  );
  store.commit("players/swap", [0, 1]);
  assert.equal(store.state.players.players[1].fates.length, Math.min(3, limit));
  await store.dispatch("fates/return", { id: ids[0], playerIndex: 1 });
  assert.ok(
    store.getters["fates/remaining"].some((fate) => fate.id === ids[0]),
  );
  await store.dispatch("fates/restore", snapshot);
  assert.equal(store.state.players.players[0].fates.length, Math.min(3, limit));
  store.state.session.isSpectator = true;
  await store.dispatch("fates/return", { id: ids[0], playerIndex: 0 });
  assert.equal(errors.length, 3, "Spectators cannot return Fates");
  await store.dispatch("fates/assign", { id: ids[3], playerIndex: 0 });
  await store.dispatch("fates/configure", ids.slice(3, 6));
  assert.equal(errors.length, 5, "Spectators cannot assign or configure Fates");
  store.state.session.isSpectator = false;
  await store.dispatch("fates/restore", {
    ...snapshot,
    assignments: snapshot.assignments.map(() => [ids[0]]),
  });
  assert.equal(errors.length, 6, "Duplicate snapshot assignments rejected");
  store.commit("setTown", town);
  assert.equal(store.state.fates.available.length, 0);
  assert.ok(
    store.state.players.players.every((player) => !player.fates.length),
  );
  assert.ok(store.state.logbook);
  store.commit("toggleLogbook", true);
  assert.equal(store.state.logbook.isPublic, true);

  // Every supplied player-count limit is enforced.
  for (let count = 5; count <= 15; count++) {
    store.commit(
      "players/set",
      Array.from({ length: count }, (_, index) => ({
        name: `Player ${index}`,
        role: {},
        fates: [],
      })),
    );
    await store.dispatch("fates/configure", ids.slice(0, 3));
    const expected = counts[count - 5].fatesUsed ?? 3;
    assert.equal(store.getters["fates/limit"], expected);
    for (let index = 0; index < 3; index++) {
      await store.dispatch("fates/assign", { id: ids[index], playerIndex: 0 });
    }
    assert.equal(store.getters["fates/assigned"].length, Math.min(3, expected));
    store.commit("setTown", town);
  }
  const storage = {
    isGrimoire: "1",
    rofhFates: JSON.stringify(snapshot),
    getItem(key) {
      return this[key] ?? null;
    },
    setItem(key, value) {
      this[key] = String(value);
    },
    removeItem(key) {
      delete this[key];
    },
  };
  const persistenceContext = vm.createContext({
    localStorage: storage,
    window: { location: { hash: "" } },
    document: {},
  });
  const persist = await load(
    "src/store/persistence.js",
    {},
    persistenceContext,
  );
  persist(store);
  assert.equal(storage.isGrimoire, undefined);
  assert.equal(storage.isLogbook, "1");
  assert.equal(
    persistenceContext.document.title,
    "Redemption of Fell Harbor Logbook",
  );
  assert.equal(store.state.players.players[0].fates.length, Math.min(3, limit));
  store.commit("players/swap", [0, 1]);
  const persisted = JSON.parse(storage.rofhFates);
  assert.equal(persisted.assignments[1].length, Math.min(3, limit));
  assert.deepEqual(
    persisted.available,
    JSON.parse(JSON.stringify(snapshot.available)),
  );
  store.commit("players/remove", 1);
  assert.equal(store.getters["fates/remaining"].length, 3);
  assert.equal(JSON.parse(storage.rofhFates).assignments.length, 14);

  for (const configuredLimit of [undefined, 0]) {
    const fixtureCounts = counts.map((entry) => ({ ...entry }));
    delete fixtureCounts[0].fatesUsed;
    if (configuredLimit !== undefined)
      fixtureCounts[0].fatesUsed = configuredLimit;
    const fixtureModule = await load(
      "src/store/modules/fates.js",
      {
        "../../night_order_reference.json": reference,
        "../../counts.json": fixtureCounts,
      },
      context,
    );
    const fixture = new Vuex.Store({
      modules: { players, fates: fixtureModule },
      state: { town, session: { isSpectator: false } },
      mutations: { toggleModal() {} },
    });
    for (let index = 0; index < 5; index++)
      fixture.commit("players/add", `Player ${index}`);
    await fixture.dispatch("fates/configure", ids.slice(0, 3));
    assert.equal(fixture.getters["fates/limit"], configuredLimit ?? 3);
    await fixture.dispatch("fates/assign", { id: ids[0], playerIndex: 0 });
    assert.equal(
      fixture.getters["fates/assigned"].length,
      configuredLimit === 0 ? 0 : 1,
    );
  }
  console.log(
    "Fate selection, assignment, limits, snapshots, and Logbook checks passed.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
