<template>
  <Modal
    class="night-reference"
    v-if="modals.nightOrder && roles.size"
    @close="toggleModal('nightOrder')"
  >
    <font-awesome-icon
      @click="toggleModal('reference')"
      icon="address-card"
      class="toggle"
      title="Show Role Reference"
    />
    <div class="night-sheet">
      <div class="night-layout">
        <section
          v-for="night in nightColumns"
          :key="night.key"
          :class="['night-column', night.key]"
        >
          <h3 class="section-bar">{{ night.title }}</h3>
          <div v-for="group in night.groups" :key="group.label">
            <h4>{{ group.label }}</h4>
            <ul>
              <li
                v-for="(role, index) in group.roles"
                :key="role.id + '-' + index"
                class="night-entry"
              >
                <span
                  class="night-icon"
                  :style="{ backgroundImage: `url(${getImage(role, 0)})` }"
                ></span>
                <div class="entry-text">
                  <span>{{ role.name }}</span>
                  <div
                    class="entry-player"
                    v-for="(player, playerIndex) in role.players"
                    :key="playerIndex"
                    v-show="!grimoire.isPublic"
                    :class="{ dead: player.isDead }"
                  >
                    <button
                      v-if="!session.isSpectator"
                      type="button"
                      @click="setResponded(player, role.id)"
                    >
                      {{ player.name }}
                      <font-awesome-icon
                        :icon="
                          player.hasResponded && player.hasResponded[role.id]
                            ? 'check-square'
                            : 'square'
                        "
                      />
                    </button>
                    <span v-else>{{ player.name }}</span>
                  </div>
                </div>
                <span
                  class="reminder"
                  v-if="role[night.instructions]"
                  v-html="formatNightReminder(role[night.instructions])"
                ></span>
              </li>
            </ul>
          </div>
        </section>

        <section class="fates" v-if="fates.length">
          <h3 class="section-bar">Fates</h3>
          <div class="fate-content">
            <div class="fate-headings">
              <h4>Good</h4>
              <h4>Evil</h4>
            </div>
            <div class="fate-row" v-for="fate in fates" :key="fate.id">
              <div class="fate-ability good">
                {{ fate.ability.split(" / ")[0] }}
              </div>
              <div class="fate-symbol">
                <span class="split-icon">
                  <span
                    class="split-left"
                    :style="{
                      backgroundImage: `url(${getImage(
                        { ...fate, type: 'beasts' },
                        0,
                      )})`,
                    }"
                  ></span>
                  <span
                    class="split-right"
                    :style="{
                      backgroundImage: `url(${getImage(
                        { ...fate, type: 'townsfolk' },
                        0,
                      )})`,
                    }"
                  ></span>
                </span>
                <strong>{{ fate.name }}</strong>
              </div>
              <div class="fate-ability evil">
                {{ fate.ability.split(" / ").slice(1).join(" / ") }}
              </div>
            </div>
          </div>
        </section>
      </div>
      <section class="modifiers" v-if="modifiers.length">
        <h3 class="section-bar">Modifiers</h3>
        <div class="modifier-list">
          <p v-for="modifier in modifiers" :key="modifier.id">
            <strong>{{ modifier.name }}:</strong> {{ modifier.ability }}
          </p>
        </div>
      </section>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import nightReference from "../../night_order_reference.json";
import { mapGetters, mapMutations, mapState } from "vuex";

export default {
  components: { Modal },
  computed: {
    nightColumns() {
      const reference = nightReference[this.town.id];
      return [
        {
          key: "first",
          title: "First Night",
          instructions: "firstNightInstructions",
        },
        {
          key: "other",
          title: "Other Nights",
          instructions: "otherNightInstructions",
        },
      ].map((column) => {
        const groups = reference ? reference[column.key] : [];
        return { ...column, groups: this.withPlayersAndExtras(groups, column) };
      });
    },
    fates() {
      return (nightReference[this.town.id] || {}).fates || [];
    },
    modifiers() {
      const result = new Map();
      (this.town.roles || []).forEach((id) => {
        const role = this.otherNpcs.get(id);
        if (role && role.type === "modifier") result.set(role.id, role);
      });
      this.npcs.forEach((role) => {
        if (role.type === "modifier") result.set(role.id, role);
      });
      return [...result.values()];
    },
    ...mapGetters(["getImage"]),
    ...mapState([
      "roles",
      "otherTravellers",
      "otherNpcs",
      "modals",
      "town",
      "grimoire",
      "session",
      "npcs",
    ]),
    ...mapState("players", ["players"]),
  },
  methods: {
    withPlayersAndExtras(groups, column) {
      const seen = new Set();
      const decorate = (role) => ({
        ...role,
        players: this.players.filter(
          (player) => player.role && player.role.id === role.id,
        ),
      });
      const result = groups.map((group) => ({
        label: group.label,
        roles: group.roles.map((role) => {
          seen.add(role.id);
          const current =
            this.roles.get(role.id) ||
            this.npcs.find((npc) => npc.id === role.id);
          return decorate({ ...role, ...current });
        }),
      }));
      const visitors = [...this.otherTravellers.values()].filter((role) =>
        this.players.some(
          (player) => player.role && player.role.id === role.id,
        ),
      );
      const customRoles = nightReference[this.town.id]
        ? [...this.roles.values()].filter((role) => role.isCustom)
        : [...this.roles.values()];
      const extra = [...customRoles, ...visitors, ...this.npcs]
        .filter((role) => !seen.has(role.id) && role[column.instructions])
        .sort(
          (a, b) =>
            (a[column.key === "first" ? "firstNight" : "otherNight"] || 0) -
            (b[column.key === "first" ? "firstNight" : "otherNight"] || 0),
        )
        .map(decorate);
      if (extra.length)
        result.push({ label: "Additional roles", roles: extra });
      return result;
    },
    formatNightReminder(text) {
      return text
        .replace(/\*(.*?)\*/g, "<b>$1</b>")
        .replace(/:reminder:/g, '<i class="reminder-token"></i>');
    },
    setResponded(player, roleId) {
      const hasResponded = { ...player.hasResponded };
      hasResponded[roleId] = !hasResponded[roleId];
      this.$store.commit("players/update", {
        player,
        property: "hasResponded",
        value: hasResponded,
      });
    },
    ...mapMutations(["toggleModal"]),
  },
};
</script>

