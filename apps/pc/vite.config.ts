import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import {
  createVenueEngineAliases,
  createVenueSeatingAliases,
} from "../../config/local-sdk-alias.mjs";

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;
const localSeatingSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-seating/dist")
    : undefined;

export default {
  plugins: [vue()],
  resolve: {
    dedupe: ["pixi.js"],
    ...(localSdk && localSeatingSdk
      ? {
          alias: [
            ...createVenueEngineAliases(localSdk),
            ...createVenueSeatingAliases(localSeatingSdk),
          ],
        }
      : {}),
  },
  ...(localSdk
    ? {
        optimizeDeps: {
          exclude: ["@itagan/venue-engine", "@itagan/venue-seating"],
        },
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
