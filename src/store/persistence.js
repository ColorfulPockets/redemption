module.exports = (store) => {
  const legacyLogbookKey = "isGrimoire";
  if (localStorage.getItem(legacyLogbookKey)) {
    localStorage.setItem("isLogbook", 1);
    localStorage.removeItem(legacyLogbookKey);
  }
  const updatePagetitle = (isPublic) =>
    (document.title = `Redemption of Fell Harbor ${
      isPublic ? "Town Square" : "Logbook"
    }`);

  // initialize data
  if (localStorage.getItem("background")) {
    store.commit("setBackground", localStorage.background);
  }
  if (localStorage.getItem("muted")) {
    store.commit("toggleMuted", true);
  }
  if (localStorage.getItem("static")) {
    store.commit("toggleStatic", true);
  }
  if (localStorage.getItem("mockAssignments")) {
    store.commit("toggleMockAssignments", true);
  }
  if (localStorage.getItem("imageOptIn")) {
    store.commit("toggleImageOptIn", true);
  }
  if (localStorage.getItem("zoom")) {
    store.commit("setZoom", parseFloat(localStorage.getItem("zoom")));
  }
  if (localStorage.getItem("isLogbook")) {
    store.commit("toggleLogbook", false);
    updatePagetitle(false);
  }
  if (localStorage.rofhRoles !== undefined) {
    store.commit("setCustomRoles", JSON.parse(localStorage.rofhRoles));
    store.commit("setTown", { id: "custom" });
  }
  if (localStorage.rofhTown !== undefined) {
    // this will initialize state.roles for official towns
    store.commit("setTown", JSON.parse(localStorage.rofhTown));
  }
  if (localStorage.rofhBluffs !== undefined) {
    JSON.parse(localStorage.rofhBluffs).forEach((role, index) => {
      store.commit("setBluff", {
        index,
        role: store.state.roles.get(role) || {},
      });
    });
  }
  if (localStorage.rofhNpcs !== undefined) {
    store.commit("setNpcs", {
      npcs: JSON.parse(localStorage.rofhNpcs).map(
        (npc) => store.state.otherNpcs.get(npc.id) || npc,
      ),
    });
  }
  if (localStorage.rofhPlayers) {
    store.commit(
      "players/set",
      JSON.parse(localStorage.rofhPlayers).map((player) => ({
        ...player,
        role:
          store.state.roles.get(player.role) ||
          store.getters.rolesJSONbyId.get(player.role) ||
          {},
      })),
    );
  }
  if (localStorage.rofhFates) {
    store.dispatch("fates/restore", JSON.parse(localStorage.rofhFates));
  }
  /**** Session related data *****/
  if (localStorage.getItem("rofhPlayerId")) {
    store.commit("session/setPlayerId", localStorage.getItem("rofhPlayerId"));
  }
  if (localStorage.getItem("rofhPlayerSecret")) {
    store.commit(
      "session/setPlayerSecret",
      localStorage.getItem("rofhPlayerSecret"),
    );
  }
  if (localStorage.getItem("rofhSession") && !window.location.hash.substr(1)) {
    const [spectator, sessionId] = JSON.parse(
      localStorage.getItem("rofhSession"),
    );
    store.commit("session/setSpectator", spectator);
    store.commit("session/setSessionId", sessionId);
  }

  // listen to mutations
  store.subscribe(({ type, payload }, state) => {
    if (
      type === "fates/setAvailable" ||
      type === "fates/reset" ||
      type === "setFateSnapshot" ||
      type === "setTown" ||
      type.startsWith("players/")
    ) {
      localStorage.setItem(
        "rofhFates",
        JSON.stringify({
          available: state.fates.available,
          assignments: state.players.players.map(
            (player) => player.fates || [],
          ),
        }),
      );
    }
    switch (type) {
      case "toggleLogbook":
        if (!state.logbook.isPublic) {
          localStorage.setItem("isLogbook", 1);
        } else {
          localStorage.removeItem("isLogbook");
        }
        updatePagetitle(state.logbook.isPublic);
        break;
      case "setBackground":
        if (payload) {
          localStorage.setItem("background", payload);
        } else {
          localStorage.removeItem("background");
        }
        break;
      case "toggleMuted":
        if (state.logbook.isMuted) {
          localStorage.setItem("muted", 1);
        } else {
          localStorage.removeItem("muted");
        }
        break;
      case "toggleStatic":
        if (state.logbook.isStatic) {
          localStorage.setItem("static", 1);
        } else {
          localStorage.removeItem("static");
        }
        break;
      case "toggleMockAssignments":
        if (state.logbook.isMockAssignmentsAllowed) {
          localStorage.setItem("mockAssignments", 1);
        } else {
          localStorage.removeItem("mockAssignments");
        }
        break;
      case "toggleImageOptIn":
        if (state.logbook.isImageOptIn) {
          localStorage.setItem("imageOptIn", 1);
        } else {
          localStorage.removeItem("imageOptIn");
        }
        break;
      case "setZoom":
        if (payload !== 0) {
          localStorage.setItem("zoom", payload);
        } else {
          localStorage.removeItem("zoom");
        }
        break;
      case "setTown":
        localStorage.setItem("rofhTown", JSON.stringify(payload));
        if (state.town.id !== "custom") {
          localStorage.removeItem("rofhRoles");
        }
        localStorage.setItem(
          "rofhNpcs",
          JSON.stringify(
            state.npcs.map((npc) => (npc.isCustom ? npc : { id: npc.id })),
          ),
        );
        break;
      case "setCustomRoles":
        if (!payload.length) {
          localStorage.removeItem("rofhRoles");
        } else {
          localStorage.setItem("rofhRoles", JSON.stringify(payload));
          localStorage.setItem(
            "rofhNpcs",
            JSON.stringify(
              state.npcs.map((npc) => (npc.isCustom ? npc : { id: npc.id })),
            ),
          );
        }
        break;
      case "setBluff":
        localStorage.setItem(
          "rofhBluffs",
          JSON.stringify(state.bluffs.map(({ id }) => id)),
        );
        break;
      case "setNpcs":
        localStorage.setItem(
          "rofhNpcs",
          JSON.stringify(
            state.npcs.map((npc) => (npc.isCustom ? npc : { id: npc.id })),
          ),
        );
        break;
      case "players/add":
      case "players/update":
      case "players/remove":
      case "players/clear":
      case "players/set":
      case "players/swap":
      case "players/move":
        if (state.players.players.length) {
          localStorage.setItem(
            "rofhPlayers",
            JSON.stringify(
              state.players.players.map((player) => ({
                ...player,
                // simplify the stored data
                role: player.role.id || {},
              })),
            ),
          );
        } else {
          localStorage.removeItem("rofhPlayers");
        }
        break;
      case "session/setSessionId":
        if (payload) {
          localStorage.setItem(
            "rofhSession",
            JSON.stringify([state.session.isSpectator, payload]),
          );
        } else {
          localStorage.removeItem("rofhSession");
        }
        break;
      case "session/setPlayerId":
        if (payload) {
          localStorage.setItem("rofhPlayerId", payload);
        } else {
          localStorage.removeItem("rofhPlayerId");
        }
        break;
      case "session/setPlayerSecret":
        if (payload) {
          localStorage.setItem("rofhPlayerSecret", payload);
        } else {
          localStorage.removeItem("rofhPlayerSecret");
        }
        break;
    }
  });
};
