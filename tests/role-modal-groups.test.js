const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("src/components/modals/RoleModal.vue", "utf8");
const script = source
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const context = {
  module: { exports: {} },
  mapState: () => ({}),
  mapMutations: () => ({}),
  Modal: {},
  Token: {},
};
vm.runInNewContext(script, context);
const modal = context.module.exports;
const roles = [
  { id: "t1", type: "townsfolk", name: "Alpha" },
  { id: "s1", type: "strangers", name: "Beta" },
  { id: "t2", type: "townsfolk", name: "Gamma" },
  { id: "c1", type: "corrupted", name: "Delta" },
  {},
];
const groups = modal.computed.roleGroups.call({ displayedRoles: roles });
assert.deepEqual(
  Array.from(groups, (group) => [group.type, Array.from(group.roles)]),
  [
    ["townsfolk", [roles[0], roles[2]]],
    ["strangers", [roles[1]]],
    ["corrupted", [roles[3]]],
    ["", [roles[4]]],
  ],
);
const visitors = [{ id: "v1", type: "traveller" }];
const displayedRoles = modal.computed.displayedRoles.call({
  tab: "otherTravellers",
  otherTravellers: new Map([["v1", visitors[0]]]),
});
assert.equal(
  modal.computed.roleGroups.call({ displayedRoles })[0].roles[0],
  visitors[0],
);

const largeGroup = Array.from({ length: 13 }, (_, index) => ({ id: index }));
for (const [capacity, expected] of [
  [0, [13]],
  [8, [7, 6]],
  [5, [5, 4, 4]],
  [3, [3, 3, 3, 2, 2]],
  [1, Array(13).fill(1)],
  [20, [13]],
]) {
  const rows = modal.computed.roleRows.call({
    roleGroups: [{ type: "townsfolk", roles: largeGroup }],
    rolesPerRow: capacity,
  })[0].rows;
  assert.deepEqual(
    Array.from(rows, (row) => row.length),
    expected,
  );
  assert.deepEqual(Array.from(rows).flat(), largeGroup);
}

let chosen;
modal.methods.keyup.call(
  {
    displayedRoles: roles,
    query: "gam",
    queryMatches: modal.methods.queryMatches,
    getAlignmentIndex: () => 0,
    setRole(role) {
      chosen = role;
    },
  },
  { key: "Enter", stopPropagation() {} },
);
assert.equal(chosen, roles[2]);
assert.match(source, /v-for="group in roleRows"/);
console.log("Role chooser grouping checks passed.");
