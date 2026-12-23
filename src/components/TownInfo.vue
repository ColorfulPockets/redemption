<template>
  <ul class="info">
    <li
      class="town"
      :class="['town-' + town.id]"
      :style="{
        backgroundImage: `url(${
          town.logo && logbook.isImageOptIn ? town.logo : townArt
        })`,
      }"
    ></li>
    <li v-if="players.length - teams.visitors < 5">Please add more players!</li>
    <li>
      <span class="meta" v-if="!town.hideTitle">
        {{ town.name }}
        {{ town.author ? "by " + town.author : "" }}
      </span>
      <span>
        {{ players.length }} <font-awesome-icon class="players" icon="users" />
      </span>
      <span>
        {{ teams.alive }}
        <font-awesome-icon class="alive" icon="heartbeat" />
      </span>
      <span>
        {{ teams.votes }} <font-awesome-icon class="votes" icon="vote-yea" />
      </span>
    </li>
    <li v-if="players.length - teams.visitors >= 5">
      <span>
        {{ teams.townsfolk }}
        <font-awesome-icon class="townsfolk" icon="user-friends" />
      </span>
      <span>
        {{ teams.strangers }}
        <font-awesome-icon
          class="strangers"
          :icon="teams.strangers > 1 ? 'user-friends' : 'user'"
        />
      </span>
      <span v-if="teams.drunks" title="Drunks (Townsfolk or Strangers)">
        {{ teams.drunks }} <span class="drunk-icon" aria-hidden="true"></span>
      </span>
      <span>
        {{ teams.corrupted }}
        <font-awesome-icon
          class="corrupted"
          :icon="teams.corrupted > 1 ? 'user-friends' : 'user'"
        />
      </span>
      <span>
        {{ teams.beasts }}
        <font-awesome-icon
          class="beasts"
          :icon="teams.beasts > 1 ? 'user-friends' : 'user'"
        />
      </span>
      <span v-if="teams.visitors">
        {{ teams.visitors }}
        <font-awesome-icon
          class="traveller"
          :icon="teams.visitors > 1 ? 'user-friends' : 'user'"
        />
      </span>
      <span v-if="logbook.isNight">
        Night phase
        <font-awesome-icon :icon="['fas', 'cloud-moon']" />
      </span>
    </li>
    <li><FatePanel /></li>
  </ul>
</template>

<script>
import gameJSON from "./../counts.json";
import { mapState } from "vuex";
import FatePanel from "./FatePanel";
import townArt from "../assets/placeholders/town-art.svg";

export default {
  components: { FatePanel },
  computed: {
    townArt: () => townArt,
    teams: function () {
      const { players } = this.$store.state.players;
      const nonVisitors = this.$store.getters["players/nonTravellers"];
      const alive = players.filter((player) => player.isDead !== true).length;
      const composition = gameJSON[nonVisitors - 5] || {};
      return {
        townsfolk: composition.townsfolk || 0,
        strangers: composition.strangers || 0,
        drunks:
          (composition.drunks || 0) + (composition.strangersOrDrunks || 0),
        corrupted: composition.corrupted || 0,
        beasts: composition.beasts || 0,
        visitors: players.length - nonVisitors,
        alive,
        votes:
          alive +
          players.filter(
            (player) => player.isDead === true && player.isVoteless !== true,
          ).length,
      };
    },
    ...mapState(["town", "logbook"]),
    ...mapState("players", ["players"]),
  },
};
</script>

<style lang="scss" scoped>
@import "../vars.scss";

.info {
  z-index: 30;
  pointer-events: none;
  position: absolute;
  display: flex;
  width: 20%;
  height: 20%;
  padding: 50px 0 0;
  align-items: center;
  align-content: center;
  justify-content: center;
  flex-wrap: wrap;
  background: url("../assets/placeholders/ui-art.svg") center center no-repeat;
  background-size: auto 100%;

  @media (orientation: portrait) {
    width: 30%;
    background-size: contain;
  }
  li {
    font-weight: bold;
    width: 100%;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.7));
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    text-shadow:
      0 2px 1px black,
      0 -2px 1px black,
      2px 0 1px black,
      -2px 0 1px black;

    span {
      white-space: nowrap;
    }

    .meta {
      text-align: center;
      flex-basis: 100%;
      font-family: "Academy Engraved LET", "Times New Roman", serif;
      font-weight: normal;
    }

    svg {
      margin-right: 10px;
    }

    .players {
      color: #00f700;
    }
    .alive {
      color: #ff4a50;
    }
    .votes {
      color: #fff;
    }
    .townsfolk {
      color: $token-good-glow;
    }
    .strangers {
      color: $token-stranger-glow;
    }
    .corrupted {
      color: $token-corrupted-glow;
    }
    .beasts {
      color: $token-beast-glow;
      filter: drop-shadow(0 0 1px #fff);
    }
    .drunk-icon {
      display: inline-block;
      width: 1em;
      height: 1em;
      margin-right: 10px;
      vertical-align: -0.125em;
      background: linear-gradient(
        to right,
        $token-good-glow 50%,
        $token-stranger-glow 50%
      );
      mask: url("../assets/generated-redemption/icons/other/drunk.svg") center /
        250% no-repeat;
    }
    .traveller {
      color: $traveller;
    }
  }

  li.town {
    width: 220px;
    height: 200px;
    max-width: 100%;
    max-height: 100%;
    background-position: 0 center;
    background-repeat: no-repeat;
    background-size: 100% auto;
    position: absolute;
    top: -25%;
  }
  .fate-panel {
    pointer-events: auto;
  }
}
</style>
