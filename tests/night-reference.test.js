const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const reference = require("../src/night_order_reference.json");

const source = fs.readFileSync(
  "src/components/modals/NightOrderModal.vue",
  "utf8",
);
const script = source
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const context = {
  module: { exports: {} },
  Modal: {},
  nightReference: reference,
  mapState: () => ({}),
  mapGetters: () => ({}),
  mapMutations: () => ({}),
};
vm.runInNewContext(script, context);
const modal = context.module.exports;
for (const town of Object.values(reference)) {
  assert.deepEqual(
    town.first[0].roles.slice(0, 2).map((role) => role.name),
    ["Evil Wakes", "Beasts Get Bluffs"],
  );
  assert.ok(town.fates.length);
  for (const fate of town.fates) {
    assert.equal(fate.type, "fate");
    assert.ok(fate.ability.includes(" / "));
  }
}
const town = reference.tfhg;
const role = town.first
  .flatMap((group) => group.roles)
  .find((r) => r.type === "townsfolk");
const player = { name: "Player", role: { id: role.id }, hasResponded: {} };
const extra = {
  id: "custom",
  name: "Custom",
  firstNightInstructions: "Wake",
  firstNight: 4,
  isCustom: true,
};
const component = {
  town: { id: "tfhg", roles: ["builtin"] },
  players: [player],
  roles: new Map([
    [role.id, role],
    [extra.id, extra],
  ]),
  otherTravellers: new Map(),
  otherNpcs: new Map([["builtin", { id: "builtin", type: "modifier" }]]),
  npcs: [{ id: "active", type: "modifier" }],
  ...modal.methods,
};
const groups = component.withPlayersAndExtras(town.first, {
  key: "first",
  instructions: "firstNightInstructions",
});
assert.ok(
  groups
    .flatMap((group) => group.roles)
    .find((item) => item.id === role.id)
    .players.includes(player),
);
assert.ok(groups.at(-1).roles.some((item) => item.id === "custom"));
assert.deepEqual(
  Array.from(
    modal.computed.modifiers.call(component),
    (modifier) => modifier.id,
  ),
  ["builtin", "active"],
);
let update;
component.$store = { commit: (name, value) => (update = { name, value }) };
component.setResponded(player, role.id);
assert.equal(update.name, "players/update");
assert.equal(update.value.value[role.id], true);
assert.match(source, /v-show="!grimoire\.isPublic"/);
const playersSource = fs
  .readFileSync("src/store/modules/players.js", "utf8")
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const playerContext = { module: { exports: {} }, nightReference: reference };
vm.runInNewContext(playersSource, playerContext);
const playerModule = playerContext.module.exports;
const nightOrder = playerModule.getters.nightOrder(
  { players: [player] },
  {},
  { town: { id: "tfhg" }, roles: component.roles, npcs: [] },
);
const printedIds = town.first.flatMap((group) =>
  group.roles.map((item) => item.id),
);
const expected = printedIds
  .map((id, index) => (id === role.id ? index + 1 : null))
  .filter(Boolean);
assert.equal(
  nightOrder.get(player).first,
  expected.length === 1 ? expected[0] : expected.join(", "),
);
const noCategory = {
  role: { id: "missing", firstNight: 1, firstNightInstructions: "Wake" },
};
const omitted = playerModule.getters.nightOrder(
  { players: [noCategory] },
  {},
  {
    town: { id: "tfhg" },
    roles: new Map([["missing", noCategory.role]]),
    npcs: [],
  },
);
assert.equal(omitted.get(noCategory).first, 0);
const legacy = playerModule.getters.nightOrder(
  { players: [noCategory] },
  {},
  { town: { id: "custom" }, roles: new Map(), npcs: [] },
);
assert.equal(legacy.get(noCategory).first, 1);
console.log("Night reference data and interaction checks passed.");
