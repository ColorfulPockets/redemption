<template>
  <section class="spatial-room" aria-label="Spatial game room">
    <header>
      <h2>Spatial Room</h2>
      <p>
        {{
          audioEnabled
            ? "Placeholder map and avatars"
            : "Placeholder map and avatars · No audio"
        }}
      </p>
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
    <p role="status" v-if="session.sessionId && !spatial.connected">
      Connecting — movement paused.
    </p>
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
    <template
      v-if="
        !snapshot?.night ||
        (audioEnabled && (snapshot.awake || identity === 'host'))
      "
    >
      <p class="spatial-status" role="status">
        {{ participants.length }}/21 in the room.
        {{
          snapshot?.nominations
            ? "Nomination phase — movement is locked."
            : snapshot?.night
              ? "Night — movement is disabled. Only the active wake group can hear each other."
              : own
                ? "Move with WASD or arrow keys."
                : "Host or join a session and claim a Logbook seat."
        }}
        <span v-if="paused && own">Movement paused.</span>
      </p>
      <div
        class="spatial-map"
        ref="map"
        tabindex="0"
        aria-label="Placeholder spatial map. WASD or arrows to move."
        @pointerdown="focusMap"
      >
        <div class="spatial-world" :style="worldStyle">
          <div class="spatial-circle" :style="circleStyle">
            <TownSquare
              :embedded="true"
              v-show="!snapshot?.night || identity === 'host'"
            />
            <Intro v-if="!players.length" />
            <span class="circle-label">Central Circle · Placeholder</span>
          </div>
          <div
            v-if="own && !snapshot?.night"
            class="personal-radius"
            :style="radiusStyle"
          ></div>
          <div
            v-for="person in visibleParticipants"
            :key="person.id"
            class="spatial-avatar"
            :class="{
              own: person.id === identity,
              nearby: !snapshot?.night && nearby[person.id],
              keeper: person.keeper,
              'whisper-eligible': canInvite(person.id),
              'chat-eligible': canCall(person.id),
              'logbook-editing': spatial.editing,
            }"
            :style="avatarStyle(person)"
            :aria-label="`${person.name}${person.keeper ? ', Keeper' : ''}${
              person.inCircle ? ', central circle' : ''
            }${speaking[person.id] ? ', Speaking' : ''}${
              whispering.includes(person.id) ? ', Whispering' : ''
            }${canInvite(person.id) ? ', Invite to whisper' : ''}${canCall(person.id) ? ', Call to chat' : ''}`"
            :role="
              canInvite(person.id) || canCall(person.id) ? 'button' : undefined
            "
            :tabindex="
              canInvite(person.id) || canCall(person.id) ? 0 : undefined
            "
            @click.stop="inviteAvatar(person.id)"
            @keydown.enter.stop.prevent="inviteAvatar(person.id)"
            @keydown.space.stop.prevent="inviteAvatar(person.id)"
          >
            <span class="avatar-placeholder" aria-hidden="true">{{
              person.keeper ? "K" : person.name.slice(0, 1).toUpperCase()
            }}</span>
            <strong>{{ person.name }}</strong>
            <span v-if="person.chatCall" class="chat-bubble" role="status">
              ! {{ participantName(person.chatCall.targetId) }}
            </span>
            <small v-if="speaking[person.id]" class="audio-badge"
              >Speaking</small
            >
            <small v-if="whispering.includes(person.id)" class="audio-badge"
              >Whispering</small
            >
            <small>{{
              snapshot?.night
                ? "Awake"
                : person.inCircle
                  ? "In circle"
                  : nearby[person.id]
                    ? "Nearby"
                    : "Distant"
            }}</small>
          </div>
        </div>
      </div>
      <div class="movement-controls" aria-label="Touch movement controls">
        <button
          v-for="(key, label) in {
            Up: 'arrowup',
            Left: 'arrowleft',
            Down: 'arrowdown',
            Right: 'arrowright',
          }"
          :key="key"
          :aria-label="`Move ${label.toLowerCase()}`"
          :disabled="movementLocked"
          @pointerdown.prevent="touchStart(key, $event)"
          @pointerup="keys.delete(key)"
          @pointercancel="keys.delete(key)"
          @lostpointercapture="keys.delete(key)"
          @keydown.enter.prevent="touchStep(key)"
          @keydown.space.prevent="touchStep(key)"
        >
          {{ label }}
        </button>
      </div>
      <details class="room-info" open>
        <summary>Town &amp; Fates</summary>
        <TownInfo v-if="players.length" />
      </details>
      <details class="chat-controls">
        <summary>Find someone to chat</summary>
        <button
          v-for="person in participants.filter((person) => canCall(person.id))"
          :key="person.id"
          @click="inviteAvatar(person.id)"
        >
          Call {{ person.name }} to chat
        </button>
        <button v-if="own?.chatCall" @click="call(null)">
          Clear chat call
        </button>
      </details>
      <section
        v-if="audioEnabled && audio.joined && !snapshot?.night"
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
        WASD/arrows or touch buttons move. Covering dialogs, lost focus, night
        and nominations pause movement; small menus do not.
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
import TownSquare from "./TownSquare";
import TownInfo from "./TownInfo";
import Intro from "./Intro";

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
const textInput =
  "textarea, select, input:not([type='checkbox']):not([type='radio']):not([type='button']), [contenteditable='true']";

export default {
  components: { AudioControls, TownSquare, TownInfo, Intro },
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
    viewport: { width: 800, height: 600 },
    observer: null,
    stepTimer: null,
  }),
  computed: {
    ...mapState(["spatial", "session", "modals", "logbook"]),
    ...mapState("players", ["players"]),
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
        this.snapshot?.nominations ||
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
    movementLocked() {
      return (
        !this.spatial.connected ||
        !this.own ||
        this.snapshot?.night ||
        this.snapshot?.nominations ||
        this.session.nomination ||
        Object.values(this.modals).some(Boolean) ||
        document.hidden
      );
    },
    paused() {
      return this.movementLocked || !this.focused;
    },
    scale() {
      return Math.min(this.viewport.width, this.viewport.height) / 440;
    },
    camera() {
      return this.snapshot?.nominations || !this.own
        ? WORLD.circle
        : this.rendered[this.identity] || this.own;
    },
    worldStyle() {
      return {
        width: `${WORLD.width * this.scale}px`,
        height: `${WORLD.height * this.scale}px`,
        left: `${this.viewport.width / 2 - this.camera.x * this.scale}px`,
        top: `${this.viewport.height / 2 - this.camera.y * this.scale}px`,
      };
    },
    circleStyle() {
      return {
        left: `${((WORLD.circle.x - WORLD.circle.radius) / WORLD.width) * 100}%`,
        top: `${((WORLD.circle.y - WORLD.circle.radius) / WORLD.height) * 100}%`,
        width: `${((WORLD.circle.radius * 2) / WORLD.width) * 100}%`,
        height: `${((WORLD.circle.radius * 2) / WORLD.height) * 100}%`,
      };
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
      this.$nextTick(this.measure);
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
    window.addEventListener("keydown", this.keydown);
    window.addEventListener("keyup", this.keyup);
    document.addEventListener("focusin", this.inputFocus);
    this.observer = new ResizeObserver(this.measure);
    this.$nextTick(this.measure);
    this.frame = requestAnimationFrame(this.animate);
    this.$nextTick(() => this.$refs.map?.focus());
  },
  beforeDestroy() {
    cancelAnimationFrame(this.frame);
    window.removeEventListener("blur", this.clearKeys);
    window.removeEventListener("focus", this.restoreFocus);
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("keydown", this.keydown);
    window.removeEventListener("keyup", this.keyup);
    document.removeEventListener("focusin", this.inputFocus);
    this.observer.disconnect();
    clearTimeout(this.stepTimer);
  },
  methods: {
    measure() {
      const map = this.$refs.map;
      if (map) {
        this.observer.observe(map);
        this.viewport = { width: map.clientWidth, height: map.clientHeight };
      }
    },
    inputFocus(event) {
      if (event.target.closest(textInput)) this.keys.clear();
    },
    focusMap(event) {
      if (!event.target.closest("button, input, select, .player, .reminder"))
        this.$refs.map.focus();
      this.focused = true;
    },
    canCall(id) {
      const target = this.participants.find((person) => person.id === id);
      return Boolean(
        this.own &&
        target &&
        id !== this.identity &&
        !this.snapshot?.night &&
        !this.snapshot?.nominations &&
        Math.hypot(target.x - this.own.x, target.y - this.own.y) >=
          WORLD.radius,
      );
    },
    call(targetId) {
      this.$store.commit("spatial/command", {
        command: "spatialChatCall",
        params: { targetId, epoch: this.snapshot.epoch },
      });
    },
    touchStart(key, event) {
      if (this.movementLocked) return;
      event.target.setPointerCapture(event.pointerId);
      this.focused = true;
      this.keys.add(key);
    },
    touchStep(key) {
      if (this.movementLocked) return;
      this.focused = true;
      this.keys.add(key);
      clearTimeout(this.stepTimer);
      this.stepTimer = setTimeout(() => this.keys.clear(), 150);
    },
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
      else if (this.canCall(id)) this.call(id);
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
      this.focused = document.hasFocus();
    },
    keydown(event) {
      if (event.target.closest(textInput)) return;
      if (
        !directions[event.key.toLowerCase()] ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      if (this.movementLocked) return;
      this.focused = true;
      event.preventDefault();
      event.stopPropagation();
      if (!this.paused) this.keys.add(event.key.toLowerCase());
    },
    keyup(event) {
      if (event.target.closest(textInput)) return;
      if (!directions[event.key.toLowerCase()]) return;
      this.keys.delete(event.key.toLowerCase());
      if (!this.session.nomination) {
        event.preventDefault();
        event.stopPropagation();
      }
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
        if (
          !this.rendered[person.id] ||
          Math.abs(position.x - previous.x) > 0.01 ||
          Math.abs(position.y - previous.y) > 0.01
        )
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
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: clip;
  padding: 52px 12px 8px;
  background: rgba(28, 20, 33, 0.94);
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
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: clip;
  outline-offset: -3px;
}
.spatial-world {
  position: absolute;
  background: #39313c;
  background-image:
    linear-gradient(#ffffff08 1px, transparent 1px),
    linear-gradient(90deg, #ffffff08 1px, transparent 1px);
  background-size: 5% 7.14%;
  border: 1px solid #b9b6ac;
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
  .circle-label {
    position: absolute;
    left: 50%;
    top: -25px;
    transform: translateX(-50%);
    display: block;
    margin-top: 15px;
    color: #e5dbaf;
  }
  :deep(.intro) {
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 85%;
    font-size: 16px;
  }
}
.spatial-room > header,
.spatial-status,
.spatial-hint,
.spatial-error,
.spatial-room > p,
.spatial-room > .whisper-controls,
.spatial-room > .audio-controls {
  z-index: 40;
  pointer-events: auto;
}
.spatial-room > header {
  position: absolute;
  left: 12px;
  top: 8px;
  font-size: 65%;
}
.spatial-status {
  position: absolute;
  bottom: 45px;
  left: 12px;
  max-width: 50%;
}
.spatial-hint {
  position: absolute;
  bottom: 4px;
  left: 12px;
  max-width: 45%;
}
.spatial-room > .audio-controls,
.spatial-room > .whisper-controls {
  position: absolute;
  right: 12px;
  bottom: 85px;
  width: min(260px, 40vw);
  max-height: 30vh;
  overflow: auto;
  background: #211d24e6;
  padding: 8px;
  font-size: 80%;
}
.spatial-room > .whisper-controls {
  bottom: auto;
  top: 70px;
}
.movement-controls {
  position: absolute;
  bottom: 12px;
  right: 12px;
  z-index: 45;
  touch-action: none;
}
.room-info {
  position: absolute;
  top: 75px;
  left: 12px;
  z-index: 40;
  max-width: min(260px, 35vw);
  background: #211d24df;
  font-size: 70%;
}
.room-info :deep(.info) {
  position: relative;
  width: 100%;
  height: auto;
  padding: 8px;
  font-size: 14px;
}
.chat-controls {
  position: absolute;
  bottom: 110px;
  left: 12px;
  z-index: 45;
  background: #211d24df;
  max-width: 40vw;
}
.chat-bubble {
  position: absolute;
  bottom: 105%;
  border-radius: 8px;
  padding: 3px 8px;
  background: #f1e6c8;
  color: #211d24;
  white-space: nowrap;
}
.spatial-avatar {
  z-index: 35;
  font-size: 14px;
}
.spatial-avatar.chat-eligible,
.spatial-avatar.whisper-eligible {
  pointer-events: auto;
  cursor: pointer;
}
.spatial-avatar.logbook-editing {
  pointer-events: none;
}
.sleeping-screen {
  position: absolute;
  top: 45%;
  left: 20%;
  width: 60%;
  padding: 30px;
  background: #211d24;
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
