const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../src/components/Token.vue"),
  "utf8",
);
const template = source.match(/<template>([\s\S]*?)<\/template>/)[1];
const script = source
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const context = {
  module: { exports: {} },
  mapGetters: () => ({ getImage: () => () => "icon" }),
  mapState: () => ({}),
  nightOrderMarkers: {
    first: { first: true, other: false },
    other: { first: false, other: true },
    both: { first: true, other: true },
  },
  setupIcon: "setup.svg",
};
vm.runInNewContext(script, context);
function markers(role) {
  const { nightMarkers, hasSetup } = context.module.exports.computed;
  const nights = nightMarkers.call({ role });
  return {
    labels: [nights.first && "I", nights.other && "II"].filter(Boolean),
    setup: hasSetup.call({ role }),
  };
}

assert.match(template, /v-if="nightMarkers\.first"[^>]*>I<\/text>/);
assert.match(template, /v-if="nightMarkers\.other"[^>]*>II<\/text>/);
assert.match(template, /v-if="hasSetup"/);
assert.doesNotMatch(source, /token-detail\.svg|leaf-top/);
assert.deepEqual(markers({ id: "first", name: "First" }), {
  labels: ["I"],
  setup: false,
});
assert.deepEqual(markers({ id: "other", name: "Other" }), {
  labels: ["II"],
  setup: false,
});
assert.deepEqual(markers({ id: "both", name: "Both", timing: [" setup "] }), {
  labels: ["I", "II"],
  setup: true,
});
assert.deepEqual(
  markers({ id: "missing", name: "Missing", reminders: ["X"] }),
  {
    labels: [],
    setup: false,
  },
);
assert.deepEqual(
  markers({
    id: "custom",
    name: "Custom",
    isCustom: true,
    firstNightInstructions: "Wake",
  }),
  { labels: ["I"], setup: false },
);
console.log("Token marker rendering checks passed.");
