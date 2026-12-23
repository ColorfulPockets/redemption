<template>
  <Modal
    class="roles"
    v-if="modals.roles && nonTravellers >= 5"
    @close="toggleModal('roles')"
  >
    <h3>Select the roles for {{ nonTravellers }} players:</h3>
    <button
      v-if="fateSelectionSize"
      class="fate-setup"
      @click="toggleModal('fateSelection')"
    >
      {{ availableFates.length }} / {{ fateSelectionSize }} available Fates —
      choose Fates
    </button>
    <ul class="tokens" v-for="(typeRoles, type) in roleSelection" :key="type">
      <li
        class="count"
        :class="[roleCategoryClass(type)]"
        :title="roleCategoryLabel(type)"
      >
        {{ typeRoles.reduce((a, { selected }) => a + selected, 0) }} /
        {{ categoryLimit(type) }}
      </li>
      <li
        v-for="role in typeRoles"
        :class="[
          {
            selected: role.selected,
            disabled: isDisabled(role),
          },
          role.type,
        ]"
        :key="role.id"
        @click="toggleRoleSelection(role)"
      >
        <Token :role="role" />
        <font-awesome-icon
          icon="exclamation-triangle"
          v-if="(role.timing || []).includes('Setup') || isDisabled(role)"
        />
        <div class="buttons" v-if="allowMultiple">
          <font-awesome-icon
            icon="minus-circle"
            @click.stop="role.selected--"
          />
          <span>{{ role.selected > 1 ? "x" + role.selected : "" }}</span>
          <font-awesome-icon icon="plus-circle" @click.stop="role.selected++" />
        </div>
      </li>
    </ul>
    <label class="multiple" :class="{ checked: allowMultiple }">
      <font-awesome-icon :icon="allowMultiple ? 'check-square' : 'square'" />
      <input type="checkbox" name="allow-multiple" v-model="allowMultiple" />
      Allow duplicate roles
    </label>
    <div class="bottom">
      <div class="button-group">
        <div
          class="button"
          v-if="logbook.isMockAssignmentsAllowed"
          @click="assignRoles"
          :class="{
            disabled:
              selectedRoles !== nonTravellers ||
              !selectedRoles ||
              isIllegalTokenSelected,
          }"
        >
          <font-awesome-icon icon="search" />
          Mock assignment
        </div>
        <div
          class="button"
          @click="assignAndSendRoles"
          :class="{
            disabled:
              selectedRoles !== nonTravellers ||
              !selectedRoles ||
              isIllegalTokenSelected,
          }"
        >
          <font-awesome-icon icon="people-arrows" />
          Pass out {{ selectedRoles }} roles randomly
        </div>
        <div class="button" @click="selectRandomRoles">
          <font-awesome-icon icon="random" />
          Shuffle roles
        </div>
      </div>
      <div class="illegal warning" v-if="isIllegalTokenSelected">
        <font-awesome-icon icon="exclamation-triangle" />
        <span>
          Warning: some selected roles cannot be sent to players. Remove them
          before distributing roles.
        </span>
      </div>
      <div class="setup warning" v-if="hasSelectedSetupRoles">
        <font-awesome-icon icon="exclamation-triangle" />
        <span>
          Warning: some selected roles modify setup, which the randomizer does
          not account for.
        </span>
      </div>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import gameJSON from "./../../counts.json";
import Token from "./../Token";
import { mapGetters, mapMutations, mapState } from "vuex";

const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];
const ASSIGNMENT_TYPES = {
  townsfolk: "townsfolk",
  strangers: "strangers",
  corrupted: "corrupted",
  beasts: "beasts",
};

