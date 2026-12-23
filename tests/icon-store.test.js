const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Vue = require("vue");
const Vuex = require("vuex");

const roles = [
  { id: "resident", name: "Resident", town: "fh", type: "townsfolk" },
  { id: "villain", name: "Villain", town: "fh", type: "beasts" },
  { id: "destiny", name: "Destiny", town: "fh", type: "fate" },
];
const modules = {
  vue: Vue,
  vuex: Vuex,
  "./persistence": () => {},
  "./socket": () => {},
  "./modules/players": { state: () => ({ players: [] }) },
  "./modules/session": { state: () => ({}) },
  "./modules/fates": { state: () => ({ available: [], selected: "" }) },
  "./modules/spatial": { state: () => ({ available: false }) },
  "./modules/audio": { state: () => ({ available: false }) },
  "../towns.json": [{ id: "tfhg", roles: roles.map((role) => role.id) }],
  "../roles.json": roles,
  "../jinxes.json": [],
  "../assets/role-icons": {
    "./good/resident.svg": "generated:./good/resident.svg",
    "./evil/villain.svg": "generated:./evil/villain.svg",
    "./fate/destiny.svg": "generated:./fate/destiny.svg",
    "./other/visitor.svg": "generated:./other/visitor.svg",
  },
  "../assets/placeholders/role-icon.svg":
    "fallback:../assets/placeholders/role-icon.svg",
};

async function main() {
  const context = vm.createContext({ console });
  const filename = path.join(__dirname, "../src/store/index.js");
  const source = new vm.SourceTextModule(fs.readFileSync(filename, "utf8"), {
    context,
    identifier: filename,
  });
  await source.link((specifier) => {
    assert.ok(
      Object.hasOwn(modules, specifier),
      `Unexpected import: ${specifier}`,
    );
    return new vm.SyntheticModule(
      ["default"],
      function () {
        this.setExport("default", modules[specifier]);
      },
      { context },
    );
  });
  await source.evaluate();
  const store = source.namespace.default;
  assert.equal(store.state.town.id, "tfhg");
  const getImage = store.getters.getImage;
  assert.equal(getImage(roles[0], 0), "generated:./good/resident.svg");
  assert.equal(getImage(roles[1], 0), "generated:./evil/villain.svg");
  assert.equal(getImage(roles[2], 0), "generated:./fate/destiny.svg");
  assert.equal(getImage({ id: "villain" }, 0), "generated:./evil/villain.svg");
  assert.equal(
    getImage({ id: "visitor", type: "traveller" }, 0),
    "generated:./other/visitor.svg",
  );
  assert.equal(getImage({ id: "missing", type: "generic" }, 0), "");
  assert.equal(
    getImage({ id: "missing", town: "fh" }, 0),
    "fallback:../assets/placeholders/role-icon.svg",
  );
  assert.equal(
    getImage({ id: "missing", town: "dv" }, 0),
    "fallback:../assets/placeholders/role-icon.svg",
  );
  store.state.logbook.isImageOptIn = true;
  assert.equal(
    getImage({ ...roles[0], image: ["custom1", "custom2"] }, 1),
    "custom2",
  );
  console.log("Generated role icon checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
