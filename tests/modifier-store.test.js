const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Vue = require("vue");
const Vuex = require("vuex");

const town = { id: "fh", name: "Town", roles: ["builtinmodifier", "resident"] };
const roles = [
  {
    id: "builtinmodifier",
    name: "Built-in Modifier",
    type: "modifier",
    ability: "Test",
    town: "fh",
  },
  {
    id: "resident",
    name: "Resident",
    type: "townsfolk",
    ability: "Test",
    town: "fh",
  },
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
  "../towns.json": [town],
  "../roles.json": roles,
  "../jinxes.json": [],
  "../assets/role-icons": {},
  "../assets/placeholders/role-icon.svg": "",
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
  assert.equal(store.state.otherNpcs.has("builtinmodifier"), true);
  assert.equal(store.state.roles.has("builtinmodifier"), false);
  assert.equal(store.state.roles.has("resident"), true);

  store.commit("setCustomRoles", [
    {
      id: "custommodifier",
      name: "Custom Modifier",
      type: "modifier",
      ability: "Test",
    },
    {
      id: "customresident",
      name: "Custom Resident",
      type: "townsfolk",
      ability: "Test",
    },
  ]);
  assert.equal(store.state.roles.has("custommodifier"), false);
  assert.equal(store.state.roles.has("customresident"), true);
  assert.equal(
    store.state.otherNpcs.get("custommodifier").imageAlt,
    "modifier",
  );
  assert.equal(
    store.state.npcs.some((role) => role.id === "custommodifier"),
    true,
  );
  console.log("Modifier store checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
