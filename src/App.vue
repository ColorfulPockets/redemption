<template>
  <div
    id="app"
    @keyup="keyup"
    @keyup.space="space"
    tabindex="-1"
    :class="{
      night: logbook.isNight,
      static: logbook.isStatic,
    }"
    :style="{
      backgroundImage: logbook.background
        ? `url('${logbook.background}')`
        : town.background && logbook.isImageOptIn
          ? `url('${town.background}')`
          : '',
    }"
  >
    <video
      id="background"
      v-if="logbook.background && logbook.background.match(/\.(mp4|webm)$/i)"
      :src="logbook.background"
      autoplay
      loop
    ></video>
    <div class="backdrop"></div>
    <transition name="blur">
      <Vote v-if="session.nomination" ref="vote"></Vote>
      <Intro v-else-if="!players.length && !spatial.available"></Intro>
      <TownInfo v-else-if="players.length && !spatial.available"></TownInfo>
    </transition>
    <TownSquare v-if="!spatial.available"></TownSquare>
    <SpatialRoom v-else />
    <div v-if="spatial.available" class="room-toolbar">
      <label>
        <input
          type="checkbox"
          :checked="spatial.editing"
          @change="$store.commit('spatial/setEditing', $event.target.checked)"
        />
        Logbook editing
      </label>
      <button v-if="session.sessionId" @click="raiseHand">
        Raise / lower hand
      </button>
    </div>
    <aside
      v-if="
        spatial.snapshot?.recall &&
        spatial.dismissedRecall !== spatial.snapshot.recall.id
      "
      class="circle-call"
      role="status"
      aria-live="polite"
    >
      The Keeper calls everyone back to the central circle.
      <button
        @click="
          $store.commit('spatial/dismissRecall', spatial.snapshot.recall.id)
        "
      >
        Dismiss
      </button>
    </aside>
    <Menu ref="menu"></Menu>
    <TownModal />
    <NpcModal />
    <RolesModal />
    <ReferenceModal />
    <NightOrderModal />
    <VoteHistoryModal />
    <GameStateModal />
    <FateSelectionModal />
    <FateModal />
    <Gradients />
    <span id="version">v{{ version }}</span>
  </div>
</template>

<script>
import { mapState } from "vuex";
import { version } from "../package.json";
import TownSquare from "./components/TownSquare";
import TownInfo from "./components/TownInfo";
import Menu from "./components/Menu";
import RolesModal from "./components/modals/RolesModal";
import TownModal from "./components/modals/TownModal";
import Intro from "./components/Intro";
import ReferenceModal from "./components/modals/ReferenceModal";
import Vote from "./components/Vote";
import Gradients from "./components/Gradients";
import NightOrderModal from "./components/modals/NightOrderModal";
import NpcModal from "@/components/modals/NpcModal";
import VoteHistoryModal from "@/components/modals/VoteHistoryModal";
import GameStateModal from "@/components/modals/GameStateModal";
import FateSelectionModal from "./components/modals/FateSelectionModal";
import FateModal from "./components/modals/FateModal";
import SpatialRoom from "./components/SpatialRoom";

