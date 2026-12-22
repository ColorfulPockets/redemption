<template>
  <Modal class="role" v-if="isDisplayed" @close="toggleModal('role')">
    <ul class="heading">
      <li>
        <div class="button-group alignment">
          <span
            v-if="playerIndex >= 0 && players.length"
            class="button alignment"
            :class="{
              townsfolk: alignment === 'Good',
              beasts: alignment === 'Evil',
            }"
            @click="toggleAlignment"
            >{{ alignment }}</span
          >
        </div>
      </li>
      <li>
        <h3>
          Choose a new role for
          {{
            playerIndex >= 0 && players.length
              ? players[playerIndex].name
              : "bluffing"
          }}:
        </h3>
      </li>
    </ul>
    <div class="role-groups" ref="roleGroups">
      <template v-for="group in roleRows">
        <ul
          class="tokens"
          v-for="(row, index) in group.rows"
          :key="group.type + '-' + index"
        >
          <li
            v-for="role in row"
            :class="[role.type, { match: queryMatches(role.name) }]"
            :key="role.id"
            @click="setRole(role, getAlignmentIndex(role))"
          >
            <Token :role="role" :alignment-index="getAlignmentIndex(role)" />
          </li>
        </ul>
      </template>
    </div>
    <div
      class="button-group"
      v-if="playerIndex >= 0 && otherTravellers.size && !session.isSpectator"
    >
      <span
        class="button"
        :class="{ townsfolk: tab === 'townRoles' }"
        @click="tab = 'townRoles'"
      >
        Town Roles
      </span>
      <span
        class="button"
        :class="{ townsfolk: tab === 'otherTravellers' }"
        @click="tab = 'otherTravellers'"
      >
        Other Visitors
      </span>
    </div>
    <input
      ref="searchInput"
      class="role-search"
      placeholder="Search"
      v-model="query"
      @keyup="keyup"
    />
  </Modal>
</template>

<script>
import { mapMutations, mapState } from "vuex";
import Modal from "./Modal";
import Token from "../Token";