export default {
  components: {
    Token,
    Modal,
  },
  data: function () {
    return {
      roleSelection: {},
      selectionCounts: {},
      drunkSlots: 0,
      game: gameJSON,
      allowMultiple: false,
    };
  },
  computed: {
    selectedRoles: function () {
      return Object.values(this.roleSelection)
        .map((roles) => roles.reduce((a, { selected }) => a + selected, 0))
        .reduce((a, b) => a + b, 0);
    },
    hasSelectedSetupRoles() {
      return Object.values(this.roleSelection).some((roles) =>
        roles.some(
          (role) => role.selected && (role.timing || []).includes("Setup"),
        ),
      );
    },
    isIllegalTokenSelected: function () {
      return Object.values(this.roleSelection).some((roles) =>
        roles.some((role) => role.selected && this.isDisabled(role)),
      );
    },
    ...mapState(["logbook", "roles", "npcs", "modals"]),
    ...mapState("players", ["players"]),
    ...mapGetters({ nonTravellers: "players/nonTravellers" }),
    ...mapGetters({ fateSelectionSize: "fates/selectionSize" }),
    ...mapState("fates", { availableFates: "available" }),
  },
  methods: {
    selectRandomRoles() {
      this.roleSelection = {};
      const playerCount = Math.max(5, this.nonTravellers);
      const composition = { ...this.game[playerCount - 5] };
      this.drunkSlots =
        (composition.drunks || 0) + (composition.strangersOrDrunks || 0);
      delete composition.drunks;
      delete composition.strangersOrDrunks;
      delete composition.fatesUsed;
      this.selectionCounts = composition;

      Object.entries(ASSIGNMENT_TYPES).forEach(([assignmentType, roleType]) => {
        const candidates = [...this.roles.values()]
          .filter((role) => role.type === roleType)
          .map((role) => ({
            ...role,
            assignmentType,
            selected: 0,
          }));
        this.$set(this.roleSelection, assignmentType, candidates);
      });

      const randomCounts = { ...composition };
      for (let slot = 0; slot < this.drunkSlots; slot++) {
        const preferStranger = Math.random() < 0.25;
        const preferred = preferStranger ? "strangers" : "townsfolk";
        const alternative = preferStranger ? "townsfolk" : "strangers";
        const canFill = (type) =>
          this.roleSelection[type].length > randomCounts[type];
        randomCounts[
          canFill(preferred) || !canFill(alternative) ? preferred : alternative
        ]++;
      }

      Object.keys(randomCounts).forEach((type) => {
        for (let x = 0; x < randomCounts[type]; x++) {
          if (this.roleSelection[type]) {
            const available = this.roleSelection[type].filter(
              (role) =>
                !role.selected &&
                (this.allowMultiple || !this.isRoleSelected(role.id)),
            );
            if (available.length) {
              const role = randomElement(available);
              role.selected = 1;
            }
          }
        }
      });
    },
    categoryLimit(type) {
      const base = this.selectionCounts[type] || 0;
      if (type !== "townsfolk" && type !== "strangers") return base;
      const other = type === "townsfolk" ? "strangers" : "townsfolk";
      const selected = (this.roleSelection[other] || []).reduce(
        (sum, role) => sum + role.selected,
        0,
      );
      const usedSlots = Math.max(
        0,
        selected - (this.selectionCounts[other] || 0),
      );
      return base + Math.max(0, this.drunkSlots - usedSlots);
    },
    isRoleSelected(roleId) {
      return Object.values(this.roleSelection).some((roles) =>
        roles.some((role) => role.id === roleId && role.selected),
      );
    },
    toggleRoleSelection(role) {
      if (role.selected) {
        role.selected = 0;
      } else if (this.allowMultiple || !this.isRoleSelected(role.id)) {
        role.selected = 1;
      }
    },
    roleCategoryClass(type) {
      return type === "drunks" ? "townsfolk" : ASSIGNMENT_TYPES[type];
    },
    roleCategoryLabel(type) {
      return {
        townsfolk: "Townsfolk",
        drunks: "Drunks",
        strangers: "Strangers",
        corrupted: "Corrupted",
        beasts: "Beasts",
      }[type];
    },
    assignRoles() {
      if (this.availableFates.length !== this.fateSelectionSize) {
        this.$store.commit("toggleModal", "fateSelection");
        return;
      }
      if (
        this.selectedRoles !== this.nonTravellers ||
        !this.selectedRoles ||
        this.isIllegalTokenSelected
      ) {
        return;
      }
      // generate list of selected roles and randomize it
      const assignments = Object.values(this.roleSelection)
        .map((roles) =>
          roles.reduce((selected, role) => {
            return [...selected, ...Array(role.selected).fill(role)];
          }, []),
        )
        // flatten into a single array
        .reduce((a, b) => [...a, ...b], [])
        .map((a) => [Math.random(), a])
        .sort((a, b) => a[0] - b[0])
        .map((a) => a[1]);
      this.players.forEach((player) => {
        if (player.role.type !== "traveller" && assignments.length) {
          const assignment = assignments.pop();
          const value = { ...assignment };
          delete value.assignmentType;
          delete value.selected;
          this.$store.commit("players/update", {
            player,
            property: "role",
            value,
          });
        }
      });
      this.$store.commit("toggleModal", "roles");
    },
    assignAndSendRoles() {
      if (this.availableFates.length !== this.fateSelectionSize) {
        this.$store.commit("toggleModal", "fateSelection");
        return;
      }
      if (
        this.selectedRoles !== this.nonTravellers ||
        !this.selectedRoles ||
        this.isIllegalTokenSelected
      ) {
        return;
      }
      const popup = this.players.some((player) => !player.connected)
        ? "WARNING: Some players have not yet taken their seats. Are you sure you want to assign and distribute roles?"
        : "Do you want to assign and distribute roles to all players?";
      if (!confirm(popup)) return;
      this.assignRoles();
      this.$store.commit("session/distributeRoles", true);
      setTimeout(
        (() => {
          this.$store.commit("session/distributeRoles", false);
        }).bind(this),
        2000,
      );
    },
    isDisabled(role) {
      return (
        role.special &&
        role.special.some(
          (special) =>
            special.type === "selection" && special.name === "bag-disabled",
        )
      );
    },
    ...mapMutations(["toggleModal"]),
  },
  mounted: function () {
    if (!Object.keys(this.roleSelection).length) {
      this.selectRandomRoles();
    }
  },
  watch: {
    roles() {
      this.selectRandomRoles();
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

ul.tokens {
  padding-left: 5%;
  li {
    border-radius: 50%;
    width: 5vw;
    margin: 5px;
    filter: brightness(0.5);
    transition: all 250ms;

    @media (orientation: portrait) {
      width: 7vh;
    }

    &.disabled {
      box-shadow:
        0 0 10px gray,
        0 0 10px gray;
      .token {
        filter: grayscale(1);
      }
      .fa-exclamation-triangle {
        color: gold;
      }
    }
    &.selected {
      filter: none;
      .buttons {
        display: flex;
      }
      .fa-exclamation-triangle {
        display: block;
      }
    }
    &.townsfolk:not(.disabled) {
      box-shadow:
        0 0 16px 3px $token-good-glow,
        0 0 12px $token-good-glow;
    }
    &.strangers:not(.disabled) {
      box-shadow:
        0 0 16px 3px $token-stranger-glow,
        0 0 12px $token-stranger-glow;
    }
    &.corrupted:not(.disabled) {
      box-shadow:
        0 0 10px $token-corrupted-glow,
        0 0 10px $token-corrupted-glow;
    }
    &.beasts:not(.disabled) {
      box-shadow:
        0 0 10px $token-beast-glow,
        0 0 10px $token-beast-glow;
    }
    &.traveller:not(.disabled) {
      box-shadow:
        0 0 10px $traveller,
        0 0 10px $traveller;
    }
    &:hover {
      transform: scale(1.2);
      z-index: 10;
    }
    .fa-exclamation-triangle {
      position: absolute;
      color: red;
      filter: drop-shadow(0 0 3px black) drop-shadow(0 0 3px black);
      top: 5px;
      right: -5px;
      font-size: 150%;
      display: none;
    }
    .buttons {
      display: none;
      position: absolute;
      top: 95%;
      text-align: center;
      width: 100%;
      z-index: 30;
      font-weight: bold;
      filter: drop-shadow(0 0 5px rgba(0, 0, 0, 1));
      span {
        flex-grow: 1;
      }
      svg {
        opacity: 0.25;
        cursor: pointer;
        &:hover {
          opacity: 1;
          color: red;
        }
      }
    }
  }
  .count {
    opacity: 1;
    position: absolute;
    left: 0;
    font-weight: bold;
    font-size: 75%;
    width: 5%;
    display: flex;
    align-items: center;
    justify-content: center;

    @media (orientation: portrait) {
      width: 8%;
    }

    &:after {
      content: " ";
      display: block;
      padding-top: 100%;
    }
    &.townsfolk {
      color: $townsfolk;
    }
    &.strangers {
      color: $strangers;
    }
    &.corrupted {
      color: $corrupted;
    }
    &.beasts {
      color: $beasts;
    }
  }
}

.roles .modal {
  .multiple {
    display: block;
    text-align: center;
    cursor: pointer;
    &.checked,
    &:hover {
      color: red;
    }
    &.checked {
      margin-top: 10px;
    }
    svg {
      margin-right: 5px;
    }
    input {
      display: none;
    }
  }

  .bottom {
    display: flex;
    justify-content: center;
    align-items: center;
    .warning {
      position: absolute;
      bottom: 20px;
      z-index: 10;
      &.setup {
        color: red;
        right: 20px;
      }
      &.illegal {
        color: gold;
        right: 80px;
      }
      svg {
        font-size: 150%;
        vertical-align: middle;
      }
      span {
        display: none;
        text-align: center;
        position: absolute;
        right: -20px;
        bottom: 30px;
        width: 420px;
        background: rgba(0, 0, 0, 0.75);
        color: white;
        padding: 5px;
        border-radius: 10px;
        border: 2px solid black;
      }
      &:hover span {
        display: block;
      }
    }
  }
}
</style>
