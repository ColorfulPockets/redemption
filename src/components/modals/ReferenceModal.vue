<template>
  <Modal
    class="role-reference"
    @close="toggleModal('reference')"
    v-if="modals.reference && roles.size"
  >
    <font-awesome-icon
      @click="toggleModal('nightOrder')"
      icon="cloud-moon"
      class="toggle"
      title="Show Night Order"
    />
    <div class="sheet">
      <header
        class="sheet-header"
        :class="{ 'has-modifiers': modifiers.length }"
      >
        <h3>{{ town.name || "Custom Town" }}</h3>
        <details class="modifiers" v-if="modifiers.length">
          <summary>
            <strong>Modifiers:</strong>
            {{ modifiers.map((modifier) => modifier.name).join(", ") }}
          </summary>
          <p v-for="modifier in modifiers" :key="modifier.id">
            <strong>{{ modifier.name }}:</strong> {{ modifier.ability }}
          </p>
        </details>
      </header>

      <section
        v-for="group in roleSections"
        :key="group.type"
        :class="['type', group.type]"
      >
        <aside>
          <h4>{{ roleTypeName(group.type) }}</h4>
        </aside>
        <div class="columns">
          <ul v-for="(column, columnIndex) in group.columns" :key="columnIndex">
            <li v-for="role in column" :key="role.id">
              <span
                class="icon"
                v-if="role.id"
                :style="{ backgroundImage: `url(${getImage(role, 0)})` }"
              ></span>
              <div class="role">
                <span
                  class="player"
                  v-if="!grimoire.isPublic && playersByRole[role.id]"
                  >{{ playersByRole[role.id].join(", ") }}</span
                >
                <span class="name">{{ role.name }}</span>
                <span class="ability"
                  ><template v-for="(part, index) in abilityParts(role.ability)"
                    ><strong v-if="part.bold" :key="index">{{
                      part.text
                    }}</strong
                    ><template v-else>{{ part.text }}</template></template
                  ></span
                >
              </div>
            </li>
          </ul>
        </div>
      </section>

      <section class="type jinxed" v-if="jinxed.length">
        <aside>
          <h4>Jinxed</h4>
        </aside>
        <ul class="jinx-list">
          <li v-for="(jinx, index) in jinxed" :key="index">
            <span
              class="icon"
              :style="{ backgroundImage: `url(${getImage(jinx.first, 0)})` }"
            ></span>
            <span
              class="icon"
              :style="{ backgroundImage: `url(${getImage(jinx.second, 0)})` }"
            ></span>
            <div class="role">
              <span class="name"
                >{{ jinx.first.name }} & {{ jinx.second.name }}</span
              >
              <span class="ability">{{ jinx.reason }}</span>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import { mapGetters, mapMutations, mapState } from "vuex";
import timingOrder from "../../assets/generated-redemption/role-sheet-ordering.json";

const timingRanks = new Map(
  timingOrder.map((timing, index) => [timing, index]),
);

function roleTimingRank(role) {
  const timings = Array.isArray(role.timing) ? role.timing : [];
  return timings.reduce((rank, timing) => {
    const position = timingRanks.get(String(timing).trim().toLowerCase());
    return position === undefined ? rank : Math.min(rank, position);
  }, timingOrder.length);
}

export default {
  components: {
    Modal,
  },
  computed: {
    /**
     * Return a list of jinxes in the form of role IDs and a reason
     * @returns {*[]} [{first, second, reason}]
     */
    jinxed: function () {
      const jinxed = [];
      const pushAllJinxes = (role, jinxes) => {
        jinxes.forEach((reason, second) => {
          if (this.roles.get(second)) {
            jinxed.push({
              first: role,
              second: this.roles.get(second),
              reason,
            });
          }
        });
      };
      this.roles.forEach((role) => {
        if (this.jinxes.get(role.id))
          pushAllJinxes(role, this.jinxes.get(role.id));
        if (role.jinxes) pushAllJinxes(role, role.jinxes);
      });
      return jinxed;
    },
    rolesGrouped: function () {
      const rolesGrouped = {};
      this.roles.forEach((role) => {
        if (!rolesGrouped[role.type]) {
          rolesGrouped[role.type] = [];
        }
        rolesGrouped[role.type].push(role);
      });
      return rolesGrouped;
    },
    roleSections() {
      const standard = ["townsfolk", "strangers", "corrupted", "beasts"];
      const types = Object.keys(this.rolesGrouped).filter(
        (type) => type !== "modifier",
      );
      return [
        ...standard.filter((type) => types.includes(type)),
        ...types.filter((type) => !standard.includes(type)),
      ].map((type) => {
        const roles = [...this.rolesGrouped[type]].sort((a, b) => {
          const timingDifference = roleTimingRank(a) - roleTimingRank(b);
          if (timingDifference) return timingDifference;
          const first = (a.name || "").toLowerCase();
          const second = (b.name || "").toLowerCase();
          return first < second ? -1 : first > second ? 1 : 0;
        });
        const middle = Math.ceil(roles.length / 2);
        return { type, columns: [roles.slice(0, middle), roles.slice(middle)] };
      });
    },
    modifiers() {
      const modifiers = new Map();
      (this.town.roles || []).forEach((id) => {
        const role = this.otherNpcs.get(id);
        if (role && role.type === "modifier") modifiers.set(role.id, role);
      });
      [...this.npcs, ...(this.rolesGrouped.modifier || [])].forEach((role) => {
        if (role.type === "modifier") modifiers.set(role.id, role);
      });
      return [...modifiers.values()];
    },
    playersByRole: function () {
      const players = {};
      this.players.forEach(({ name, role }) => {
        if (role && role.id) {
          if (!players[role.id]) {
            players[role.id] = [];
          }
          players[role.id].push(name);
        }
      });
      return players;
    },
    ...mapGetters(["getImage"]),
    ...mapState([
      "roles",
      "modals",
      "town",
      "grimoire",
      "jinxes",
      "npcs",
      "otherNpcs",
    ]),
    ...mapState("players", ["players"]),
  },
  methods: {
    abilityParts(ability) {
      const phrases =
        /(Each Night|Night 2\+|Night 1|Once per game|Setup|Day 2\+|Night End)/gi;
      return (ability || "").split(phrases).map((text, index) => ({
        text,
        bold: index % 2 === 1,
      }));
    },
    roleTypeName(type) {
      return (
        {
          townsfolk: "Townsfolk",
          strangers: "Strangers",
          corrupted: "Corrupted",
          beasts: "Beasts",
          traveller: "Visitor",
          modifier: "Modifier",
        }[type] || type
      );
    },
    ...mapMutations(["toggleModal"]),
  },
};
</script>

