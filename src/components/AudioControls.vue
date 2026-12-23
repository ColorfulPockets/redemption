<template>
  <section class="audio-controls" aria-label="Audio controls">
    <h3>Audio</h3>
    <label>
      Microphone
      <select v-model="deviceId" :disabled="audio.joined">
        <option value="">Default microphone</option>
        <option
          v-for="device in devices"
          :key="device.deviceId"
          :value="device.deviceId"
        >
          {{ device.label || "Microphone" }}
        </option>
      </select>
    </label>
    <button type="button" @click="loadDevices" :disabled="audio.joined">
      Refresh microphones
    </button>
    <label>
      <input type="checkbox" v-model="listenOnly" :disabled="audio.joined" />
      Listen only
    </label>
    <button
      v-if="!audio.joined"
      type="button"
      @click="join"
      :disabled="!canJoin || busy"
    >
      Join audio
    </button>
    <template v-else>
      <button
        v-if="!audio.listenOnly"
        type="button"
        @click="setMuted(!audio.muted)"
        :disabled="busy"
      >
        {{ audio.muted ? "Unmute microphone" : "Mute microphone" }}
      </button>
      <button type="button" @click="leave">Leave audio</button>
      <label v-if="!audio.listenOnly">
        Input level
        <meter min="0" max="1" :value="audio.inputLevel">
          {{ audio.inputLevel }}
        </meter>
        <small v-if="audio.muted">Level is available after unmuting.</small>
      </label>
    </template>
    <button
      v-if="audio.joined && audio.playbackBlocked"
      type="button"
      @click="client.resumePlayback()"
    >
      Resume audio playback
    </button>
    <p role="status">{{ audio.status }}</p>
    <p v-if="audio.error" role="alert">{{ audio.error }}</p>
  </section>
</template>

<script>
import { getAudioClient } from "../store/modules/audio";

export default {
  props: {
    canJoin: { type: Boolean, default: false },
  },
  data: () => ({
    deviceId: "",
    devices: [],
    listenOnly: false,
    busy: false,
    client: null,
  }),
  computed: {
    audio() {
      return this.$store.state.audio;
    },
  },
  watch: {
    canJoin(value) {
      if (value && this.client?.intent && !this.audio.joined) this.rejoin();
    },
  },
  mounted() {
    this.client = getAudioClient(this.$store);
    this.loadDevices();
  },
  beforeDestroy() {
    this.leave();
  },
  methods: {
    async loadDevices() {
      try {
        this.devices = await this.client.devices();
      } catch (error) {
        this.$store.commit("audio/update", {
          error: `Could not list microphones: ${error.message}`,
        });
      }
    },
    async join() {
      this.busy = true;
      try {
        await this.$store.dispatch("audio/join", {
          listenOnly: this.listenOnly,
          deviceId: this.deviceId,
        });
        await this.loadDevices();
      } finally {
        this.busy = false;
        if (this.canJoin && this.client.intent && !this.audio.joined)
          this.rejoin();
      }
    },
    async rejoin() {
      this.busy = true;
      try {
        await this.$store.dispatch("audio/join", { listenOnly: true });
      } finally {
        this.busy = false;
        if (
          this.canJoin &&
          this.client.intent &&
          !this.audio.joined &&
          !this.client.joining
        )
          this.rejoin();
      }
    },
    async setMuted(value) {
      this.busy = true;
      try {
        await this.$store.dispatch("audio/setMuted", value);
      } finally {
        this.busy = false;
      }
    },
    leave() {
      this.$store.dispatch("audio/leave");
    },
  },
};
</script>

<style scoped lang="scss">
.audio-controls {
  padding: 8px;
  margin: 8px 0;
  border: 1px solid #b9b6ac;
  h3 {
    margin: 0 0 6px;
  }
  label,
  button {
    margin: 3px 6px;
  }
  p {
    margin: 4px 0;
  }
  [role="alert"] {
    color: #ffd0c7;
  }
}
</style>
