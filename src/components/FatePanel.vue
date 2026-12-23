<template>
  <section class="fate-panel" v-if="deck.length" aria-label="Fates">
    <div class="available">
      <button
        v-for="fate in remaining"
        :key="fate.id"
        @click="view(fate)"
        :title="fate.name"
      >
        <FateIcon :fate="fate" />
        <span>{{ fate.name }}</span>
        <strong v-if="locked">Locked</strong>
      </button>
    </div>
    <button v-if="available.length" class="choose" @click="showAll">
      Show All
    </button>
    <button v-if="!session.isSpectator" class="choose" @click="choose">
      {{ available.length ? "Choose available Fates" : "Choose Fates" }}
    </button>
    <details class="deck">
      <summary>Fate Deck</summary>
      <div class="deck-icons">
        <button
          v-for="fate in unavailable"
          :key="fate.id"
          @click="view(fate)"
          :title="fate.name"
        >
          <FateIcon :fate="fate" />
          <span>{{ fate.name }}</span>
        </button>
      </div>
    </details>
  </section>
</template>

<script>
import { mapGetters, mapState } from "vuex";
import FateIcon from "./FateIcon";

export default {
  components: { FateIcon },
  computed: {
    ...mapState(["session"]),
    ...mapState("fates", ["available"]),
    ...mapGetters("fates", ["deck", "remaining", "locked"]),
    unavailable() {
      return this.deck.filter((fate) => !this.available.includes(fate.id));
    },
  },
  methods: {
    showAll() {
      this.$store.commit("fates/select", "");
      this.$store.commit("toggleModal", "fate");
    },
    view(fate) {
      this.$store.commit("fates/select", fate.id);
      this.$store.commit("toggleModal", "fate");
    },
    choose() {
      this.$store.commit("toggleModal", "fateSelection");
    },
  },
};
</script>

<style scoped lang="scss">
.fate-panel {
  width: 100%;
  text-align: center;
  color: #171717;
  text-shadow: none;
  font-weight: normal;
  .available,
  .deck-icons {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  button {
    border: 0;
    background: #b9b6ac;
    color: #171717;
    border-radius: 5px;
    cursor: pointer;
    padding: 4px;
  }
  .available button,
  .deck-icons button {
    width: clamp(40px, 4vw, 70px);
    font-size: 0.6em;
  }
  .available span,
  .deck-icons span,
  strong {
    display: block;
  }
  strong {
    color: #790d0d;
  }
  .choose {
    margin: 4px 0;
    font-size: 0.7em;
  }
  .deck {
    background: #b9b6ac;
    border: 1px solid #171717;
    border-radius: 5px;
    padding: 4px;
    font-size: 0.8em;
  }
  summary {
    cursor: pointer;
  }
}
</style>
