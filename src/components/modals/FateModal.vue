<template>
  <Modal
    class="fate-detail"
    v-if="modals.fate && displayedFates.length"
    @close="close"
  >
    <h3 v-if="!selected">Available Fates</h3>
    <div class="fate-cards">
      <FateCard v-for="fate in displayedFates" :key="fate.id" :fate="fate" />
    </div>
  </Modal>
</template>

<script>
import { mapGetters, mapState } from "vuex";
import Modal from "./Modal";
import FateCard from "../FateCard";

export default {
  components: { Modal, FateCard },
  computed: {
    ...mapState(["modals"]),
    ...mapState("fates", ["available", "selected"]),
    ...mapGetters("fates", ["deck"]),
    displayedFates() {
      return this.deck.filter((fate) =>
        this.selected
          ? fate.id === this.selected
          : this.available.includes(fate.id),
      );
    },
  },
  methods: {
    close() {
      this.$store.commit("toggleModal", "fate");
    },
  },
};
</script>

<style scoped lang="scss">
h3 {
  margin-bottom: 12px;
}
.fate-cards {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: flex-start;
  gap: 18px;
}
</style>