export default {
  components: {
    SpatialRoom,
    FateSelectionModal,
    FateModal,
    GameStateModal,
    VoteHistoryModal,
    NpcModal,
    NightOrderModal,
    Vote,
    ReferenceModal,
    Intro,
    TownInfo,
    TownSquare,
    Menu,
    TownModal,
    RolesModal,
    Gradients,
  },
  computed: {
    ...mapState(["town", "logbook", "session", "spatial", "audio", "modals"]),
    ...mapState("players", ["players"]),
  },
  data() {
    return {
      version,
    };
  },
  mounted() {
    if (this.spatial.available) this.$store.commit("spatial/setOpen", true);
  },
  methods: {
    keyup({ key, ctrlKey, metaKey, target }) {
      if (ctrlKey || metaKey) return;
      if (target?.closest("input, textarea, select, [contenteditable='true']"))
        return;
      if (
        key.toLowerCase() !== "escape" &&
        (Object.values(this.modals).some(Boolean) ||
          (this.spatial.available &&
            !this.session.nomination &&
            [
              "a",
              "s",
              "d",
              "w",
              "arrowup",
              "arrowdown",
              "arrowleft",
              "arrowright",
            ].includes(key.toLowerCase())))
      )
        return;
      switch (key.toLocaleLowerCase()) {
        case "g":
          this.$store.commit("toggleLogbook");
          break;
        case "a":
          this.$refs.menu.addPlayer();
          break;
        case "h":
          this.$refs.menu.hostSession();
          break;
        case "j":
          this.$refs.menu.joinSession();
          break;
        case "r":
          this.$store.commit("toggleModal", "reference");
          break;
        case "n":
          this.$store.commit("toggleModal", "nightOrder");
          break;
        case "e":
          if (this.session.isSpectator) return;
          this.$store.commit("toggleModal", "town");
          break;
        case "c":
          if (this.session.isSpectator) return;
          this.$store.commit("toggleModal", "roles");
          break;
        case "v":
          if (this.session.voteHistory.length || !this.session.isSpectator) {
            this.$store.commit("toggleModal", "voteHistory");
          }
          break;
        case "s":
          if (this.session.isSpectator) return;
          this.$refs.menu.toggleNight();
          break;
        case "escape":
          this.$store.commit("toggleModal");
          break;
        case "arrowup":
          if (this.session.nomination) {
            this.$refs.vote.vote(true);
          }
          break;
        case "arrowdown":
          if (this.session.nomination) {
            this.$refs.vote.vote(false);
          }
          break;
      }
    },
    space() {
      if (this.spatial.available || Object.values(this.modals).some(Boolean))
        return;
      this.raiseHand();
    },
    raiseHand() {
      const player = this.players.find((p) => p.id === this.session.playerId);
      if (
        !player ||
        (this.session.isSpectator && player.id !== this.session.playerId)
      )
        return;
      this.$store.commit("players/update", {
        player,
        property: "handRaised",
        value: !player.handRaised,
      });
    },
  },
};
</script>

<style lang="scss">
@import "vars";

html,
body {
  font-size: 1.2em;
  line-height: 1.4;
  background: url("assets/placeholders/background.svg") center center;
  background-size: cover;
  color: white;
  height: 100%;
  font-family: "Times New Roman", serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  padding: 0;
  margin: 0;
  overflow: hidden;
}

@import "media";

* {
  box-sizing: border-box;
  position: relative;
  user-select: none;
}

a {
  color: $townsfolk;
  &:hover {
    color: $beasts;
  }
}

h1,
h2,
h3,
h4,
h5 {
  margin: 0;
  text-align: center;
  font-family: "DIN Condensed", "Arial Narrow", sans-serif;
  letter-spacing: 1px;
  font-weight: normal;
}

button,
input,
select,
textarea {
  font: inherit;
}

ul {
  list-style-type: none;
  margin: 0;
  padding: 0;
}

#app-root {
  height: 100%;
}

#app {
  height: 100%;
  background-position: center center;
  background-size: cover;
  display: flex;
  align-items: center;
  align-content: center;
  justify-content: center;

  // disable all animations
  &.static *,
  &.static *:after,
  &.static *:before {
    transition: none !important;
    animation: none !important;
  }
}

#version {
  position: absolute;
  text-align: right;
  right: 10px;
  bottom: 10px;
  font-size: 60%;
  opacity: 0.5;
}
.room-toolbar {
  position: fixed;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 80;
  font-size: 70%;
  cursor: pointer;
  background: #211d24e6;
  padding: 4px 8px;
  border-radius: 6px;
}
.circle-call {
  position: fixed;
  top: 55px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 150;
  background: #211d24;
  border: 2px solid #c1b681;
  padding: 8px 12px;
  font-size: 70%;
}

