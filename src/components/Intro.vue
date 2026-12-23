<template>
  <div class="intro">
    <img
      src="../assets/placeholders/app-icon.svg"
      alt="App icon placeholder"
      class="logo"
    />
    <div>
      Welcome to <b>Redemption of Fell Harbor</b>. Please add more players
      through the
      <span class="button" @click="toggleMenu">
        <font-awesome-icon icon="cog" /> Menu
      </span>
      on the top right
      <template v-if="!spatial.available">or by pressing <b>[A]</b></template
      >. You can also join a game session by pressing <b>[J]</b>.<br />
      <div class="footer">
        Artwork marked PLACEHOLDER is temporary and should be replaced with
        Redemption of Fell Harbor assets.
      </div>
    </div>
  </div>
</template>

<script>
import { mapMutations, mapState } from "vuex";

export default {
  computed: mapState(["spatial"]),
  methods: mapMutations(["toggleMenu"]),
};
</script>

<style scoped lang="scss">
.intro {
  text-align: center;
  width: 50%;
  font-size: 120%;
  position: absolute;
  padding: 10px;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 10px;
  z-index: 3;
  display: flex;
  justify-content: center;
  a {
    color: white;
  }
  a.redirect {
    display: block;
    text-decoration: none;
    position: absolute;
    top: 100%;
    margin-top: 2vh;
    padding: 10px;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    border-radius: 10px;

    &:hover {
      color: red;
    }
    img {
      width: 120px;
      display: block;
      margin: auto auto 1vh;
    }
  }

  img.logo {
    position: absolute;
    bottom: 100%;
    width: 25vh;
    margin-bottom: 2vh;
    max-width: 192px;
    border-radius: 50%;
    box-shadow: 0 0 10px black;
    border: 3px solid black;
  }

  .footer {
    font-size: 60%;
    opacity: 0.75;
  }
}
</style>
