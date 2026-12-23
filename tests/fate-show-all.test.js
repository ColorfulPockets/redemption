const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function component(file, bindings) {
  const script = fs
    .readFileSync(file, "utf8")
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*;$/gm, "")
    .replace("export default", "module.exports =");
  const context = {
    module: { exports: {} },
    mapState: () => ({}),
    mapGetters: () => ({}),
    ...bindings,
  };
  vm.runInNewContext(script, context);
  return context.module.exports;
}

const modal = component("src/components/modals/FateModal.vue", {
  Modal: {},
  FateCard: {},
});
const deck = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
const context = { deck, available: ["a", "b", "c"], selected: "" };
assert.deepEqual(modal.computed.displayedFates.call(context), deck.slice(0, 3));
context.selected = "b";
assert.deepEqual(modal.computed.displayedFates.call(context), [deck[1]]);
context.selected = "d";
assert.deepEqual(
  modal.computed.displayedFates.call(context),
  [deck[3]],
  "Deck cards remain individually viewable",
);
context.selected = "";
context.available = [];
assert.deepEqual(modal.computed.displayedFates.call(context), []);

const panel = component("src/components/FatePanel.vue", { FateIcon: {} });
const commits = [];
panel.methods.showAll.call({
  $store: { commit: (...args) => commits.push(args) },
});
assert.deepEqual(commits, [
  ["fates/select", ""],
  ["toggleModal", "fate"],
]);
const card = component("src/components/FateCard.vue", { FateIcon: {} });
const actions = [];
const owner = {
  fate: { id: "b", ability: "Good / Evil" },
  players: [{ fates: ["a"] }, { fates: ["b"] }],
  playerIndex: 0,
  ownerIndex: 1,
  $store: { dispatch: (...args) => actions.push(args) },
};
assert.equal(card.computed.ownerIndex.call(owner), 1);
card.methods.assign.call(owner);
card.methods.returnFate.call(owner);
assert.deepEqual(JSON.parse(JSON.stringify(actions)), [
  ["fates/assign", { id: "b", playerIndex: 0 }],
  ["fates/return", { id: "b", playerIndex: 1 }],
]);
console.log(
  "Show All, individual Fate views, and per-card assignment checks passed.",
);
