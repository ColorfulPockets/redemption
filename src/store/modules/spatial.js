export default {
  namespaced: true,
  state: () => ({
    available: process.env.VUE_APP_SPATIAL_ENABLED === "true",
    open: false,
    connected: false,
    snapshot: null,
    error: "",
    editing: false,
    dismissedRecall: null,
  }),
  mutations: {
    setOpen(state, value) {
      state.open = value;
      state.error = "";
    },
    setConnected(state, value) {
      state.connected = value;
      if (!value) state.snapshot = null;
    },
    setSnapshot(state, value) {
      if (state.snapshot && value.revision <= state.snapshot.revision) return;
      state.snapshot = value;
    },
    setError(state, value) {
      state.error = value;
    },
    move() {},
    wake() {},
    command() {},
    setEditing(state, value) {
      state.editing = value;
    },
    dismissRecall(state, value) {
      state.dismissedRecall = value;
    },
  },
};
