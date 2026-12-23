import Vue from "vue";
import Vuex from "vuex";
import persistence from "./persistence";
import socket from "./socket";
import players from "./modules/players";
import session from "./modules/session";
import fates from "./modules/fates";
import townJSON from "../towns.json";
import rolesJSON from "../roles.json";
import jinxesJSON from "../jinxes.json";

Vue.use(Vuex);

// helper functions
const clean = (id) => id.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");

const roleTypesById = new Map(rolesJSON.map((role) => [role.id, role.type]));

const getRolesByTown = (town = townJSON[0]) => {
  return new Map(
    town.roles
      .map((id) => rolesJSONbyId.get(id))
      .filter((role) => role && !["modifier", "fate"].includes(role.type))
      .map((role) => [role.id, role]),
  );
};

const getNpcs = () => {
  return new Map(
    rolesFormatted
      .filter((role) => role.type === "modifier")
      .map((role) => [role.id, role]),
  );
};

let firstNightIndex = 0;
let otherNightIndex = 0;
const rolesFormatted = rolesJSON.map((role) => ({
  ...role,
  firstNight: role.firstNightInstructions ? ++firstNightIndex : 0,
  otherNight: role.otherNightInstructions ? ++otherNightIndex : 0,
}));

const getVisitorsNotInTown = (town = townJSON[0]) => {
  return new Map(
    rolesFormatted
      .filter(
        (role) => role.type === "traveller" && !town.roles.includes(role.id),
      )
      .map((role) => [role.id, role]),
  );
};

const set =
  (key) =>
  ({ logbook }, val) => {
    logbook[key] = val;
  };

const toggle =
  (key) =>
  ({ logbook }, val) => {
    if (val === true || val === false) {
      logbook[key] = val;
    } else {
      logbook[key] = !logbook[key];
    }
  };

// global data maps
const townJSONbyId = new Map(townJSON.map((town) => [town.id, town]));
const rolesJSONbyId = new Map(
  rolesFormatted
    .filter((role) => role.type !== "fate")
    .map((role) => [role.id, role]),
);

// jinxes
let jinxes = {};
try {
  jinxes = new Map(
    jinxesJSON.map(({ id, jinx }) => [
      clean(id),
      new Map(jinx.map(({ id, reason }) => [clean(id), reason])),
    ]),
  );
  // });
} catch (e) {
  console.error("couldn't load jinxes", e);
}

// base definition for custom roles
const customRole = {
  id: "",
  name: "",
  image: "",
  ability: "",
  town: "custom",
  timing: [],
  firstNightInstructions: "",
  otherNightInstructions: "",
  reminders: [],
  remindersGlobal: [],
  flavor: "",
  type: "townsfolk",
  isCustom: true,
};

