import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { H5_DEV_PORT } from "../../config/h5-preview";
import {
  createVenueEngineAliases,
  createVenueSeatingAliases,
} from "../../config/local-sdk-alias.mjs";

/**
 * 探测当前开发机的首选局域网 IPv4 地址（跳过回环与 198.18.* 虚拟代理网段）。
 */
function detectLanIpv4(): string | null {
  const candidates: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family !== "IPv4" || info.internal) continue;
      if (info.address.startsWith("198.18.")) continue;
      candidates.push(info.address);
    }
  }
  return (
    candidates.find((ip) => ip.startsWith("192.168.")) ??
    candidates.find((ip) => ip.startsWith("10.")) ??
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) ??
    candidates[0] ??
    null
  );
}

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;
const localSeatingSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-seating/dist")
    : undefined;

export default ({ command }: { command: string }) => {
  const devLanIp = command === "serve" ? detectLanIpv4() : null;
  const devH5Origin = devLanIp ? `http://${devLanIp}:${H5_DEV_PORT}` : "";
  return {
  base: process.env.VITE_BASE || "/",
  plugins: [vue()],
  define: {
    __EP_DEV_H5_ORIGIN__: JSON.stringify(devH5Origin),
  },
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
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return;
          if (id.includes("pixi.js")) return "vendor-pixi";
          if (id.includes("element-plus")) return "vendor-element-plus";
          if (id.includes("/vue/") || id.includes("@vue/")) return "vendor-vue";
        },
      },
    },
  },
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
};
