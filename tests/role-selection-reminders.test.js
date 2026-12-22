const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const counts = require("../src/counts.json");
const genericReminders = require("../src/assets/generated-redemption/generic-reminders.json");

for (const playerCount of [5, 7, 10, 13]) {
  const composition = counts[playerCount - 5];
  assert.equal(composition.drunks, 1);
  assert.equal(composition.strangers, 0);
  assert.equal(
    composition.townsfolk +
      composition.drunks +
      composition.strangers +
      composition.corrupted +
      composition.beasts,
    playerCount,
  );
}

function component(file, bindings) {
  const source = fs.readFileSync(file, "utf8");
  const script = source
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*;$/gm, "")
    .replace("export default", "module.exports =");
  const context = {
    module: { exports: {} },
    mapState: () => ({}),
    mapGetters: () => ({}),
    mapMutations: () => ({}),
    Modal: {},
    Token: {},
    ReminderArtwork: {},
    ...bindings,
  };
  vm.runInNewContext(script, context);
  return context.module.exports;
}

let randomValue = 0.25;
const randomMath = Object.create(Math);
randomMath.random = () => randomValue;
const rolesModal = component("src/components/modals/RolesModal.vue", {
  gameJSON: counts,
  Math: randomMath,
});
const candidateRoles = [
  ...Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, type: "townsfolk" })),
  { id: "s1", type: "strangers" },
  { id: "b1", type: "beasts" },
];
const selection = {
  roleSelection: {},
  game: counts,
  roles: new Map(candidateRoles.map((role) => [role.id, role])),
  nonTravellers: 5,
  allowMultiple: false,
  $set(object, key, value) {
    object[key] = value;
  },
  ...rolesModal.methods,
};
selection.selectRandomRoles();
assert.equal(selection.drunkSlots, 1);
assert.equal(selection.selectionCounts.townsfolk, 3);
assert.equal(selection.selectionCounts.strangers, 0);
assert.equal(selection.roleSelection.drunks, undefined);
assert.equal(
  selection.roleSelection.townsfolk.filter((role) => role.selected).length,
  4,
);
assert.equal(
  selection.roleSelection.beasts.filter((role) => role.selected).length,
  1,
);
assert.equal(
  new Set(
    Object.values(selection.roleSelection)
      .flat()
      .map((role) => role.id),
  ).size,
  7,
);
assert.equal(selection.categoryLimit("townsfolk"), 4);
assert.equal(selection.categoryLimit("strangers"), 0);
selection.roleSelection.townsfolk[0].selected = 0;
assert.equal(selection.categoryLimit("strangers"), 1);
selection.roleSelection.strangers[0].selected = 1;
assert.equal(selection.categoryLimit("townsfolk"), 3);
selection.roleSelection.strangers[0].selected = 0;
assert.equal(selection.categoryLimit("townsfolk"), 4);
assert.equal(selection.categoryLimit("beasts"), 1);

randomValue = 0.249999;
selection.selectRandomRoles();
assert.equal(
  selection.roleSelection.townsfolk.filter((role) => role.selected).length,
  3,
);
assert.equal(
  selection.roleSelection.strangers.filter((role) => role.selected).length,
  1,
);
assert.equal(selection.categoryLimit("townsfolk"), 3);
assert.equal(selection.categoryLimit("strangers"), 1);

selection.selectionCounts = { townsfolk: 4, strangers: 1, beasts: 1 };
selection.drunkSlots = 2;
selection.roleSelection = {
  townsfolk: [{ selected: 4 }],
  strangers: [{ selected: 1 }],
};
assert.equal(selection.categoryLimit("townsfolk"), 6);
assert.equal(selection.categoryLimit("strangers"), 3);
selection.roleSelection.strangers[0].selected = 2;
assert.equal(selection.categoryLimit("townsfolk"), 5);
selection.roleSelection.strangers[0].selected = 3;
assert.equal(selection.categoryLimit("townsfolk"), 4);
selection.drunkSlots = 0;
assert.equal(selection.categoryLimit("townsfolk"), 4);

selection.roles.delete("s1");
selection.selectRandomRoles();
assert.equal(
  selection.roleSelection.townsfolk.filter((role) => role.selected).length,
  4,
);

const reminderModal = component("src/components/modals/ReminderModal.vue", {
  genericReminders,
});
const reminderContext = {
  $store: {
    state: {
      roles: new Map(),
      players: { players: [] },
      npcs: [],
      bluffs: [],
      otherTravellers: new Map(),
    },
  },
};
const available =
  reminderModal.computed.availableReminders.call(reminderContext);
const reminderGroups = { availableReminders: available };
assert.equal(
  reminderModal.computed.roleReminders.call(reminderGroups).length,
  0,
);
assert.equal(
  reminderModal.computed.generalReminders.call(reminderGroups).length,
  genericReminders.length + 3,
);
const groupedWithRole = {
  availableReminders: [...available, { name: "Marked", role: "example" }],
};
assert.equal(
  reminderModal.computed.roleReminders.call(groupedWithRole).length,
  1,
);
assert.equal(
  reminderModal.computed.generalReminders.call(groupedWithRole).length,
  genericReminders.length + 3,
);
for (const name of genericReminders) {
  const reminder = available.find((entry) => entry.name === name);
  assert.ok(reminder, `${name} is available without a matching role`);
  assert.equal(reminder.type, "generic");
}
const player = { reminders: [] };
const commits = [];
reminderModal.methods.addReminder.call(
  {
    playerIndex: 0,
    $store: {
      state: { players: { players: [player] } },
      commit(name, value) {
        commits.push([name, value]);
      },
    },
  },
  available.find((entry) => entry.name === "Drunk"),
);
assert.equal(commits[0][0], "players/update");
assert.equal(commits[0][1].property, "reminders");
assert.equal(commits[0][1].value[0].role, "drunk");
assert.equal(commits[1][0], "toggleModal");
console.log("Role selection and generic reminder checks passed.");
