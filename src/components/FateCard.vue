<template>
  <div class="fate-card-detail">
    <article class="fate-card" :aria-label="fate.name">
      <section class="good">
        <h3>{{ fate.name }}</h3>
        <p>{{ abilities[0] }}</p>
      </section>
      <div class="card-icons">
        <FateIcon :fate="fate" />
        <div class="central">
          <FateIcon :fate="{ id: 'fate', type: 'fate' }" inverted rotated />
        </div>
        <FateIcon :fate="fate" />
      </div>
      <section class="evil">
        <p>{{ abilities[1] }}</p>
        <h3>{{ fate.name }}</h3>
      </section>
    </article>
    <div class="assignment" v-if="ownerIndex >= 0">
      <p>Assigned to {{ players[ownerIndex].name }}</p>
      <button v-if="!session.isSpectator" @click="returnFate">
        Return Fate
      </button>
    </div>
    <div class="assignment" v-else-if="available.includes(fate.id)">
      <p v-if="locked">Locked — Fates Used limit reached ({{ limit }})</p>
      <template v-else-if="!session.isSpectator">
        <label
          >Assign to
          <select v-model.number="playerIndex">
            <option disabled :value="-1">Choose a player</option>
            <option
              v-for="(player, index) in players"
              :key="index"
              :value="index"
            >
              {{ player.name }}
            </option>
          </select></label
        >
        <button :disabled="playerIndex < 0" @click="assign">Assign Fate</button>
      </template>
    </div>
    <p class="deck-note" v-else>Fate Deck — not available for assignment</p>
  </div>
</template>

<script>
import { mapGetters, mapState } from "vuex";
import FateIcon from "./FateIcon";

export default {
  components: { FateIcon },
  props: {
    fate: { type: Object, required: true },
  },
  data: () => ({ playerIndex: -1 }),
  computed: {
    ...mapState(["session"]),
    ...mapState("players", ["players"]),
    ...mapState("fates", ["available"]),
    ...mapGetters("fates", ["locked", "limit"]),
    abilities() {
      const [good, ...evil] = this.fate.ability.split(" / ");
      return [good, evil.join(" / ")];
    },
    ownerIndex() {
      return this.players.findIndex((player) =>
        (player.fates || []).includes(this.fate.id),
      );
    },
  },
  watch: {
    "fate.id"() {
      this.playerIndex = -1;
    },
  },
  methods: {
    assign() {
      this.$store.dispatch("fates/assign", {
        id: this.fate.id,
        playerIndex: this.playerIndex,
      });
    },
    returnFate() {
      this.$store.dispatch("fates/return", {
        id: this.fate.id,
        playerIndex: this.ownerIndex,
      });
    },
  },
};
</script>

<style scoped lang="scss">
.fate-card {
  position: relative;
  width: min(330px, 70vw);
  min-height: 360px;
  display: grid;
  grid-template-rows: 1fr 90px 1fr;
  border-radius: 12px;
  overflow: hidden;
  background: linear-gradient(#fef7b2 50%, #000 50%);
  font-family: "Times New Roman", serif;
  box-shadow: 0 2px 8px #555;
  section {
    padding: 12px 18px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
    text-align: center;
  }
  .good {
    color: #000;
  }
  .evil {
    color: #fef7b2;
  }
  h3 {
    font-family: inherit;
    font-size: 1.1em;
    font-weight: bold;
    letter-spacing: 0;
  }
  p {
    font-size: 1em;
    line-height: 1.3;
    margin: 0;
  }
  .card-icons {
    display: flex;
    align-items: center;
    justify-content: space-around;
    pointer-events: none;
    > .fate-icon {
      width: 17%;
    }
    .central {
      width: 35%;
      border-radius: 50%;
      background: linear-gradient(#000 50%, #fef7b2 50%);
      padding: 5%;
    }
  }
}
.assignment,
.deck-note {
  text-align: center;
}
.assignment button {
  margin: 8px;
  cursor: pointer;
}
</style>
