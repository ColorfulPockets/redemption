const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  "src/components/modals/ReferenceModal.vue",
  "utf8",
);
const script = source
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const context = {
  module: { exports: {} },
  Modal: {},
  mapState: () => ({}),
  mapGetters: () => ({}),
  mapMutations: () => ({}),
  timingOrder: require("../src/assets/generated-redemption/role-sheet-ordering.json"),
};
vm.runInNewContext(script, context);
const reference = context.module.exports;
const roles = new Map([
  ["beast", { id: "beast", type: "beasts" }],
  ["one", { id: "one", name: "One", type: "townsfolk", timing: ["Night 1"] }],
  ["modifier", { id: "modifier", name: "Modifier", type: "modifier" }],
  ["two", { id: "two", name: "Two", type: "townsfolk", timing: ["Setup"] }],
  [
    "three",
    { id: "three", name: "Three", type: "townsfolk", timing: ["Night 1"] },
  ],
  ["custom", { id: "custom", type: "custom" }],
]);
const rolesGrouped = reference.computed.rolesGrouped.call({ roles });
const sections = reference.computed.roleSections.call({ rolesGrouped });
assert.deepEqual(
  Array.from(sections, (section) => section.type),
  ["townsfolk", "beasts", "custom"],
);
assert.deepEqual(
  Array.from(sections[0].columns, (column) =>
    Array.from(column, (role) => role.id),
  ),
  [["two", "one"], ["three"]],
);
const customModifier = { id: "active", type: "modifier", name: "Active" };
const modifiers = reference.computed.modifiers.call({
  town: { roles: ["modifier", "one"] },
  otherNpcs: new Map([["modifier", roles.get("modifier")]]),
  npcs: [roles.get("modifier"), customModifier, { id: "fate", type: "fate" }],
  rolesGrouped,
});
assert.deepEqual(
  Array.from(modifiers, (modifier) => modifier.id),
  ["modifier", "active"],
);
assert.equal(
  reference.computed.modifiers.call({
    town: {},
    otherNpcs: new Map(),
    npcs: [],
    rolesGrouped: {},
  }).length,
  0,
);
const ability = "Setup: <example>\nEach night: Choose a player.";
const parts = reference.methods.abilityParts(ability);
assert.equal(Array.from(parts, (part) => part.text).join(""), ability);
assert.deepEqual(
  Array.from(
    parts.filter((part) => part.bold),
    (part) => part.text,
  ),
  ["Setup", "Each night"],
);
const players = [
  { name: "One", role: { id: "one" } },
  { name: "Two", role: { id: "one" } },
];
const playersByRole = reference.computed.playersByRole.call({ players });
assert.deepEqual(Array.from(playersByRole.one), ["One", "Two"]);
assert.match(source, /!grimoire\.isPublic && playersByRole\[role\.id\]/);
const jinxed = reference.computed.jinxed.call({
  roles,
  jinxes: new Map([["one", new Map([["beast", "Reason"]])]]),
});
assert.equal(jinxed.length, 1);
assert.equal(jinxed[0].reason, "Reason");
console.log("Role reference data and privacy checks passed.");