export default {
  components: { Token, Modal },
  props: ["playerIndex"],
  computed: {
    availableRoles() {
      const availableRoles = [];
      const players = this.$store.state.players.players;
      this.$store.state.roles.forEach((role) => {
        // don't show bluff roles that are already assigned to players
        if (
          this.playerIndex >= 0 ||
          (this.playerIndex < 0 &&
            !players.some((player) => player.role.id === role.id))
        ) {
          availableRoles.push(role);
        }
      });
      availableRoles.push({});
      return availableRoles;
    },
    isDisplayed() {
      return this.modals.role && this.availableRoles.length;
    },
    displayedRoles() {
      if (this.tab === "townRoles" || !this.otherTravellers.size)
        return this.availableRoles;
      else return [...this.otherTravellers.values()];
    },
    roleGroups() {
      const groups = new Map();
      this.displayedRoles.forEach((role) => {
        const type = role.type || "";
        if (!groups.has(type)) groups.set(type, []);
        groups.get(type).push(role);
      });
      return [...groups].map(([type, roles]) => ({ type, roles }));
    },
    roleRows() {
      return this.roleGroups.map(({ type, roles }) => {
        const rowCount = this.rolesPerRow
          ? Math.ceil(roles.length / this.rolesPerRow)
          : 1;
        const baseSize = Math.floor(roles.length / rowCount);
        const extra = roles.length % rowCount;
        const rows = [];
        let start = 0;
        for (let index = 0; index < rowCount; index++) {
          const size = baseSize + (index < extra ? 1 : 0);
          rows.push(roles.slice(start, start + size));
          start += size;
        }
        return { type, rows };
      });
    },
    ...mapState(["modals", "roles", "session"]),
    ...mapState("players", ["players"]),
    ...mapState(["otherTravellers"]),
  },
  data() {
    return {
      tab: "townRoles",
      alignment: "Regular",
      query: "",
      rolesPerRow: 0,
    };
  },
  methods: {
    updateRolesPerRow() {
      const container = this.$refs.roleGroups;
      const token = container && container.querySelector(".tokens li");
      if (!token || !container.clientWidth) return;
      const style = window.getComputedStyle(token);
      const tokenWidth =
        parseFloat(style.width) +
        parseFloat(style.marginLeft) +
        parseFloat(style.marginRight);
      if (tokenWidth > 0) {
        this.rolesPerRow = Math.max(
          1,
          Math.floor((container.clientWidth + 0.01) / tokenWidth),
        );
      }
    },
    setRole(role, alignmentIndex) {
      if (this.playerIndex < 0) {
        // assign to bluff slot (index < 0)
        this.$store.commit("setBluff", {
          index: this.playerIndex * -1 - 1,
          role,
        });
      } else {
        if (this.session.isSpectator && role.type === "traveller") return;
        // assign to player
        const player = this.$store.state.players.players[this.playerIndex];
        this.$store.commit("players/update", {
          player,
          property: "role",
          value: role,
        });
        this.$store.commit("players/update", {
          player,
          property: "alignmentIndex",
          value: alignmentIndex,
        });
      }
      this.$store.commit("toggleModal", "role");
    },
    toggleAlignment() {
      if (this.alignment === "Regular") this.alignment = "Good";
      else if (this.alignment === "Good") this.alignment = "Evil";
      else this.alignment = "Regular";
    },
    getAlignmentIndex(role) {
      if (this.alignment === "Evil") {
        if (role.type === "traveller") return 2;
        else if (role.type !== "corrupted" && role.type !== "beasts") return 1;
      }
      if (
        this.alignment === "Good" &&
        (role.type === "traveller" ||
          role.type === "corrupted" ||
          role.type === "beasts")
      )
        return 1;
      return 0;
    },
    queryMatches(name) {
      // A search query matches if, after removing all non-word roles,
      // it is a case-insensitive prefix of the role name.
      const simplify = (str) => str.replaceAll(/\W+/g, "").toLowerCase();
      return simplify(name || "").startsWith(simplify(this.query));
    },
    keyup(event) {
      // Allow Escape for modal dialog dismissal.
      if (event.key === "Esc" || event.key === "Escape") return;
      if (event.key === "Control") this.toggleAlignment();

      event.stopPropagation();

      // If there's a unique match and the user presses Enter, select that role.
      if (event.key === "Enter") {
        const matchingRoles = this.displayedRoles.filter((r) =>
          this.queryMatches(r.name),
        );
        if (matchingRoles.length === 1) {
          const role = matchingRoles[0];
          this.setRole(role, this.getAlignmentIndex(role));
        }
      }
    },
    ...mapMutations(["toggleModal"]),
  },
  watch: {
    isDisplayed(shown) {
      if (shown) {
        this.tab = "townRoles";
        this.alignment = "Regular";
        this.query = "";
        this.$nextTick(() => {
          if (!this.isDisplayed || !this.$refs.roleGroups) return;
          this.$refs.searchInput.focus();
          this.updateRolesPerRow();
          this.resizeObserver = new ResizeObserver(this.updateRolesPerRow);
          this.resizeObserver.observe(this.$refs.roleGroups);
          window.addEventListener("resize", this.updateRolesPerRow);
        });
      } else {
        if (this.resizeObserver) this.resizeObserver.disconnect();
        window.removeEventListener("resize", this.updateRolesPerRow);
      }
    },
    roleGroups() {
      if (this.isDisplayed) this.$nextTick(this.updateRolesPerRow);
    },
  },
  beforeDestroy() {
    if (this.resizeObserver) this.resizeObserver.disconnect();
    window.removeEventListener("resize", this.updateRolesPerRow);
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.modal {
  overflow-y: auto;
  overflow-x: hidden;
}

ul.heading {
  display: grid;
  justify-items: center;
  grid-template-columns: 1fr auto 1fr;
  grid-column-gap: 5px;
  li:nth-child(1) {
    margin-right: auto;
  }
}

.role-groups {
  width: 100%;
}

ul.tokens li {
  border-radius: 50%;
  width: 6vw;
  margin: 1%;
  transition: transform 500ms ease;

  @media (orientation: portrait) {
    width: 8vh;
  }

  &.townsfolk {
    box-shadow:
      0 0 16px 3px $token-good-glow,
      0 0 12px $token-good-glow;
  }
  &.strangers {
    box-shadow:
      0 0 16px 3px $token-stranger-glow,
      0 0 12px $token-stranger-glow;
  }
  &.corrupted {
    box-shadow:
      0 0 10px $token-corrupted-glow,
      0 0 10px $token-corrupted-glow;
  }
  &.beasts {
    box-shadow:
      0 0 10px $token-beast-glow,
      0 0 10px $token-beast-glow;
  }
  &.traveller {
    box-shadow:
      0 0 10px $traveller,
      0 0 10px $traveller;
  }
  &:hover {
    transform: scale(1.2);
    z-index: 10;
  }
  &:not(.match) {
    opacity: 0.4;
  }
}

#townsquare.spectator ul.tokens li.traveller {
  display: none;
}

input.role-search {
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
