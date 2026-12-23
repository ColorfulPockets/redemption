const BACKGROUND_GAIN = 10 ** (-18 / 20);

function validatePolicy(policy, members) {
  if (!["day", "night"].includes(policy.phase)) {
    throw new TypeError("Unknown media phase");
  }
  if (!Number.isFinite(policy.radius) || policy.radius <= 0) {
    throw new TypeError("Proximity radius must be positive");
  }
  if (
    !Number.isFinite(policy.circle?.x) ||
    !Number.isFinite(policy.circle?.y) ||
    !Number.isFinite(policy.circle?.radius) ||
    policy.circle.radius <= 0
  ) {
    throw new TypeError("Invalid central circle");
  }
  for (const id of members.keys()) {
    const position = policy.positions[id];
    if (
      !position ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y)
    ) {
      throw new TypeError(`Missing or invalid position: ${id}`);
    }
  }
  const paired = new Set();
  for (const pair of policy.whispers) {
    if (policy.phase !== "day" || pair.length !== 2 || pair[0] === pair[1]) {
      throw new TypeError("Invalid whisper pair");
    }
    for (const id of pair) {
      if (!members.has(id) || !members.get(id).audio || paired.has(id)) {
        throw new TypeError(
          "Unknown, ineligible or overlapping whisper member",
        );
      }
      if (!inCircle(policy, id)) {
        throw new TypeError("Whisper member must be in the circle");
      }
      paired.add(id);
    }
  }
  if (new Set(policy.wakeGroup).size !== policy.wakeGroup.length) {
    throw new TypeError("Duplicate wake-group member");
  }
  if (policy.wakeGroup.length && policy.phase !== "night") {
    throw new TypeError("Wake groups require night");
  }
  if (
    policy.wakeGroup.some((id) => !members.get(id)?.audio) ||
    (policy.wakeGroup.length &&
      policy.wakeGroup.filter((id) => members.get(id).keeper).length !== 1)
  ) {
    throw new TypeError("Wake group must include exactly one Keeper");
  }
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function inCircle(policy, id) {
  return distance(policy.positions[id], policy.circle) <= policy.circle.radius;
}

function route(policy, members, source, listener) {
  if (
    source === listener ||
    !members.get(source)?.audio ||
    !members.get(listener)?.audio
  ) {
    return { allowed: false, gain: 0 };
  }
  if (policy.phase === "night") {
    const allowed =
      policy.wakeGroup.includes(source) && policy.wakeGroup.includes(listener);
    return { allowed, gain: allowed ? 1 : 0 };
  }
  const sourcePair = policy.whispers.find((pair) => pair.includes(source));
  if (sourcePair) {
    const allowed = sourcePair.includes(listener);
    return { allowed, gain: allowed ? 1 : 0 };
  }
  if (inCircle(policy, source) && inCircle(policy, listener)) {
    const whispering = policy.whispers.some((pair) => pair.includes(listener));
    return { allowed: true, gain: whispering ? BACKGROUND_GAIN : 1 };
  }
  const separation = distance(
    policy.positions[source],
    policy.positions[listener],
  );
  const allowed = separation < policy.radius;
  return { allowed, gain: allowed ? 1 - separation / policy.radius : 0 };
}

module.exports = { BACKGROUND_GAIN, validatePolicy, route };
