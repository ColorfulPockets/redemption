<template>
  <span class="fate-icon" :class="{ inverted }" aria-hidden="true">
    <span class="half top"><span :style="maskStyle"></span></span>
    <span class="half bottom"><span :style="maskStyle"></span></span>
  </span>
</template>

<script>
import { mapGetters } from "vuex";

export default {
  props: {
    fate: { type: Object, required: true },
    inverted: { type: Boolean, default: false },
    rotated: { type: Boolean, default: false },
  },
  computed: {
    ...mapGetters(["getImage"]),
    maskStyle() {
      return {
        maskImage: `url("${this.getImage(this.fate, 0)}")`,
        transform: this.rotated ? "rotate(90deg)" : "",
      };
    },
  },
};
</script>

<style scoped lang="scss">
.fate-icon {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  .half {
    position: absolute;
    inset: 0;
    clip-path: inset(0 0 50% 0);
    > span {
      position: absolute;
      inset: 0;
      background: #000;
      mask-size: 230%;
      mask-position: center;
      mask-repeat: no-repeat;
    }
    &.bottom {
      clip-path: inset(50% 0 0 0);
      > span {
        background: #fef7b2;
      }
    }
  }
  &.inverted {
    .top > span {
      background: #fef7b2;
    }
    .bottom > span {
      background: #000;
    }
  }
}
</style>