.blur-enter-active,
.blur-leave-active {
  transition: all 250ms;
  filter: blur(0);
}
.blur-enter,
.blur-leave-to {
  opacity: 0;
  filter: blur(20px);
}

// Buttons
.button-group {
  display: flex;
  align-items: center;
  justify-content: center;
  align-content: center;
  .button {
    margin: 5px 0;
    border-radius: 0;
    &:first-child {
      border-top-left-radius: 15px;
      border-bottom-left-radius: 15px;
    }
    &:last-child {
      border-top-right-radius: 15px;
      border-bottom-right-radius: 15px;
    }
  }
}
.button {
  padding: 0;
  border: solid 0.125em transparent;
  border-radius: 15px;
  box-shadow:
    inset 0 1px 1px #9c9c9c,
    0 0 10px #000;
  background:
    radial-gradient(at 0 -15%, rgba(#fff, 0.07) 70%, rgba(#fff, 0) 71%) 0 0/ 80%
      90% no-repeat content-box,
    linear-gradient(#4e4e4e, #040404) content-box,
    linear-gradient(#292929, #010101) border-box;
  color: white;
  font-weight: bold;
  text-shadow: 1px 1px rgba(0, 0, 0, 0.5);
  line-height: 170%;
  margin: 5px auto;
  cursor: pointer;
  transition: all 200ms;
  white-space: nowrap;
  &:hover {
    color: red;
  }
  &.disabled {
    color: gray;
    cursor: default;
    opacity: 0.75;
  }
  &:before,
  &:after {
    content: " ";
    display: inline-block;
    width: 10px;
    height: 10px;
  }
  &.townsfolk {
    background:
      radial-gradient(
          at 0 -15%,
          rgba(255, 255, 255, 0.07) 70%,
          rgba(255, 255, 255, 0) 71%
        )
        0 0/80% 90% no-repeat content-box,
      linear-gradient(#0031ad, rgba(5, 0, 0, 0.22)) content-box,
      linear-gradient(#292929, #001142) border-box;
    box-shadow:
      inset 0 1px 1px #002c9c,
      0 0 10px #000;
    &:hover:not(.disabled) {
      color: #008cf7;
    }
  }
  &.beasts {
    background:
      radial-gradient(
          at 0 -15%,
          rgba(255, 255, 255, 0.07) 70%,
          rgba(255, 255, 255, 0) 71%
        )
        0 0/80% 90% no-repeat content-box,
      linear-gradient(#ad0000, rgba(5, 0, 0, 0.22)) content-box,
      linear-gradient(#292929, #420000) border-box;
    box-shadow:
      inset 0 1px 1px #9c0000,
      0 0 10px #000;
  }
}

/* video background */
video#background {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* Night phase backdrop */
#app > .backdrop {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  top: 0;
  pointer-events: none;
  background: black;
  background: linear-gradient(
    180deg,
    rgba(0, 0, 0, 1) 0%,
    rgba(1, 22, 46, 1) 50%,
    rgba(0, 39, 70, 1) 100%
  );
  opacity: 0;
  transition: opacity 1s ease-in-out;
  &:after {
    content: " ";
    display: block;
    width: 100%;
    padding-right: 2000px;
    height: 100%;
    background: repeating-linear-gradient(
      135deg,
      transparent 0,
      transparent 18px,
      rgba(255, 255, 255, 0.025) 19px,
      transparent 20px
    );
    background-size: 2000px auto;
    animation: move-background 120s linear infinite;
    opacity: 0.3;
  }
}

@keyframes move-background {
  from {
    transform: translate3d(-2000px, 0px, 0px);
  }
  to {
    transform: translate3d(0px, 0px, 0px);
  }
}

#app.night > .backdrop {
  opacity: 0.5;
}
</style>
