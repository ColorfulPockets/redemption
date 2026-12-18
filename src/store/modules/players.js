const NEWPLAYER = {
  name: "",
  id: "",
  connected: false,
  role: {},
  alignmentIndex: 0,
  reminders: [],
  isVoteless: false,
  hasTwoVotes: false,
  hasResponded: {},
  isDead: false,
  handRaised: false,
  pronouns: "",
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
      (player) => player.role.team !== "traveller",
    );
    return Math.min(nonTravellers.length, 15);
  },
  // calculate a Map of player => night order
  nightOrder({ players }, getters, rootState) {
    const town = rootState.town;
    const otherTravellers = rootState.otherTravellers;
    const firstNight = [];
    const otherNight = [];
    players.forEach(({ role }) => {
      role.firstNightInTown = town.firstNight
        ? otherTravellers.has(role.id)
          ? role.firstNight
            ? town.firstNight.indexOf("dusk") + 1.2
            : 0
          : town.firstNight.indexOf(role.id) + 1
        : town.otherNight &&
            !rootState.roles.has(role.id) &&
            !otherTravellers.has(role.id)
          ? 0
          : role.firstNight;
      role.otherNightInTown = town.otherNight
        ? otherTravellers.has(role.id)
          ? role.otherNight
            ? town.otherNight.indexOf("dusk") + 1.2
            : 0
          : town.otherNight.indexOf(role.id) + 1
        : town.firstNight &&
            !rootState.roles.has(role.id) &&
            !otherTravellers.has(role.id)
          ? 0
          : role.otherNight;
      if (role.firstNightInTown && !firstNight.includes(role)) {
        firstNight.push(role);
      }
      if (role.otherNightInTown && !otherNight.includes(role)) {
        otherNight.push(role);
      }
    });
    rootState.npcs.forEach((npc) => {
      npc.firstNightInTown =
        town.firstNight && town.firstNight.includes(npc.id)
          ? town.firstNight.indexOf(npc.id) + 1
          : town.firstNight && npc.firstNight
            ? town.firstNight.indexOf("dusk") + 1.1
            : npc.firstNight;
      npc.otherNightInTown =
        town.otherNight && town.otherNight.includes(npc.id)
          ? town.otherNight.indexOf(npc.id) + 1
          : town.otherNight && npc.otherNight
            ? town.otherNight.indexOf("dusk") + 1.1
            : npc.otherNight;
      if (npc.firstNightInTown && !firstNight.includes(npc)) {
        firstNight.push(npc);
      }
      if (npc.otherNightInTown && !otherNight.includes(npc)) {
        otherNight.push(npc);
      }
    });
    firstNight.sort((a, b) => a.firstNightInTown - b.firstNightInTown);
    otherNight.sort((a, b) => a.otherNightInTown - b.otherNightInTown);
    const nightOrder = new Map();
    players.forEach((player) => {
      const first = firstNight.indexOf(player.role) + 1;
      const other = otherNight.indexOf(player.role) + 1;
      nightOrder.set(player, { first, other });
    });
    rootState.npcs.forEach((role) => {
      const first = firstNight.indexOf(role) + 1;
      const other = otherNight.indexOf(role) + 1;
      nightOrder.set(role, { first, other });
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
        if (player.role.team !== "traveller") {
          player.role = {};
          player.alignmentIndex = 0;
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
    state.players = players;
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
      if (property === "role" && value) state.players[index].alignmentIndex = 0;
    }
  },
  add(state, name) {
    state.players.push({
      ...NEWPLAYER,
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
