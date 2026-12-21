import { resolve } from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { H5_DEV_HOST, H5_DEV_PORT } from "../../config/h5-preview";

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;

export default defineConfig({
  plugins: [vue()],
  ...(localSdk
    ? {
        resolve: {
          alias: [
            { find: "@itagan/venue-engine/core", replacement: resolve(localSdk, "core.js") },
            { find: "@itagan/venue-engine/editor", replacement: resolve(localSdk, "editor.js") },
            { find: "@itagan/venue-engine/profiles", replacement: resolve(localSdk, "profiles.js") },
            { find: "@itagan/venue-engine/viewer", replacement: resolve(localSdk, "viewer.js") },
            { find: "@itagan/venue-engine/objects", replacement: resolve(localSdk, "objects.js") },
            { find: "@itagan/venue-engine/geometry", replacement: resolve(localSdk, "geometry.js") },
            { find: "@itagan/venue-engine/layout", replacement: resolve(localSdk, "layout.js") },
            { find: "@itagan/venue-engine/interaction", replacement: resolve(localSdk, "interaction.js") },
            { find: "@itagan/venue-engine/scene", replacement: resolve(localSdk, "scene.js") },
            { find: "@itagan/venue-engine/seating", replacement: resolve(localSdk, "seating.js") },
            { find: "@itagan/venue-engine/space", replacement: resolve(localSdk, "space.js") },
            { find: "@itagan/venue-engine", replacement: resolve(localSdk, "index.js") },
          ],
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