<style lang="scss" scoped>
.role-reference ::v-deep .modal {
  width: 90vw;
  max-width: 1100px;
  max-height: 95%;
  overflow: auto;
  padding: 40px 20px 20px;
}

.role-reference ::v-deep .modal.maximized {
  width: 100%;
  max-width: 100%;
  max-height: 100%;
}

.toggle {
  position: absolute;
  left: 20px;
  top: 15px;
  z-index: 1;
  cursor: pointer;
  &:hover {
    color: red;
  }
}

.sheet {
  color: #241b16;
  background: url("../../assets/generated-redemption/parchment.jpg") center top /
    cover;
  font-family: "Times New Roman", serif;
  box-shadow: 0 0 5px #777;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: center;
  border-top: 5px double #000;
  border-bottom: 5px double #000;
  text-align: center;
  padding: 3px 8px;
  h3 {
    font:
      bold 2em/1.1 "Academy Engraved LET",
      "Times New Roman",
      serif;
    min-width: 0;
    text-align: center;
    padding: 0;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
}

.sheet-header.has-modifiers {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.modifiers {
  text-align: left;
  font-size: 0.8em;
  line-height: 1.15;
  overflow-wrap: anywhere;
  summary {
    cursor: pointer;
  }
  p {
    white-space: pre-line;
    margin: 0.35em 0;
  }
}

.type {
  display: flex;
  align-items: stretch;
  border-bottom: 5px double #000;

  aside {
    flex: 0 0 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #3b3b3b;
    color: #f7edda;
    border-right: 1px solid #17110d;
    box-shadow: inset -6px 0 6px -6px #1b120d;
  }

  h4 {
    align-self: center;
    margin: 0;
    text-align: center;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    text-transform: uppercase;
    font:
      bold 0.9em "DIN Condensed",
      "Arial Narrow",
      sans-serif;
  }

  &.corrupted,
  &.beasts {
    aside {
      background: #dedede;
      color: #000;
    }
    .columns {
      background: rgba(0, 0, 0, 0.5);
      color: #fff;
    }
    .name {
      color: #dedede;
    }
    .player {
      color: #fff;
    }
  }
}

.columns,
.jinx-list {
  flex: 1;
  min-width: 0;
}

.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  ul + ul {
    border-left: 1px solid transparent;
    border-image: linear-gradient(transparent, #17110d, transparent) 1;
  }
}

.type ul {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: stretch;
  padding: 5px;
  min-width: 0;
}

.type li {
  display: flex;
  align-items: center;
  min-height: 82px;
  width: 100%;
  padding: 5px 4px;
}

.icon {
  flex: 0 0 88px;
  width: 88px;
  height: 88px;
  background: center / 155% no-repeat;
}

.role {
  flex: 1;
  min-width: 0;
  line-height: 1.15;
}

.name {
  display: block;
  color: #3b3b3b;
  font-weight: bold;
}

.ability {
  display: block;
  white-space: pre-line;
  overflow-wrap: anywhere;
  font-size: 0.9em;
}

.player {
  float: right;
  color: #514840;
  font-size: 0.75em;
  margin-left: 5px;
}

.jinxed .icon {
  flex-basis: 45px;
  width: 45px;
}

@media (max-width: 700px) {
  .role-reference ::v-deep .modal {
    width: 95vw;
    max-width: 95%;
    padding: 40px 8px 8px;
  }
  .columns {
    grid-template-columns: minmax(0, 1fr);
    ul + ul {
      border: 0;
    }
    .sheet-header.has-modifiers {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
  }
}
</style>
