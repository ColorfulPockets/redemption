<template>
  <div class="reminder-artwork">
    <span
      v-if="reminder.imageAlt !== 'custom' && (reminder.role || reminder.image)"
      class="icon"
      :style="iconStyle"
    ></span>
    <svg viewBox="0 0 54 54" aria-hidden="true">
      <text x="27" :y="reminder.imageAlt === 'custom' ? 26 : 39">
        <tspan
          v-for="(line, index) in lines"
          :key="index"
          x="27"
          :dy="index ? 6.8 : 0"
        >
          {{ line }}
        </tspan>
      </text>
    </svg>
  </div>
</template>

<script>
import { mapGetters } from "vuex";

export default {
  props: { reminder: { type: Object, required: true } },
  computed: {
    ...mapGetters(["getImage"]),
    iconStyle() {
      const { role, type, town, image, imageAlt } = this.reminder;
      const icon = this.getImage({ id: role, type, town, image, imageAlt }, 0);
      return icon ? { backgroundImage: `url(${icon})` } : {};
    },
    lines() {
      const lines = [];
      (this.reminder.name || "").split(/\s+/).forEach((word) => {
        const last = lines.length - 1;
        if (last < 0 || `${lines[last]} ${word}`.length > 12) lines.push(word);
        else lines[last] += ` ${word}`;
      });
      return lines;
    },
  },
};
</script>

<style scoped>
.reminder-artwork {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: url("../assets/generated-redemption/parchment.jpg") center / cover;
  pointer-events: none;
}
.icon {
  position: absolute;
  left: 8%;
  top: -13%;
  width: 84%;
  height: 84%;
  background: center / contain no-repeat;
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
text {
  text-anchor: middle;
  fill: black;
  font:
    bold 6.5px "Times New Roman",
    serif;
}
</style>