export default new Vuex.Store({
  modules: {
    players,
    session,
    fates,
  },
  state: {
    logbook: {
      isNight: false,
      isNightOrder: true,
      isPublic: false,
      isMenuOpen: false,
      isStatic: false,
      isMuted: false,
      isImageOptIn: false,
      isMockAssignmentsAllowed: false,
      zoom: 0,
      background: "",
      nightNumber: 0,
      nightStart: null,
      nightEnd: null,
    },
    modals: {
      town: false,
      npc: false,
      gameState: false,
      messages: false,
      nightOrder: false,
      reference: false,
      reminder: false,
      role: false,
      roles: false,
      voteHistory: false,
      fate: false,
      fateSelection: false,
    },
    town: townJSONbyId.get("fh") || townJSON[0],
    roles: getRolesByTown(),
    npcs: [],
    bluffs: [{}, {}, {}],
    otherTravellers: getVisitorsNotInTown(),
    otherNpcs: getNpcs(),
    jinxes,
  },
  getters: {
    /**
     * Return all custom roles, with default values and non-essential data stripped.
     * Role object keys will be replaced with a numerical index to conserve bandwidth.
     * @param roles
     * @param npcs
     * @returns {[]}
     */
    customRolesStripped: ({ roles, npcs }) => {
      const customRoles = [];
      const customKeys = Object.keys(customRole);
      const strippedProps = [];
      new Map([...roles, ...npcs.map((npc) => [npc.id, npc])]).forEach(
        (role) => {
          if (!role.isCustom) {
            customRoles.push({ id: role.id });
          } else {
            const strippedRole = {};
            for (let prop in role) {
              if (strippedProps.includes(prop)) {
                continue;
              }
              const value = role[prop];
              if (customKeys.includes(prop) && value !== customRole[prop]) {
                strippedRole[customKeys.indexOf(prop)] = value;
              }
            }
            customRoles.push(strippedRole);
          }
        },
      );
      return customRoles;
    },
    getImage:
      ({ logbook }) =>
      (role, alignmentIndex) => {
        if (role.image && logbook.isImageOptIn) {
          if (Array.isArray(role.image)) {
            return role.image[alignmentIndex] || role.image[0];
          }
          return role.image;
        }
        const variant =
          {
            townsfolk: "good",
            strangers: "good",
            corrupted: "evil",
            beasts: "evil",
            fate: "fate",
          }[role.type || roleTypesById.get(role.id)] || "other";
        const iconPath = `./${variant}/${role.id}.svg`;
        const roleIcons = require.context(
          "../assets/generated-redemption/icons",
          true,
          /\.svg$/,
        );
        if (roleIcons.keys().includes(iconPath)) {
          return roleIcons(iconPath);
        }
        if (role.type === "generic") {
          return "";
        }
        return require("../assets/placeholders/role-icon.svg");
      },
    clean: () => (id) => clean(id),
    rolesJSONbyId: () => rolesJSONbyId,
  },
  mutations: {
    setFateSnapshot(state, snapshot) {
      state.fates.available = [...snapshot.available];
      state.players.players.forEach((player, index) => {
        Vue.set(player, "fates", [...snapshot.assignments[index]]);
      });
    },
    setZoom: set("zoom"),
    setBackground: set("background"),
    toggleMuted: toggle("isMuted"),
    toggleMenu: toggle("isMenuOpen"),
    toggleNightOrder: toggle("isNightOrder"),
    toggleStatic: toggle("isStatic"),
    toggleMockAssignments: toggle("isMockAssignmentsAllowed"),
    toggleNight({ logbook, players, town, session }, val) {
      // Reset the hasResponded var for the next night.
      players.players.map((player) => {
        player.hasResponded = {};
      });

      // This function can be called with an explicit value pushed from the
      // socket. In that case, the value the host has declared takes effect,
      // assuming it is at least a valid boolean.
      if (val === true || val === false) {
        logbook.isNight = val;
      } else {
        logbook.isNight = !logbook.isNight;
      }

      // Record the length of days and nights if is ST.
      if (!session.isSpectator) {
        return;
      }
      if (logbook.isNight) {
        logbook.nightNumber++;
        logbook.nightStart = new Date();

        if (logbook.nightEnd !== null) {
          const duration = Math.floor(
            Math.abs(logbook.nightStart - logbook.nightEnd) / 1000,
          );
          gtag("event", "day_end", {
            duration: duration,
            playerCount: players.players.length,
            nightNumber: logbook.nightNumber,
            town: town.name,
          });
        }
      } else if (logbook.nightStart !== null) {
        logbook.nightEnd = new Date();
        const duration = Math.floor(
          Math.abs(logbook.nightEnd - logbook.nightStart) / 1000,
        );
        gtag("event", "night_end", {
          duration: duration,
          playerCount: players.players.length,
          nightNumber: logbook.nightNumber,
          town: town.name,
        });
      }
    },
    toggleLogbook: toggle("isPublic"),
    toggleImageOptIn: toggle("isImageOptIn"),
    toggleModal({ modals }, name) {
      if (name) {
        modals[name] = !modals[name];
      }
      for (let modal in modals) {
        if (modal === name) continue;
        modals[modal] = false;
      }
    },
    /**
     * Store custom roles
     * @param state
     * @param roles Array of role IDs or full role definitions
     */
    setCustomRoles(state, roles) {
      const processedRoles = roles
        // replace numerical role object keys with matching key names
        .map((role) => {
          if (role[0]) {
            const customKeys = Object.keys(customRole);
            const mappedRole = {};
            for (let prop in role) {
              if (customKeys[prop]) {
                mappedRole[customKeys[prop]] = role[prop];
              }
            }
            return mappedRole;
          } else {
            return role;
          }
        })
        // clean up role.id and role.type
        .map((role) => {
          role.id = clean(role.id);
          if (role.type === "traveler") {
            role.type = "traveller";
          }
          return role;
        })
        // map existing roles to base definitions or pre-populate custom roles
        .map((role) => {
          const existingRole =
            rolesJSONbyId.get(role.id) || state.roles.get(role.id);
          return existingRole
            ? { ...existingRole }
            : Object.assign({}, customRole, role);
        })
        // default empty icons and derive night order from role instructions
        .map((role) => {
          role.imageAlt = // map type to generic icon
            {
              townsfolk: "townsfolk",
              strangers: "strangers",
              corrupted: "corrupted",
              beasts: "beasts",
              modifier: "modifier",
              fate: "fate",
            }[role.type] || "traveller";
          if (role.jinxes && role.jinxes.length) {
            role.jinxes = new Map(
              role.jinxes.map(({ id, reason }) => [clean(id), reason]),
            );
          }
          return role;
        })
        // keep unsupported future types in JSON, but not in site state
        .filter(
          (role) =>
            role.name && role.ability && role.type && role.type !== "fate",
        );
      let firstNightIndex = 0;
      let otherNightIndex = 0;
      processedRoles.forEach((role) => {
        role.firstNight = role.firstNightInstructions ? ++firstNightIndex : 0;
        role.otherNight = role.otherNightInstructions ? ++otherNightIndex : 0;
      });
      // convert to Map without NPCs and set roles
      state.roles = new Map(
        processedRoles
          .filter((role) => !["modifier", "fate"].includes(role.type))
          .map((role) => [role.id, role]),
      );
      // update NPCS to include custom NPCs from this script
      state.otherNpcs = new Map([
        ...processedRoles
          .filter((role) => ["modifier", "fate"].includes(role.type))
          .map((r) => [r.id, r]),
        ...state.otherNpcs,
      ]);
      // update extra visitor map to only show visitors not in this script
      state.otherTravellers = new Map(
        rolesFormatted
          .filter(
            (r) =>
              r.type === "traveller" &&
              !processedRoles.some((i) => i.id === r.id),
          )
          .map((role) => [role.id, role]),
      );
      // check for NPCs and set those, if present
      processedRoles.forEach((role) => {
        if (
          state.otherNpcs.has(role.id || role) &&
          !state.npcs.some((npc) => npc.id === role.id)
        ) {
          state.npcs.push(state.otherNpcs.get(role.id || role));
        }
      });
      if (
        processedRoles.some((role) =>
          new Map([
            ...(state.jinxes.get(role.id) || []),
            ...(role.jinxes || []),
          ])
            .keys()
            .some((second) =>
              processedRoles.some((role) => role.id === second),
            ),
        ) &&
        !state.npcs.some((npc) => npc.id === "djinn")
      ) {
        state.npcs.push(state.otherNpcs.get("djinn"));
      }
    },
    setBluff(state, { index, role } = {}) {
      if (index !== undefined) {
        state.bluffs.splice(index, 1, role);
      } else {
        state.bluffs = [{}, {}, {}];
      }
    },
    setNpcs(state, { index, npcs } = {}) {
      if (index !== undefined) {
        state.npcs.splice(index, 1);
      } else if (npcs) {
        if (!Array.isArray(npcs)) {
          state.npcs.push(npcs);
        } else {
          state.npcs = npcs;
        }
      } else {
        state.npcs = [];
      }
    },
    setTown(state, town) {
      state.fates.available = [];
      state.fates.selected = "";
      state.players.players.forEach((player) => {
        Vue.set(player, "fates", []);
      });
      state.logbook.nightNumber = 0;
      state.logbook.nightStart = null;
      state.logbook.nightEnd = null;

      if (townJSONbyId.has(town.id)) {
        state.town = townJSONbyId.get(town.id);
        state.roles = getRolesByTown(state.town);
        state.otherTravellers = getVisitorsNotInTown(state.town);
      } else {
        state.town = town;
      }

      state.modals.town = false;
    },
  },
  plugins: [persistence, socket],
});
