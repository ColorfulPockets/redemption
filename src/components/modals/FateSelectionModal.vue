<template>
  <Modal
    class="fate-selection"
    v-if="modals.fateSelection && !session.isSpectator"
    @close="close"
  >
    <h3>Choose {{ selectionSize }} available Fates</h3>
    <p v-if="assigned.length">
      Return all assigned Fates before changing availability.
    </p>
    <div class="choices">
      <button
        v-for="fate in deck"
        :key="fate.id"
        :class="{ selected: selection.includes(fate.id) }"
        :aria-pressed="selection.includes(fate.id)"
        :disabled="!!assigned.length"
        @click="toggle(fate.id)"
      >
        <FateIcon :fate="fate" />
        <strong>{{ fate.name }}</strong>
        <span>{{ fate.ability }}</span>
      </button>
    </div>
    <p>{{ selection.length }} / {{ selectionSize }} selected</p>
    <div class="buttons">
      <button :disabled="!!assigned.length" @click="randomize">
        Choose randomly
      </button>
      <button
        :disabled="selection.length !== selectionSize || !!assigned.length"
        @click="save"
      >
        Make available
      </button>
    </div>
  </Modal>
</template>

<script>
import { mapGetters, mapState } from "vuex";
import Modal from "./Modal";
import FateIcon from "../FateIcon";

export default {
  components: { Modal, FateIcon },
  data: () => ({ selection: [] }),
  computed: {
    ...mapState(["modals", "session"]),
    ...mapState("fates", ["available"]),
    ...mapGetters("fates", ["deck", "selectionSize", "assigned"]),
  },
  watch: {
    "modals.fateSelection"(open) {
      if (open) this.selection = [...this.available];
    },
  },
  methods: {
    close() {
      this.$store.commit("toggleModal", "fateSelection");
    },
    toggle(id) {
      if (this.selection.includes(id))
        this.selection = this.selection.filter((value) => value !== id);
      else if (this.selection.length < this.selectionSize)
        this.selection.push(id);
    },
    randomize() {
      const ids = this.deck.map((fate) => fate.id);
      for (let index = ids.length - 1; index > 0; index--) {
        const swap = Math.floor(Math.random() * (index + 1));
        [ids[index], ids[swap]] = [ids[swap], ids[index]];
      }
      this.selection = ids.slice(0, this.selectionSize);
    },
    save() {
      this.$store.dispatch("fates/configure", this.selection);
    },
  },
};
</script>

<style scoped lang="scss">
.choices {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  max-width: 800px;
}
button {
  cursor: pointer;
  border: 2px solid #555;
  border-radius: 8px;
  background: #d4cdbc;
  color: #171717;
  padding: 8px;
}
.choices button {
  width: 220px;
}
.choices .fate-icon {
  width: 65px;
  margin: auto;
}
strong,
span {
  display: block;
}
.selected {
  border-color: #a15c00;
  box-shadow: 0 0 8px #ffa500;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.buttons {
  display: flex;
  justify-content: center;
  gap: 10px;
}
p {
  text-align: center;
}
</style>
