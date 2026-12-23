const js = require("@eslint/js");
const vue = require("eslint-plugin-vue");
const prettier = require("eslint-plugin-prettier/recommended");

module.exports = [
  {
    ignores: ["dist/**", "node_modules/**", "server/media-prototype/**"],
  },
  js.configs.recommended,
  ...vue.configs["flat/vue2-essential"],
  prettier,
  {
    files: ["**/*.{js,cjs,mjs,vue}"],
    rules: {
      "no-undef": "off",
      "no-unused-vars": ["error", { caughtErrors: "none" }],
      "vue/multi-word-component-names": "off",
      "vue/no-reserved-component-names": "off",
    },
  },
];
