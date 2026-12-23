import nightReference from "../../night_order_reference.json";

const NEWPLAYER = {
  name: "",
  id: "",
  connected: false,
  role: {},
  alignmentIndex: 0,
  isDrunk: false,
  reminders: [],
  isVoteless: false,
  hasTwoVotes: false,
  hasResponded: {},
  isDead: false,
  handRaised: false,
  pronouns: "",
  fates: [],
};

const state = () => ({
  players: [],
});

const getters = {
  alive({ players }) {
    return players.filter((player) => !player.isDead).length;
  },
  nonTravellers({ players }) {
    const nonTravellers = players.filter(
      (player) => player.role.type !== "traveller",
    );
    return Math.min(nonTravellers.length, 15);
  },
  // calculate a Map of player => night order
  nightOrder({ players }, getters, rootState) {
    const nightOrder = new Map();
    const reference = nightReference[rootState.town.id];
    const positions = { first: new Map(), other: new Map() };
    if (reference) {
      for (const night of ["first", "other"]) {
        let index = 0;
        reference[night].forEach((group) => {
          group.roles.forEach((role) => {
            index++;
            if (!positions[night].has(role.id))
              positions[night].set(role.id, []);
            positions[night].get(role.id).push(index);
          });
        });
      }
    }
    const addRole = (entity, role) => {
      const printedPosition = (night) => {
        const values = positions[night].get(role.id);
        if (values) return values.length === 1 ? values[0] : values.join(", ");
        if (reference && rootState.roles.has(role.id) && !role.isCustom)
          return 0;
        const instructions =
          night === "first"
            ? "firstNightInstructions"
            : "otherNightInstructions";
        const order = night === "first" ? "firstNight" : "otherNight";
        return role[instructions] ? role[order] || 0 : 0;
      };
      nightOrder.set(entity, {
        first: printedPosition("first"),
        other: printedPosition("other"),
      });
    };
    players.forEach((player) => addRole(player, player.role));
    rootState.npcs.forEach((role) => {
      addRole(role, role);
    });
    return nightOrder;
  },
};

const actions = {
  randomize({ state, commit }) {
    const players = state.players
      .map((a) => [Math.random(), a])
      .sort((a, b) => a[0] - b[0])
      .map((a) => a[1]);
    commit("set", players);
  },
  clearRoles({ state, commit, rootState }) {
    let players;
    if (rootState.session.isSpectator) {
      players = state.players.map((player) => {
        if (player.role.type !== "traveller") {
          player.role = {};
          player.alignmentIndex = 0;
          player.isDrunk = false;
        }
        player.reminders = [];
        return player;
      });
    } else {
      players = state.players.map(({ name, id, pronouns, connected }) => ({
        ...NEWPLAYER,
        name,
        id,
        pronouns,
        connected,
      }));
    }
    commit("set", players);
    commit("setBluff", undefined, { root: true });
  },
};

const mutations = {
  clear(state) {
    state.players = [];
  },
  set(state, players = []) {
    state.players = players.map((player) => ({
      ...player,
      fates: [...(player.fates || [])],
    }));
  },
  /**
  The update mutation also has a property for isFromSockets
  this property can be added to payload object for any mutations
  then can be used to prevent infinite loops when a property is
  able to be set from multiple different sessions on websockets.
  An example of this is in the sendPlayerPronouns and _updatePlayerPronouns
  in socket.js.
   */
  update(state, { player, property, value }) {
    const index = state.players.indexOf(player);
    if (index >= 0) {
      state.players[index][property] = value;
      if (property === "role" && value) {
        state.players[index].alignmentIndex = 0;
        state.players[index].isDrunk = false;
      }
    }
  },
  add(state, name) {
    state.players.push({
      ...NEWPLAYER,
      fates: [],
      name,
    });
  },
  remove(state, index) {
    state.players.splice(index, 1);
  },
  swap(state, [from, to]) {
    [state.players[from], state.players[to]] = [
      state.players[to],
      state.players[from],
    ];
    // hack: "modify" the array so that Vue notices something changed
    state.players.splice(0, 0);
  },
  move(state, [from, to]) {
    state.players.splice(to, 0, state.players.splice(from, 1)[0]);
  },
};

export default {
  namespaced: true,
  state,
  getters,
  actions,
  mutations,
};
