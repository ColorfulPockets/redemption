const crypto = require("node:crypto");

const {
  WORLD,
  inside,
  proximity,
  seatPosition,
} = require("../src/spatial/geometry.js");
const COMMANDS = new Set([
  "spatialConfigure",
  "spatialJoin",
  "spatialLeave",
  "spatialMove",
  "spatialWake",
  "spatialNomination",
  "spatialChatCall",
  "spatialRecall",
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
    this.nominations = false;
    this.seats = new Map();
    this.seatCount = 0;
    this.chatCalls = new Map();
    this.recall = null;
    this.recallRevision = 0;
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
    const seats = new Map();
    const seatCount = params.seatCount ?? params.players.length;
    if (
      !Number.isInteger(seatCount) ||
      seatCount < params.players.length ||
      seatCount > 20
    )
      throw new Error("Invalid spatial seat count.");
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
      const seat = player.seat ?? seats.size;
      if (
        !Number.isInteger(seat) ||
        seat < 0 ||
        seat >= seatCount ||
        [...seats.values()].includes(seat)
      )
        throw new Error("Invalid or duplicate spatial seat.");
      seats.set(player.id, seat);
    }
    this.roster = roster;
    this.seats = seats;
    this.seatCount = seatCount;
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
      this.nominations = false;
      this.chatCalls.clear();
      this.wakeGroup.clear();
      this.epoch++;
      for (const member of this.members.values()) {
        member.lastMove = Date.now();
        member.movementBudget = 0;
        member.sequence = -1;
      }
    }
    if (this.nominations) this.reseat();
    this.clearChatCalls();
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
      const position =
        (!this.nominations && this.positions.get(id)) || this.seatFor(id);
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
      this.chatCalls.delete(id);
      this.clearChatCalls();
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

  seatFor(id) {
    return id === "host"
      ? { x: WORLD.circle.x, y: WORLD.circle.y, inCircle: true }
      : seatPosition(this.seats.get(id), this.seatCount);
  }

  reseat() {
    for (const id of this.members.keys())
      this.positions.set(id, this.seatFor(id));
  }

  keeper(id, connection, params) {
    if (id !== "host" || this.members.get(id)?.connection !== connection)
      throw new Error(
        "Only the connected Keeper can change room phases or calls.",
      );
    if (!params || params.epoch !== this.epoch)
      throw new Error("Stale room command.");
  }

  nomination(id, connection, params) {
    this.keeper(id, connection, params);
    if (this.night || typeof params.active !== "boolean")
      throw new Error("Nomination phase is available only during day.");
    if (this.nominations === params.active) return;
    this.nominations = params.active;
    this.chatCalls.clear();
    this.epoch++;
    if (params.active) this.reseat();
    for (const member of this.members.values()) {
      member.lastMove = Date.now();
      member.sequence = -1;
      member.movementBudget = 0;
    }
    this.dirty = true;
  }

  callBack(id, connection, params) {
    this.keeper(id, connection, params);
    if (typeof params.active !== "boolean")
      throw new Error("Invalid circle call.");
    this.recall = params.active ? { id: ++this.recallRevision } : null;
    this.dirty = true;
  }

  chatCall(id, connection, params, now = Date.now()) {
    if (this.members.get(id)?.connection !== connection)
      throw new Error("Join the room before calling another participant.");
    if (
      !params ||
      params.epoch !== this.epoch ||
      this.night ||
      this.nominations
    )
      throw new Error(
        "Chat calls are available only during free daytime movement.",
      );
    const target = params.targetId;
    if (target === null) this.chatCalls.delete(id);
    else {
      const a = this.positions.get(id),
        b = this.positions.get(target);
      if (
        target === id ||
        !this.members.has(target) ||
        !a ||
        !b ||
        Math.hypot(a.x - b.x, a.y - b.y) < WORLD.radius
      )
        throw new Error(
          "Choose a connected avatar outside your personal radius.",
        );
      this.chatCalls.set(id, { targetId: target, expiresAt: now + 15000 });
    }
    this.dirty = true;
  }

  clearChatCalls(now = Date.now()) {
    for (const [id, call] of this.chatCalls)
      if (
        !this.members.has(id) ||
        !this.members.has(call.targetId) ||
        call.expiresAt <= now
      ) {
        this.chatCalls.delete(id);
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
    if (this.nominations)
      throw new Error("Movement is disabled during nominations.");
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
    this.clearChatCalls();
    const awake = !this.night || this.wakeGroup.has(viewer);
    return {
      world: WORLD,
      epoch: this.epoch,
      revision: ++this.revision,
      night: this.night,
      nominations: this.nominations,
      recall: this.recall,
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
          ...(this.chatCalls.has(id)
            ? { chatCall: this.chatCalls.get(id) }
            : {}),
          ...this.positions.get(id),
        })),
    };
  }
}

module.exports = {
  SpatialRoom,
  WORLD,
  COMMANDS,
  secureId,
  inside,
  proximity,
  seatPosition,
};
