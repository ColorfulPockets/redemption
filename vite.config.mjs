import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VUE_APP_");
  return {
    plugins: [
      vue({
        template: {
          compilerOptions: {
            compatConfig: { MODE: 2 },
          },
        },
      }),
    ],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        vue: "@vue/compat",
      },
      extensions: [".mjs", ".js", ".ts", ".jsx", ".tsx", ".json", ".vue"],
    },
    define: {
      "process.env.VUE_APP_SPATIAL_ENABLED": JSON.stringify(
        env.VUE_APP_SPATIAL_ENABLED || "false",
      ),
      "process.env.VUE_APP_AUDIO_ENABLED": JSON.stringify(
        env.VUE_APP_AUDIO_ENABLED || "false",
      ),
    },
    build: {
      assetsInlineLimit: 0,
    },
  };
});
