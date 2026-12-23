import reference from "../../night_order_reference.json";
import counts from "../../counts.json";

const fail = (message) => {
  alert(message);
};

export default {
  namespaced: true,
  state: () => ({ available: [], selected: "" }),
  getters: {
    deck: (state, getters, rootState) =>
      (reference[rootState.town.id] || {}).fates || [],
    selectionSize: (state, getters) => Math.min(3, getters.deck.length),
    assigned: (state, getters, rootState) =>
      rootState.players.players.flatMap((player) => player.fates || []),
    limit: (state, getters, rootState, rootGetters) => {
      const count = rootGetters["players/nonTravellers"];
      const value = (counts[Math.max(0, count - 5)] || {}).fatesUsed;
      return Number.isInteger(value) && value >= 0 ? value : 3;
    },
    locked: (state, getters) => getters.assigned.length >= getters.limit,
    remaining: (state, getters) =>
      getters.deck.filter(
        (fate) =>
          state.available.includes(fate.id) &&
          !getters.assigned.includes(fate.id),
      ),
  },
  mutations: {
    setAvailable(state, ids) {
      state.available = [...ids];
    },
    select(state, id) {
      state.selected = id;
    },
    reset(state) {
      state.available = [];
      state.selected = "";
    },
  },
  actions: {
    configure({ getters, rootState, commit }, ids) {
      if (rootState.session.isSpectator)
        return fail("Only the Keeper can choose available Fates.");
      const valid = getters.deck.map((fate) => fate.id);
      if (
        !Array.isArray(ids) ||
        ids.length !== getters.selectionSize ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !valid.includes(id))
      )
        return fail(`Choose ${getters.selectionSize} different Fates.`);
      if (getters.assigned.length)
        return fail("Return all assigned Fates before changing availability.");
      commit("setAvailable", ids);
      commit("toggleModal", undefined, { root: true });
    },
    assign({ state, getters, rootState, commit }, { id, playerIndex }) {
      if (rootState.session.isSpectator)
        return fail("Only the Keeper can assign Fates.");
      const player = rootState.players.players[playerIndex];
      if (
        !Number.isInteger(playerIndex) ||
        !player ||
        !state.available.includes(id) ||
        !getters.deck.some((fate) => fate.id === id) ||
        getters.assigned.includes(id) ||
        getters.locked
      )
        return fail(
          "This Fate cannot be assigned. Check availability and the Fates Used limit.",
        );
      commit(
        "players/update",
        { player, property: "fates", value: [...(player.fates || []), id] },
        { root: true },
      );
    },
    return({ rootState, commit }, { id, playerIndex }) {
      if (rootState.session.isSpectator)
        return fail("Only the Keeper can return Fates.");
      const player = rootState.players.players[playerIndex];
      if (
        !Number.isInteger(playerIndex) ||
        !player ||
        !(player.fates || []).includes(id)
      )
        return fail("This player does not have that Fate.");
      commit(
        "players/update",
        {
          player,
          property: "fates",
          value: player.fates.filter((fate) => fate !== id),
        },
        { root: true },
      );
    },
    restore({ getters, rootState, commit }, snapshot) {
      // Snapshots contain public IDs only, never private role assignments.
      const valid = new Set(getters.deck.map((fate) => fate.id));
      if (
        !snapshot ||
        !Array.isArray(snapshot.available) ||
        !Array.isArray(snapshot.assignments) ||
        (snapshot.available.length !== 0 &&
          snapshot.available.length !== getters.selectionSize) ||
        new Set(snapshot.available).size !== snapshot.available.length ||
        snapshot.available.some((id) => !valid.has(id)) ||
        snapshot.assignments.length !== rootState.players.players.length
      )
        return fail(
          "Unable to load Fate state: invalid availability or player list.",
        );
      const assigned = snapshot.assignments.flat();
      if (
        snapshot.assignments.some((ids) => !Array.isArray(ids)) ||
        new Set(assigned).size !== assigned.length ||
        assigned.some((id) => !snapshot.available.includes(id))
      )
        return fail(
          "Unable to load Fate state: invalid or duplicated assignments.",
        );
      commit("setFateSnapshot", snapshot, { root: true });
    },
  },
};
