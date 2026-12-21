import { resolve } from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { H5_DEV_HOST, H5_DEV_PORT } from "../../config/h5-preview";
import { createVenueEngineAliases } from "../../config/local-sdk-alias.mjs";

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;

export default defineConfig({
  plugins: [vue()],
  ...(localSdk
    ? {
        resolve: {
          alias: createVenueEngineAliases(localSdk),
        },
        optimizeDeps: { exclude: ["@itagan/venue-engine"] },
      }
    : {}),
  server: {
    host: H5_DEV_HOST,
    port: H5_DEV_PORT,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
