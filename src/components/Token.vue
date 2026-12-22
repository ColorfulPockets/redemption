<template>
  <div class="token" @click="setRole" :class="[role.id]">
    <span
      class="icon"
      v-if="role.id"
      :style="{
        backgroundImage: `url(${getImage(role, alignmentIndex)})`,
      }"
    ></span>
    <svg viewBox="0 0 150 150" class="markers" aria-hidden="true">
      <text v-if="nightMarkers.first" x="33" y="46">I</text>
      <text v-if="nightMarkers.other" x="117" y="46">II</text>
      <image
        v-if="hasSetup"
        :href="setupIcon"
        x="57"
        y="0"
        width="36"
        height="36"
        class="setup-icon"
      />
    </svg>
    <svg viewBox="0 0 150 150" class="name">
      <text x="75" y="112" text-anchor="middle" class="label">
        <tspan
          v-for="(line, index) in nameLines"
          :key="index"
          x="75"
          :dy="index ? 15 : 0"
        >
          {{ line }}
        </tspan>
      </text>
    </svg>
    <div class="town" :class="[`town-${role.town}`, role.type]"></div>
    <div class="ability" v-if="role.ability">
      {{ role.ability }}
    </div>
  </div>
</template>

<script>
import { mapGetters, mapState } from "vuex";
import nightOrderMarkers from "../night_order_markers.json";
import setupIcon from "../assets/generated-redemption/icons/evil/setup.svg";

export default {
  name: "Token",
  props: {
    role: {
      type: Object,
      default: () => ({}),
    },
    alignmentIndex: {
      type: Number,
      default: 0,
    },
  },
  computed: {
    nightMarkers() {
      if (this.role.isCustom) {
        return {
          first: !!this.role.firstNightInstructions,
          other: !!this.role.otherNightInstructions,
        };
      }
      return nightOrderMarkers[this.role.id] || {};
    },
    hasSetup() {
      return (this.role.timing || []).some(
        (timing) => timing.trim().toLowerCase() === "setup",
      );
    },
    setupIcon() {
      return setupIcon;
    },
    nameLines() {
      const lines = [];
      (this.role.name || "").split(/\s+/).forEach((word) => {
        const last = lines.length - 1;
        if (last < 0 || `${lines[last]} ${word}`.length > 15) lines.push(word);
        else lines[last] += ` ${word}`;
      });
      return lines;
    },
    ...mapGetters(["getImage"]),
    ...mapState(["grimoire"]),
  },
  data() {
    return {};
  },
  methods: {
    setRole() {
      this.$emit("set-role");
    },
  },
};
</script>

<style scoped lang="scss">
.token {
  position: relative;
  border-radius: 50%;
  width: 100%;
  background: url("../assets/generated-redemption/parchment.jpg") center center;
  background-size: cover;
  text-align: center;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: border-color 250ms;

  .icon,
  &:before {
    background-size: 100%;
    background-repeat: no-repeat;
    background-position: center 30%;
    position: absolute;
    width: 100%;
    height: 100%;
    margin-bottom: 9%;
  }

  .icon {
    position: absolute;
    width: 100%;
    height: 100%;
    background-size: 100%;
    pointer-events: none;
  }

  .markers {
    position: absolute;
    width: 100%;
    height: 100%;
    pointer-events: none;
    text {
      fill: black;
      font-weight: bold;
      font-size: 16px;
      font-family: "Times New Roman", serif;
      text-anchor: middle;
    }
    .setup-icon {
      filter: brightness(0);
    }
  }

  .name {
    width: 100%;
    height: 100%;
    pointer-events: none;
    .label {
      fill: black;
      font-family: "Times New Roman", serif;
      font-size: 15px;
      font-weight: bold;
    }
  }

  .town {
    position: absolute;
    right: 0;
    bottom: 5px;
    width: 30px;
    height: 30px;
    background-size: 100%;
    display: none;
  }

  .ability {
    display: flex;
    position: absolute;
    padding: 5px 10px;
    left: 120%;
    width: 250px;
    z-index: 25;
    font-size: 80%;
    background: rgba(0, 0, 0, 0.5);
    color: white;
    border-radius: 10px;
    border: 3px solid black;
    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
    text-align: left;
    justify-items: center;
    align-content: center;
    align-items: center;
    pointer-events: none;
    opacity: 0;
    transition: opacity 200ms ease-in-out;

    &:before {
      content: " ";
      border: 10px solid transparent;
      width: 0;
      height: 0;
      border-right-color: black;
      position: absolute;
      margin-right: 2px;
      right: 100%;
    }
  }

  &:hover .ability {
    opacity: 1;
  }
}
</style>
