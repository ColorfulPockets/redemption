<template>
  <section class="spatial-room" aria-label="Spatial room preview">
    <header>
      <h2>Spatial Room</h2>
      <p>
        {{
          audioEnabled
            ? "Placeholder map and avatars"
            : "Placeholder map and avatars · No audio"
        }}
      </p>
      <button @click="join" :disabled="!spatial.connected">Enter room</button>
      <button @click="$store.commit('spatial/setOpen', false)">Logbook</button>
    </header>
    <p v-if="spatial.error" role="alert" class="spatial-error">
      {{ spatial.error }}
    </p>
    <AudioControls
      v-if="
        audioEnabled &&
        (!snapshot?.night || identity === 'host' || snapshot.awake)
      "
      :can-join="
        Boolean(
          spatial.connected &&
          audio.connected &&
          own &&
          (!snapshot.night || snapshot.awake),
        )
      "
    />
    <section
      v-if="audioEnabled && snapshot?.night && identity === 'host' && own"
      class="whisper-controls"
      aria-label="Keeper wake groups"
    >
      <h3>Night wake group</h3>
      <p>Select connected players, then wake them together with you.</p>
      <label
        v-for="person in participants.filter((person) => !person.keeper)"
        :key="person.id"
      >
        <input type="checkbox" v-model="selectedWakeIds" :value="person.id" />
        {{ person.name }}
        <span v-if="snapshot.wakeGroup.includes(person.id)"> — Awake</span>
      </label>
      <button
        type="button"
        @click="wake(selectedWakeIds)"
        :disabled="!selectedWakeIds.length || !spatial.connected"
      >
        Wake selected players
      </button>
      <button
        type="button"
        @click="wake([])"
        :disabled="!snapshot.wakeGroup.length || !spatial.connected"
      >
        Return group to sleep
      </button>
      <p role="status">
        {{
          snapshot.wakeGroup.length
            ? "Wake group active. Only this group can hear each other."
            : "All players are sleeping."
        }}
      </p>
    </section>
    <p role="status" v-if="!spatial.connected">Connecting — movement paused.</p>
    <p role="status" v-else-if="!snapshot">
      Waiting for the spatial-enabled Keeper.
    </p>
    <p
      role="status"
      v-else-if="
        snapshot.night &&
        (!audioEnabled || (!snapshot.awake && identity !== 'host'))
      "
      class="sleeping-screen"
    >
      Night — you are sleeping. Movement is disabled and you cannot hear or
      speak to other participants. Wait for the Keeper to wake you.
    </p>
    <template v-else>
      <p class="spatial-status" role="status">
        {{ participants.length }}/21 in the room.
        {{
          snapshot.night
            ? "Night — movement is disabled. Only the active wake group can hear each other."
            : own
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
        <div
          v-if="own && !snapshot.night"
          class="personal-radius"
          :style="radiusStyle"
        ></div>
        <div
          v-for="person in visibleParticipants"
          :key="person.id"
          class="spatial-avatar"
          :class="{
            own: person.id === identity,
            nearby: !snapshot.night && nearby[person.id],
            keeper: person.keeper,
            'whisper-eligible': canInvite(person.id),
          }"
          :style="avatarStyle(person)"
          :aria-label="`${person.name}${person.keeper ? ', Keeper' : ''}${
            person.inCircle ? ', central circle' : ''
          }${speaking[person.id] ? ', Speaking' : ''}${
            whispering.includes(person.id) ? ', Whispering' : ''
          }${canInvite(person.id) ? ', Invite to whisper' : ''}`"
          :role="canInvite(person.id) ? 'button' : undefined"
          :tabindex="canInvite(person.id) ? 0 : undefined"
          @click.stop="inviteAvatar(person.id)"
          @keydown.enter.stop.prevent="inviteAvatar(person.id)"
          @keydown.space.stop.prevent="inviteAvatar(person.id)"
        >
          <span class="avatar-placeholder" aria-hidden="true">{{
            person.keeper ? "K" : person.name.slice(0, 1).toUpperCase()
          }}</span>
          <strong>{{ person.name }}</strong>
          <small v-if="speaking[person.id]" class="audio-badge">Speaking</small>
          <small v-if="whispering.includes(person.id)" class="audio-badge"
            >Whispering</small
          >
          <small>{{
            snapshot.night
              ? "Awake"
              : person.inCircle
                ? "In circle"
                : nearby[person.id]
                  ? "Nearby"
                  : "Distant"
          }}</small>
        </div>
      </div>
      <section
        v-if="audioEnabled && audio.joined && !snapshot.night"
        class="whisper-controls"
        aria-label="Whisper controls"
      >
        <h3>Whispers</h3>
        <p v-if="!own?.inCircle">Enter the central circle to whisper.</p>
        <ul>
          <li v-for="person in whisperTargets" :key="person.id">
            {{ person.name }}
            <button
              type="button"
              @click="whisper('whisperInvite', { targetId: person.id })"
            >
              Invite {{ person.name }} to whisper
            </button>
          </li>
        </ul>
        <p v-for="invite in incomingInvites" :key="invite.invitationId">
          {{ participantName(invite.from) }} invited you to whisper.
          <button
            type="button"
            @click="
              whisper('whisperAccept', { invitationId: invite.invitationId })
            "
          >
            Accept
          </button>
          <button
            type="button"
            @click="
              whisper('whisperDecline', { invitationId: invite.invitationId })
            "
          >
            Decline
          </button>
        </p>
        <p v-for="invite in outgoingInvites" :key="invite.invitationId">
          Invitation sent to {{ participantName(invite.to) }}.
        </p>
        <button
          v-if="whispering.includes(identity)"
          type="button"
          @click="whisper('whisperEnd', {})"
        >
          End whisper
        </button>
      </section>
      <p class="spatial-hint">
        Click the map to move. Dialogs, menus, voting, lost focus, and night
        pause movement.
        <template v-if="!audioEnabled"
          >Highlighting previews proximity only; no microphone is
          connected.</template
        >
      </p>
    </template>
  </section>
</template>

<script>
import { mapState } from "vuex";
import { WORLD, proximity } from "../spatial/geometry";
import AudioControls from "./AudioControls";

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
  components: { AudioControls },
  data: () => ({
    focused: false,
    keys: new Set(),
    rendered: {},
    nearby: {},
    frame: null,
    lastFrame: 0,
    lastSent: 0,
    sequence: 0,
    selectedWakeIds: [],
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
    visibleParticipants() {
      return this.snapshot?.night
        ? this.participants.filter((person) =>
            this.snapshot.wakeGroup.includes(person.id),
          )
        : this.participants;
    },
    own() {
      return this.participants.find((person) => person.id === this.identity);
    },
    audio() {
      return this.$store.state.audio;
    },
    audioEnabled() {
      return Boolean(this.audio?.available);
    },
    speaking() {
      if (!this.audioEnabled) return {};
      return {
        ...this.audio.speaking,
        [this.identity]: !this.audio.muted && this.audio.inputLevel > 0.025,
      };
    },
    whispering() {
      return this.audioEnabled
        ? this.audio.snapshot?.whispers?.active || []
        : [];
    },
    incomingInvites() {
      return (this.audio.snapshot?.whispers?.invites || []).filter(
        (invite) => invite.to === this.identity,
      );
    },
    outgoingInvites() {
      return (this.audio.snapshot?.whispers?.invites || []).filter(
        (invite) => invite.from === this.identity,
      );
    },
    whisperTargets() {
      if (
        !this.own?.inCircle ||
        this.snapshot?.night ||
        this.whispering.includes(this.identity) ||
        this.incomingInvites.length ||
        this.outgoingInvites.length
      )
        return [];
      return this.participants.filter(
        (person) =>
          person.id !== this.identity &&
          person.inCircle &&
          !this.whispering.includes(person.id) &&
          Math.hypot(person.x - this.own.x, person.y - this.own.y) <=
            WORLD.entryRadius,
      );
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
      this.selectedWakeIds = this.selectedWakeIds.filter((id) =>
        value?.participants.some((person) => person.id === id),
      );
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
    wake(playerIds) {
      this.$store.commit("spatial/setError", "");
      this.$store.commit("spatial/wake", {
        epoch: this.snapshot.epoch,
        playerIds: [...playerIds],
      });
    },
    canInvite(id) {
      return Boolean(
        this.audioEnabled &&
        this.audio.joined &&
        this.whisperTargets.some((person) => person.id === id),
      );
    },
    inviteAvatar(id) {
      if (this.canInvite(id)) this.whisper("whisperInvite", { targetId: id });
    },
    participantName(id) {
      return (
        this.participants.find((person) => person.id === id)?.name ||
        "A participant"
      );
    },
    async whisper(method, params) {
      try {
        await this.$store.dispatch("audio/command", { method, params });
      } catch (error) {
        this.$store.commit("audio/update", {
          error: `Whisper failed: ${error.message}`,
        });
      }
    },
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
  &.whisper-eligible {
    pointer-events: auto;
    cursor: pointer;
    &:focus-visible {
      outline: 2px solid #e5dbaf;
      outline-offset: 4px;
    }
  }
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
