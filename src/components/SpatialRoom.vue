<template>
  <section class="spatial-room" aria-label="Spatial room preview">
    <header>
      <h2>Spatial Room</h2>
      <p>Placeholder map and avatars · No audio</p>
      <button @click="join" :disabled="!spatial.connected">Enter room</button>
      <button @click="$store.commit('spatial/setOpen', false)">Logbook</button>
    </header>
    <p v-if="spatial.error" role="alert" class="spatial-error">
      {{ spatial.error }}
    </p>
    <p role="status" v-if="!spatial.connected">Connecting — movement paused.</p>
    <p role="status" v-else-if="!snapshot">
      Waiting for the spatial-enabled Keeper.
    </p>
    <p role="status" v-else-if="snapshot.night">
      Night — spatial movement is disabled. Private wake groups arrive in M3.
    </p>
    <template v-else>
      <p class="spatial-status" role="status">
        {{ participants.length }}/21 in the room.
        {{
          own
            ? "Move with WASD or arrow keys."
            : "Claim a Logbook seat, then enter the room."
        }}
        <span v-if="paused && own">Movement paused.</span>
      </p>
      <div
        class="spatial-map"
        ref="map"
        tabindex="0"
        aria-label="Placeholder spatial map. WASD or arrows to move."
        @focus="focused = true"
        @click="focused = true"
        @blur="clearKeys"
        @keydown="keydown"
        @keyup="keyup"
      >
        <div class="spatial-circle">
          <span>Central Circle</span>
        </div>
        <div v-if="own" class="personal-radius" :style="radiusStyle"></div>
        <div
          v-for="person in participants"
          :key="person.id"
          class="spatial-avatar"
          :class="{
            own: person.id === identity,
            nearby: nearby[person.id],
            keeper: person.keeper,
          }"
          :style="avatarStyle(person)"
          :aria-label="`${person.name}${person.keeper ? ', Keeper' : ''}${
            person.inCircle ? ', central circle' : ''
          }`"
        >
          <span class="avatar-placeholder" aria-hidden="true">{{
            person.keeper ? "K" : person.name.slice(0, 1).toUpperCase()
          }}</span>
          <strong>{{ person.name }}</strong>
          <small>{{
            person.inCircle
              ? "In circle"
              : nearby[person.id]
                ? "Nearby"
                : "Distant"
          }}</small>
        </div>
      </div>
      <p class="spatial-hint">
        Click the map to move. Dialogs, menus, voting, lost focus, and night
        pause movement. Highlighting previews proximity only; no microphone is
        connected.
      </p>
    </template>
  </section>
</template>

<script>
import { mapState } from "vuex";
import { WORLD, proximity } from "../spatial/geometry";

const directions = {
  w: [0, -1],
  arrowup: [0, -1],
  s: [0, 1],
  arrowdown: [0, 1],
  a: [-1, 0],
  arrowleft: [-1, 0],
  d: [1, 0],
  arrowright: [1, 0],
};

export default {
  data: () => ({
    focused: false,
    keys: new Set(),
    rendered: {},
    nearby: {},
    frame: null,
    lastFrame: 0,
    lastSent: 0,
    sequence: 0,
  }),
  computed: {
    ...mapState(["spatial", "session", "modals", "logbook"]),
    snapshot() {
      return this.spatial.snapshot;
    },
    identity() {
      return this.session.isSpectator ? this.session.playerId : "host";
    },
    participants() {
      return this.snapshot?.participants || [];
    },
    own() {
      return this.participants.find((person) => person.id === this.identity);
    },
    paused() {
      return (
        !this.focused ||
        !this.spatial.connected ||
        !this.own ||
        this.snapshot?.night ||
        this.logbook.isMenuOpen ||
        this.session.nomination ||
        Object.values(this.modals).some(Boolean) ||
        document.hidden
      );
    },
    radiusStyle() {
      const position = this.rendered[this.identity] || this.own;
      return {
        left: `${(position.x / WORLD.width) * 100}%`,
        top: `${(position.y / WORLD.height) * 100}%`,
        width: `${((WORLD.radius * 2) / WORLD.width) * 100}%`,
        height: `${((WORLD.radius * 2) / WORLD.height) * 100}%`,
      };
    },
  },
  watch: {
    paused(value) {
      if (value) this.keys.clear();
    },
    "spatial.error"(value) {
      if (value && this.own)
        this.$set(this.rendered, this.identity, {
          x: this.own.x,
          y: this.own.y,
        });
    },
    snapshot(value, previous) {
      if (!previous || value?.epoch !== previous.epoch) {
        this.keys.clear();
        this.sequence = 0;
        this.rendered = {};
      }
    },
  },
  mounted() {
    window.addEventListener("blur", this.clearKeys);
    window.addEventListener("focus", this.restoreFocus);
    document.addEventListener("visibilitychange", this.visibility);
    this.frame = requestAnimationFrame(this.animate);
    this.$nextTick(() => this.$refs.map?.focus());
  },
  beforeDestroy() {
    cancelAnimationFrame(this.frame);
    window.removeEventListener("blur", this.clearKeys);
    window.removeEventListener("focus", this.restoreFocus);
    document.removeEventListener("visibilitychange", this.visibility);
    this.$store.commit("spatial/setOpen", false);
  },
  methods: {
    join() {
      this.$store.commit("spatial/setError", "");
      this.$store.commit("spatial/setOpen", true);
      this.$nextTick(() => this.$refs.map?.focus());
    },
    clearKeys() {
      this.keys.clear();
      this.focused = false;
    },
    visibility() {
      if (document.hidden) this.clearKeys();
      else this.restoreFocus();
    },
    restoreFocus() {
      this.focused = document.activeElement === this.$refs.map;
    },
    keydown(event) {
      if (
        !directions[event.key.toLowerCase()] ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!this.paused) this.keys.add(event.key.toLowerCase());
    },
    keyup(event) {
      if (!directions[event.key.toLowerCase()]) return;
      this.keys.delete(event.key.toLowerCase());
      event.preventDefault();
      event.stopPropagation();
    },
    avatarStyle(person) {
      const position = this.rendered[person.id] || person;
      return {
        left: `${(position.x / WORLD.width) * 100}%`,
        top: `${(position.y / WORLD.height) * 100}%`,
      };
    },
    animate(time) {
      const elapsed = Math.min(
        50,
        Math.max(0, time - (this.lastFrame || time)),
      );
      this.lastFrame = time;
      const active = new Set(this.participants.map((person) => person.id));
      for (const id of Object.keys(this.rendered)) {
        if (!active.has(id)) this.$delete(this.rendered, id);
      }
      for (const person of this.participants) {
        const previous = this.rendered[person.id] || {
          x: person.x,
          y: person.y,
        };
        let position;
        if (person.id === this.identity && !this.paused && this.keys.size) {
          let x = 0,
            y = 0;
          for (const key of this.keys) {
            x += directions[key][0];
            y += directions[key][1];
          }
          const length = Math.hypot(x, y) || 1;
          position = {
            x: Math.max(
              0,
              Math.min(
                WORLD.width,
                previous.x + ((x / length) * WORLD.speed * elapsed) / 1000,
              ),
            ),
            y: Math.max(
              0,
              Math.min(
                WORLD.height,
                previous.y + ((y / length) * WORLD.speed * elapsed) / 1000,
              ),
            ),
          };
          if (time - this.lastSent >= 80) {
            this.$store.commit("spatial/move", {
              ...position,
              sequence: ++this.sequence,
              epoch: this.snapshot.epoch,
            });
            this.lastSent = time;
          }
        } else {
          const blend = Math.min(1, elapsed / 70);
          position = {
            x: previous.x + (person.x - previous.x) * blend,
            y: previous.y + (person.y - previous.y) * blend,
          };
        }
        this.$set(this.rendered, person.id, position);
        if (this.own && person.id !== this.identity) {
          const allowed =
            (this.own.inCircle && person.inCircle) ||
            proximity(this.own, person, this.nearby[person.id]);
          this.$set(this.nearby, person.id, allowed);
        }
      }
      this.frame = requestAnimationFrame(this.animate);
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars";
.spatial-room {
  width: min(1000px, 92vw);
  max-height: 94vh;
  overflow-y: auto;
  padding: 12px 20px;
  border-radius: 12px;
  background: rgba(28, 20, 33, 0.94);
  border: 2px solid #b9b6ac;
  text-align: center;
  z-index: 5;
  font-size: 75%;
  header p {
    margin: 2px 0 10px;
    color: #d3cdbc;
  }
  button {
    margin: 0 5px;
    cursor: pointer;
  }
}
.spatial-map {
  width: 100%;
  aspect-ratio: 10 / 7;
  background: #39313c;
  background-image:
    linear-gradient(#ffffff08 1px, transparent 1px),
    linear-gradient(90deg, #ffffff08 1px, transparent 1px);
  background-size: 5% 7.14%;
  border: 1px solid #b9b6ac;
  overflow: hidden;
  outline-offset: 3px;
}
.spatial-circle {
  position: absolute;
  left: 32%;
  top: 24.2857%;
  width: 36%;
  height: 51.4286%;
  border-radius: 50%;
  border: 2px solid #c1b681;
  background: #c1b68115;
  span {
    display: block;
    margin-top: 15px;
    color: #e5dbaf;
  }
}
.personal-radius {
  position: absolute;
  transform: translate(-50%, -50%);
  border: 1px dashed #ddd;
  border-radius: 50%;
  pointer-events: none;
}
.spatial-avatar {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 86px;
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
  strong {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: #211d24d9;
  }
  small {
    font-size: 70%;
  }
  .avatar-placeholder {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border: 2px solid #b9b6ac;
    border-radius: 50%;
    background: #514657;
  }
  &.nearby .avatar-placeholder {
    border-color: #e5dbaf;
  }
  &.own .avatar-placeholder {
    border-color: $townsfolk;
    box-shadow: 0 0 8px $townsfolk;
  }
  &.keeper .avatar-placeholder {
    background: #59446d;
  }
}
.spatial-error {
  color: #ffd0c7;
}
.spatial-hint {
  font-size: 80%;
  margin-bottom: 0;
}
</style>
