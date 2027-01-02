import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import { H5_DEV_HOST, H5_DEV_PORT } from "../../config/h5-preview";
import { createVenueEngineAliases } from "../../config/local-sdk-alias.mjs";

function devBundleRelayPlugin(): Plugin {
  const bundles = new Map<string, string>();
  const byContent = new Map<string, string>();
  return {
    name: "ep-dev-bundle-relay",
    configureServer(server) {
      server.middlewares.use("/__bundle", (req, res) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method === "GET") {
          const url = new URL(req.url || "/", "http://localhost");
          const id = url.searchParams.get("id") || "";
          const bundle = bundles.get(id);
          res.setHeader("Content-Type", "application/json");
          if (!bundle) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: "Not found" }));
            return;
          }
          res.end(JSON.stringify({ bundle }));
          return;
        }
        if (req.method === "POST") {
          const chunks: Buffer[] = [];
          req.on("data", (c) => chunks.push(c));
          req.on("end", () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              const bundle = typeof body?.bundle === "string" ? body.bundle : "";
              if (!bundle) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Missing bundle" }));
                return;
              }
              let id = byContent.get(bundle);
              if (!id) {
                id = Math.random().toString(36).slice(2, 8);
                bundles.set(id, bundle);
                byContent.set(bundle, id);
              }
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ id }));
            } catch {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Invalid JSON" }));
            }
          });
          return;
        }
        res.statusCode = 405;
        res.end();
      });
    },
  };
}

const localSdk =
  process.env.VITE_LOCAL_VENUE_ENGINE === "1"
    ? resolve(__dirname, "../../../venue-engine/packages/venue-engine/dist")
    : undefined;

export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [vue(), devBundleRelayPlugin()],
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
    modulePreload: {
      /**
       * 首屏入口禁止预加载 PixiJS 渲染引擎 chunk，确保仅进入选座页时按需下载。
       *
       * @param _filename 入口文件名
       * @param deps 候选预加载依赖列表
       * @returns 过滤后的预加载依赖列表
       */
      resolveDependencies(_filename: string, deps: string[]) {
        return deps.filter((dep) => !dep.includes("vendor-pixi"));
      },
    },
    rollupOptions: {
      output: {
        /**
         * 将重型三方依赖拆分为独立可缓存 chunk，确保详情页与票夹不加载渲染引擎。
         *
         * @param id 模块绝对路径
         * @returns 目标 chunk 名称
         */
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/vant/") || id.includes("@vant/")) return "vendor-vant";
          if (
            id.includes("/vue/") ||
            id.includes("@vue/") ||
            id.includes("vue-router") ||
            id.includes("pinia")
          ) {
            return "vendor-vue";
          }
        },
      },
    },
  },
});
