const assert = require("node:assert/strict");
const { test } = require("node:test");
const { route, validatePolicy, BACKGROUND_GAIN } = require("./policy.cjs");
const { MediaController } = require("./controller.cjs");

const members = new Map([
  ["a", { audio: true }],
  ["b", { audio: true }],
  ["c", { audio: true, keeper: true }],
  ["d", { audio: true }],
  ["spectator", { audio: false }],
]);
const base = () => ({
  phase: "day",
  radius: 60,
  circle: { x: 0, y: 0, radius: 100 },
  positions: {
    a: { x: 0, y: 0 },
    b: { x: 90, y: 0 },
    c: { x: 110, y: 0 },
    d: { x: 300, y: 0 },
    spectator: { x: 0, y: 0 },
  },
  whispers: [],
  wakeGroup: [],
});

test("central circle, cross-boundary proximity and hard outer boundary", () => {
  const policy = base();
  validatePolicy(policy, members);
  assert.equal(route(policy, members, "a", "b").gain, 1);
  assert.equal(route(policy, members, "b", "c").allowed, true);
  assert.equal(route(policy, members, "a", "c").allowed, false);
  policy.positions.c.x = 150;
  assert.equal(route(policy, members, "b", "c").allowed, false);
  assert.equal(route(policy, members, "a", "a").allowed, false);
  assert.equal(route(policy, members, "unknown", "a").allowed, false);
  assert.equal(route(policy, members, "spectator", "a").allowed, false);
});

test("whispers are directed and cannot leak to other whisper pairs", () => {
  const policy = base();
  policy.positions.c.x = 10;
  policy.positions.d.x = 20;
  policy.whispers = [["a", "b"]];
  validatePolicy(policy, members);
  assert.equal(route(policy, members, "a", "b").gain, 1);
  assert.equal(route(policy, members, "a", "c").allowed, false);
  assert.equal(route(policy, members, "c", "a").gain, BACKGROUND_GAIN);
  policy.whispers.push(["c", "d"]);
  validatePolicy(policy, members);
  assert.equal(route(policy, members, "c", "a").allowed, false);
  assert.equal(route(policy, members, "a", "d").allowed, false);
});

test("night ignores geometry and isolates one Keeper wake group", () => {
  const policy = base();
  policy.phase = "night";
  assert.equal(route(policy, members, "a", "b").allowed, false);
  policy.wakeGroup = ["a", "c", "d"];
  validatePolicy(policy, members);
  assert.equal(route(policy, members, "a", "d").gain, 1);
  assert.equal(route(policy, members, "d", "b").allowed, false);
  assert.equal(route(policy, members, "b", "c").allowed, false);
});

test("invalid trusted policy is rejected instead of defaulting to public audio", () => {
  for (const change of [
    { phase: "invalid" },
    { radius: NaN },
    { circle: { x: 0, y: 0, radius: -1 } },
    { positions: {} },
    { whispers: [["a", "a"]] },
    {
      whispers: [
        ["a", "b"],
        ["b", "c"],
      ],
    },
    { whispers: [["a", "d"]] },
    { wakeGroup: ["a", "c"] },
    { phase: "night", wakeGroup: ["a"] },
    { phase: "night", wakeGroup: ["a", "c", "c"] },
    { phase: "night", wakeGroup: ["c", "spectator"] },
  ])
    assert.throws(
      () => validatePolicy({ ...base(), ...change }, members),
      TypeError,
    );
});

test("policy transitions serialize with media operations and survive rejection", async () => {
  const controller = new MediaController(
    {},
    [...members].map(([id, values]) => ({ id, ...values })),
  );
  await controller.setPolicy(base());
  const callerPolicy = base();
  await controller.setPolicy(callerPolicy);
  callerPolicy.positions.a.x = 500;
  assert.equal(
    controller.eligibility("a", "b").allowed,
    true,
    "Policy must be copied",
  );
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const order = [];
  const pending = controller.exclusive(async () => {
    order.push("media-start");
    await gate;
    order.push("media-end");
  });
  const transition = controller.setPolicy({ ...base(), phase: "night" });
  await Promise.resolve();
  assert.equal(controller.epoch, 2);
  release();
  await pending;
  await transition;
  order.push("transition");
  assert.deepEqual(order, ["media-start", "media-end", "transition"]);
  assert.equal(controller.eligibility("a", "b").allowed, false);
  await assert.rejects(
    controller.setPolicy({ ...base(), radius: NaN }),
    TypeError,
  );
  assert.equal(controller.epoch, 3);
  await controller.setPolicy(base());
  assert.equal(controller.epoch, 4);
});