<style lang="scss" scoped>
.night-reference ::v-deep .modal {
  width: 95vw;
  max-width: 1400px;
  max-height: 95%;
  overflow: auto;
  padding: 40px 20px 20px;
}
.night-reference ::v-deep .modal.maximized {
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
.night-sheet {
  color: #241b16;
  background: url("../../assets/generated-redemption/parchment.jpg") center top /
    cover;
  font-family: "Times New Roman", serif;
  padding: 12px 8px;
}
.night-layout {
  display: grid;
  grid-template-columns: minmax(150px, 1fr) minmax(340px, 2.4fr) minmax(
      150px,
      1fr
    );
  gap: 0;
  align-items: start;
}
.night-column {
  min-width: 0;
  z-index: 1;
}
.night-column.other {
  grid-column: 3;
  grid-row: 1;
  text-align: right;
}
.fates {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
}
.section-bar {
  color: #f7edda;
  background: linear-gradient(to right, #3b3b3b 55%, transparent);
  font:
    bold 1.1em/1.3 "DIN Condensed",
    "Arial Narrow",
    sans-serif;
  text-align: left;
  padding: 3px 8px;
  margin: 0 0 6px;
}
.other .section-bar {
  background: linear-gradient(to left, #3b3b3b 55%, transparent);
  text-align: right;
}
.fates > .section-bar {
  text-align: center;
  background: linear-gradient(
    to right,
    transparent,
    #3b3b3b 30%,
    #3b3b3b 70%,
    transparent
  );
}
.night-column h4 {
  font:
    bold 0.9em "Times New Roman",
    serif;
  text-align: inherit;
  margin: 8px 4px 2px;
}
.night-sheet ul {
  display: block;
  padding: 0;
}
.night-entry {
  display: flex;
  align-items: center;
  min-height: 34px;
  font-size: 0.9em;
  text-align: left;
}
.other .night-entry {
  flex-direction: row-reverse;
  text-align: right;
}
.night-icon {
  flex: 0 0 38px;
  height: 38px;
  background: center / 165% no-repeat;
}
.entry-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.entry-player {
  font-size: 0.8em;
}
.entry-player.dead {
  text-decoration: line-through;
}
.entry-player button {
  font: inherit;
  border: 0;
  padding: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.reminder {
  position: fixed;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  width: min(500px, 90vw);
  padding: 8px;
  background: rgba(0, 0, 0, 0.85);
  color: white;
  border-radius: 8px;
  z-index: 25;
  opacity: 0;
  pointer-events: none;
}
.night-entry:hover .reminder,
.night-entry:focus-within .reminder {
  opacity: 1;
}
.reminder :deep(.reminder-token) {
  display: inline-block;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: url("../../assets/placeholders/reminder.svg") center / contain
    no-repeat;
  vertical-align: middle;
}
.fate-content {
  padding: 35px 5px 35px;
  isolation: isolate;
}
.fate-content::before {
  content: "";
  position: absolute;
  z-index: -1;
  inset: 0 -12% 0;
  background:
    linear-gradient(to right, transparent, #fef7b2 35%, #fef7b2) left / 50% 100%
      no-repeat,
    linear-gradient(to right, #000, #000 65%, transparent) right / 50% 100%
      no-repeat;
  mask-image: linear-gradient(
    to bottom,
    transparent,
    #000 35px,
    #000 calc(100% - 35px),
    transparent
  );
}
.fate-headings {
  display: grid;
  grid-template-columns: 1fr 1fr;
}
.fate-headings h4 {
  text-align: center;
  font:
    bold 1.2em "Times New Roman",
    serif;
  margin: 0 0 10px;
}
.fate-headings h4:last-child {
  color: #fef7b2;
}
.fate-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px minmax(0, 1fr);
  align-items: center;
  text-align: center;
  min-height: 95px;
  gap: 4px;
}
.fate-ability {
  font-size: 0.85em;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.fate-ability.good {
  color: #000;
}
.fate-ability.evil {
  color: #fef7b2;
}
.fate-symbol {
  min-width: 0;
  font-size: 0.8em;
}
.fate-symbol strong {
  display: block;
  background: linear-gradient(to right, #000 50%, #fef7b2 50%);
  background-clip: text;
  color: transparent;
  overflow-wrap: anywhere;
}
.split-icon {
  display: block;
  position: relative;
  width: 55px;
  height: 55px;
  margin: auto;
}
.split-icon span {
  position: absolute;
  inset: 0;
  background: center / 155% no-repeat;
}
.split-left {
  clip-path: inset(0 50% 0 0);
}
.split-right {
  clip-path: inset(0 0 0 50%);
}
.modifiers {
  margin-top: 18px;
}
.modifier-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 20px;
}
.modifier-list p {
  white-space: pre-line;
  margin: 4px 0;
  font-size: 0.9em;
}
@media (max-width: 800px) {
  .night-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .night-column.other,
  .fates {
    grid-column: 1;
    grid-row: auto;
  }
  .night-column.other {
    order: 2;
  }
  .fates {
    order: 1;
  }
  .fate-content::before {
    inset: 0;
  }
  .modifier-list {
    grid-template-columns: 1fr;
  }
}
</style>
