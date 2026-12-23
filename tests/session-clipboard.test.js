const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("src/components/Menu.vue", "utf8");
const script = source
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*;$/gm, "")
  .replace("export default", "module.exports =");
const prompts = [];
const context = {
  module: { exports: {} },
  mapState: () => ({}),
  mapMutations: () => ({}),
  window: { location: { href: "http://localhost:8090/#old" } },
  navigator: {},
  prompt: (...args) => {
    prompts.push(args);
    return "manual1";
  },
};
vm.runInNewContext(script, context);
const methods = context.module.exports.methods;
const session = { sessionId: "manual1" };

async function main() {
  let copied;
  context.navigator.clipboard = {
    writeText: async (text) => {
      copied = text;
    },
  };
  await methods.copySessionUrl.call({ session });
  assert.equal(copied, "http://localhost:8090/#manual1");
  assert.equal(prompts.length, 0);

  context.navigator.clipboard.writeText = async () => {
    throw new Error(
      "Clipboard write was blocked due to lack of user activation.",
    );
  };
  await methods.copySessionUrl.call({ session });
  assert.match(prompts[0][0], /Copy it manually/);
  assert.equal(prompts[0][1], "http://localhost:8090/#manual1");

  delete context.navigator.clipboard;
  await methods.copySessionUrl.call({ session });
  assert.equal(prompts.length, 2);

  const commits = [];
  const host = {
    session: { sessionId: "" },
    copySessionUrl: () => methods.copySessionUrl.call({ session }),
    $store: {
      commit: (...args) => commits.push(args),
      getters: { "fates/selectionSize": 3 },
      state: { fates: { available: [] } },
    },
  };
  methods.hostSession.call(host);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(commits, [
    ["session/clearVoteHistory"],
    ["session/setSpectator", false],
    ["session/setSessionId", "manual1"],
    ["toggleModal", "fateSelection"],
  ]);
  assert.equal(prompts.at(-1)[1], "http://localhost:8090/#manual1");
  console.log("Session clipboard checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
