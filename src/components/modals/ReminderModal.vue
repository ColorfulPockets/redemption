<template>
  <Modal v-if="isDisplayed" @close="toggleModal('reminder')">
    <h3>Choose a reminder token:</h3>
    <ul class="reminders" v-if="roleReminders.length">
      <li
        v-for="reminder in roleReminders"
        class="reminder"
        :class="[reminder.role, { match: queryMatches(reminder.name) }]"
        :key="reminder.role + ' ' + reminder.name"
        @click="addReminder(reminder)"
      >
        <ReminderArtwork :reminder="reminder" />
      </li>
    </ul>
    <ul class="reminders generic-reminders">
      <li
        v-for="reminder in generalReminders"
        class="reminder"
        :class="[reminder.role, { match: queryMatches(reminder.name) }]"
        :key="reminder.role + ' ' + reminder.name"
        @click="addReminder(reminder)"
      >
        <ReminderArtwork :reminder="reminder" />
      </li>
    </ul>
    <input
      ref="searchInput"
      class="reminder-search"
      placeholder="Search"
      v-model="query"
      @keyup="keyup"
    />
  </Modal>
</template>

<script>
import Modal from "./Modal";
import ReminderArtwork from "../ReminderArtwork";
import genericReminders from "../../assets/generated-redemption/generic-reminders.json";
import { mapGetters, mapMutations, mapState } from "vuex";

/**
 * Helper function that maps a reminder name with a role-based object that provides necessary visual data.
 * @param role The role for which the reminder should be generated
 * @return {function(*): {image: string|string[]|string|*, role: *, name: *, imageAlt: string|*}}
 */
const mapReminder =
  ({ id, team, type, town, image, imageAlt }) =>
  (name) => ({
    role: id,
    team,
    type,
    town,
    image,
    imageAlt,
    name,
  });

export default {
  components: { Modal, ReminderArtwork },
  props: ["playerIndex"],
  computed: {
    availableReminders() {
      let reminders = [];
      const { npcs, bluffs, otherTravellers } = this.$store.state;
      const { players } = this.$store.state.players;
      this.$store.state.roles.forEach((role) => {
        // add reminders from player roles and bluff/other roles
        if (
          players.some((p) => p.role.id === role.id) ||
          bluffs.some((bluff) => bluff.id === role.id)
        ) {
          role.reminders.map(mapReminder(role)).forEach((reminder1) => {
            if (
              !reminders.some(
                (reminder2) =>
                  reminder2.name === reminder1.name &&
                  reminder2.role === reminder1.role,
              )
            ) {
              reminders.push(reminder1);
            }
          });
        }
        // add global reminders
        if (role.remindersGlobal && role.remindersGlobal.length) {
          role.remindersGlobal.map(mapReminder(role)).forEach((reminder1) => {
            if (
              !reminders.some(
                (reminder2) =>
                  reminder2.name === reminder1.name &&
                  reminder2.role === reminder1.role,
              )
            ) {
              reminders.push(reminder1);
            }
          });
        }
      });
      // add npc reminders
      npcs.forEach((role) => {
        role.reminders.map(mapReminder(role)).forEach((reminder1) => {
          if (
            !reminders.some(
              (reminder2) =>
                reminder2.name === reminder1.name &&
                reminder2.role === reminder1.role,
            )
          ) {
            reminders.push(reminder1);
          }
        });
      });

      // add out of script traveller reminders
      otherTravellers.forEach((role) => {
        if (players.some((p) => p.role.id === role.id)) {
          role.reminders.map(mapReminder(role)).forEach((reminder1) => {
            if (
              !reminders.some(
                (reminder2) =>
                  reminder2.name === reminder1.name &&
                  reminder2.role === reminder1.role,
              )
            ) {
              reminders.push(reminder1);
            }
          });
        }
      });

      genericReminders.forEach((name) =>
        reminders.push({
          role: name.toLowerCase().replace(/[^a-z0-9]/g, ""),
          type: "generic",
          name,
        }),
      );
      reminders.push({ imageAlt: "good", name: "Good" });
      reminders.push({ imageAlt: "evil", name: "Evil" });
      reminders.push({ imageAlt: "custom", name: "Custom Note" });
      return reminders;
    },
    roleReminders() {
      return this.availableReminders.filter(
        (reminder) => reminder.type !== "generic" && reminder.role,
      );
    },
    generalReminders() {
      return this.availableReminders.filter(
        (reminder) => reminder.type === "generic" || !reminder.role,
      );
    },
    isDisplayed() {
      return (
        this.modals.reminder &&
        this.availableReminders.length &&
        this.players[this.playerIndex]
      );
    },
    ...mapGetters(["getImage"]),
    ...mapState(["modals", "grimoire"]),
    ...mapState("players", ["players"]),
  },
  data() {
    return {
      query: "",
    };
  },
  methods: {
    addReminder(reminder) {
      const player = this.$store.state.players.players[this.playerIndex];
      let value;
      if (reminder.imageAlt === "custom") {
        const name = prompt("Add a custom reminder note");
        if (!name) return;
        value = [...player.reminders, { imageAlt: "custom", name }];
      } else {
        value = [...player.reminders, reminder];
      }
      this.$store.commit("players/update", {
        player,
        property: "reminders",
        value,
      });
      this.$store.commit("toggleModal", "reminder");
    },
    keyup(event) {
      // Allow Escape for modal dialog dismissal.
      if (event.key === "Esc" || event.key === "Escape") return;
      event.stopPropagation();
      // If there's a unique match and the user presses Enter, select that reminder.
      if (event.key === "Enter") {
        const matchingReminders = this.availableReminders.filter((r) =>
          this.queryMatches(r.name),
        );
        if (matchingReminders.length === 1) {
          this.addReminder(matchingReminders[0]);
        }
      }
    },
    queryMatches(name) {
      // A search query matches if, after removing all non-word roles,
      // it is a case-insensitive prefix of the role name.
      const simplify = (str) => str.replaceAll(/\W+/g, "").toLowerCase();
      return simplify(name || "").startsWith(simplify(this.query));
    },
    ...mapMutations(["toggleModal"]),
  },
  watch: {
    isDisplayed(shown) {
      this.query = "";
      if (shown) this.$nextTick(() => this.$refs.searchInput.focus());
    },
  },
};
</script>

<style scoped lang="scss">
.generic-reminders {
  border-top: 1px solid #88857b;
  margin-top: 10px;
  padding-top: 10px;
}

ul.reminders .reminder {
  position: relative;
  width: 14vh;
  height: 14vh;
  max-width: 100px;
  max-height: 100px;
  display: flex;
  justify-content: center;
  align-items: center;
  margin: 1%;

  border-radius: 50%;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  cursor: pointer;
  line-height: 100%;
  transition: transform 500ms ease;

  &:hover {
    transform: scale(1.2);
  }

  &:not(.match) {
    opacity: 0.4;
  }
}

input.reminder-search {
  display: block;
  width: 100%;
  background: transparent;
  border: solid #333;
  border-width: 0 0 1px 0;
  outline: none;
  color: #111;
  font-size: 1em;
  touch-action: none;

  &:not(:focus) {
    border-bottom-color: #777;
  }
}
</style>
