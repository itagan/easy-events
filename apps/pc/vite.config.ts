import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { createVenueEngineAliases } from "../../config/local-sdk-alias.mjs";

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;

export default {
  plugins: [vue()],
  resolve: {
    dedupe: ["pixi.js"],
    ...(localSdk
      ? {
          alias: createVenueEngineAliases(localSdk),
        }
      : {}),
  },
  ...(localSdk
    ? {
        optimizeDeps: { exclude: ["@itagan/venue-engine"] },
      }
    : {}),
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
  },
};
