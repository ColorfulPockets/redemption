import { markRaw } from "vue";
import { AudioClient } from "../../audio/client";

let client;

export function getAudioClient(store) {
  if (!client) {
    client = markRaw(
      new AudioClient({
        commit: store.commit.bind(store),
        update: (value) => store.commit("audio/update", value),
      }),
    );
  }
  return client;
}

export default {
  namespaced: true,
  state: () => ({
    available:
      process.env.VUE_APP_SPATIAL_ENABLED === "true" &&
      process.env.VUE_APP_AUDIO_ENABLED === "true",
    connected: false,
    joined: false,
    muted: true,
    listenOnly: false,
    inputLevel: 0,
    playbackBlocked: false,
    speaking: {},
    status: "",
    error: "",
    snapshot: null,
  }),
  mutations: {
    request() {},
    update(state, value) {
      Object.assign(state, value);
    },
    setResponse(state, value) {
      if (state.available) client?.response(value);
    },
    setState(state, value) {
      if (!state.available) return;
      state.snapshot = value;
      client?.state(value);
    },
    setConnected(state, value) {
      state.connected = value;
      if (!value) {
        state.snapshot = null;
        if (client?.intent) {
          client.cleanup({ preserveIntent: true });
          state.status =
            "Audio disconnected. Rejoining listen-only when connected.";
        }
      }
    },
  },
  actions: {
    join({ rootState }, options) {
      if (!rootState.audio.available || !rootState.audio.connected) return;
      return getAudioClient(this).join(options);
    },
    leave() {
      client?.leave();
    },
    setMuted(context, value) {
      return client?.setMuted(value);
    },
    command(context, { method, params }) {
      return client?.request(method, params);
    },
  },
};
