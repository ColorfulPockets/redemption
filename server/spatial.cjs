const crypto = require("node:crypto");

const { WORLD, inside, proximity } = require("../src/spatial/geometry.js");
const COMMANDS = new Set([
  "spatialConfigure",
  "spatialJoin",
  "spatialLeave",
  "spatialMove",
  "spatialWake",
  "spatialState",
  "spatialError",
]);

function secureId(id) {
  return typeof id === "string" && /^__s_[A-Za-z0-9_-]{43}$/.test(id);
}

class SpatialRoom {
  constructor(secret, now = Date.now()) {
    this.secretHash = crypto.createHash("sha256").update(secret).digest();
    this.epoch = 1;
    this.revision = 0;
    this.night = false;
    this.wakeGroup = new Set();
    this.roster = new Map();
    this.members = new Map();
    this.positions = new Map();
    this.lastActive = now;
    this.dirty = true;
  }

  authenticateKeeper(secret) {
    if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret))
      return false;
    return crypto.timingSafeEqual(
      this.secretHash,
      crypto.createHash("sha256").update(secret).digest(),
    );
  }

  configure(owner, params) {
    if (owner !== "host")
      throw new Error("Only the authenticated Keeper can configure the room.");
    if (
      !params ||
      !Array.isArray(params.players) ||
      params.players.length > 20 ||
      typeof params.night !== "boolean"
    )
      throw new Error("Invalid spatial roster or phase.");
    const roster = new Map();
    for (const player of params.players) {
      if (
        !secureId(player.id) ||
        typeof player.name !== "string" ||
        !player.name.trim() ||
        player.name.length > 80 ||
        roster.has(player.id)
      ) {
        throw new Error(
          "Spatial players need unique authenticated identities and names.",
        );
      }
      roster.set(player.id, player.name);
    }
    this.roster = roster;
    for (const id of this.members.keys()) {
      if (id !== "host" && !roster.has(id)) this.members.delete(id);
    }
    for (const id of this.positions.keys()) {
      if (id !== "host" && !roster.has(id)) this.positions.delete(id);
    }
    if (
      [...this.wakeGroup].some((id) => id !== "host" && !this.members.has(id))
    ) {
      this.wakeGroup.clear();
      this.epoch++;
    }
    if (params.night !== this.night) {
      this.night = params.night;
      this.wakeGroup.clear();
      this.epoch++;
      for (const member of this.members.values()) {
        member.lastMove = Date.now();
        member.movementBudget = 0;
        member.sequence = -1;
      }
    }
    this.dirty = true;
  }

  join(id, connection, now = Date.now()) {
    if (id !== "host" && !this.roster.has(id)) {
      throw new Error("Claim a Logbook seat before entering the spatial room.");
    }
    const existing = this.members.get(id);
    if (existing && existing.connection !== connection) {
      throw new Error(
        "This participant already has an active spatial connection.",
      );
    }
    if (!existing) {
      const index = this.positions.size;
      const position = this.positions.get(id) || {
        x: WORLD.circle.x + 120 * Math.cos(index * 2.4),
        y: WORLD.circle.y + 120 * Math.sin(index * 2.4),
        inCircle: true,
      };
      this.positions.set(id, position);
      this.members.set(id, {
        connection,
        sequence: -1,
        lastMove: now,
        movementBudget: WORLD.speed * 0.1,
        budget: 20,
        rateTime: now,
      });
    }
    this.lastActive = now;
    this.dirty = true;
  }

  leave(id, connection) {
    if (this.members.get(id)?.connection === connection) {
      this.members.delete(id);
      if (this.wakeGroup.has(id)) {
        if (id === "host") this.wakeGroup.clear();
        else {
          this.wakeGroup.delete(id);
          if (this.wakeGroup.size === 1) this.wakeGroup.clear();
        }
        this.epoch++;
      }
      this.lastActive = Date.now();
      this.dirty = true;
    }
  }

  wake(id, connection, params) {
    if (id !== "host" || this.members.get(id)?.connection !== connection)
      throw new Error("Only the connected Keeper can change wake groups.");
    if (!this.night)
      throw new Error("Wake groups are available only at night.");
    if (
      !params ||
      params.epoch !== this.epoch ||
      !Array.isArray(params.playerIds) ||
      params.playerIds.length > 20 ||
      new Set(params.playerIds).size !== params.playerIds.length ||
      params.playerIds.some(
        (playerId) => !this.roster.has(playerId) || !this.members.has(playerId),
      )
    )
      throw new Error("Invalid or stale wake group. Select connected players.");
    this.wakeGroup = new Set(
      params.playerIds.length ? ["host", ...params.playerIds] : [],
    );
    this.epoch++;
    this.dirty = true;
  }

  move(id, connection, params, now = Date.now()) {
    const member = this.members.get(id);
    if (!member || member.connection !== connection)
      throw new Error("Join the spatial room before moving.");
    member.budget = Math.min(
      20,
      member.budget + (Math.max(0, now - member.rateTime) * 15) / 1000,
    );
    member.rateTime = now;
    if (member.budget < 1) throw new Error("Spatial movement rate exceeded.");
    member.budget--;
    if (this.night) throw new Error("Movement is disabled at night.");
    if (
      !params ||
      params.epoch !== this.epoch ||
      !Number.isSafeInteger(params.sequence) ||
      params.sequence <= member.sequence
    )
      throw new Error("Stale spatial movement.");
    if (
      !Number.isFinite(params.x) ||
      !Number.isFinite(params.y) ||
      params.x < 0 ||
      params.x > WORLD.width ||
      params.y < 0 ||
      params.y > WORLD.height
    ) {
      throw new Error("Spatial coordinates are invalid or outside the map.");
    }
    const previous = this.positions.get(id);
    const distance = Math.hypot(params.x - previous.x, params.y - previous.y);
    member.movementBudget = Math.min(
      WORLD.speed * 0.25,
      member.movementBudget +
        (WORLD.speed * Math.max(0, now - member.lastMove)) / 1000,
    );
    member.lastMove = now;
    if (distance > member.movementBudget)
      throw new Error("Spatial movement exceeds the speed limit.");
    const position = { x: params.x, y: params.y };
    position.inCircle = inside(position, previous.inCircle);
    this.positions.set(id, position);
    member.sequence = params.sequence;
    member.movementBudget -= distance;
    this.lastActive = now;
    this.dirty = true;
  }

  snapshot(viewer = "host") {
    const awake = !this.night || this.wakeGroup.has(viewer);
    return {
      world: WORLD,
      epoch: this.epoch,
      revision: ++this.revision,
      night: this.night,
      awake,
      wakeGroup: viewer === "host" || awake ? [...this.wakeGroup] : [],
      eligibleIds: ["host", ...this.roster.keys()],
      participants: [...this.members.keys()]
        .filter(
          (id) =>
            !this.night ||
            viewer === "host" ||
            id === viewer ||
            (awake && this.wakeGroup.has(id)),
        )
        .map((id) => ({
          id,
          name: id === "host" ? "Keeper" : this.roster.get(id),
          keeper: id === "host",
          ...this.positions.get(id),
        })),
    };
  }
}

module.exports = { SpatialRoom, WORLD, COMMANDS, secureId, inside, proximity };
