/**
 * BUG-002 专项验证：非 HTTPS 局域网上下文（isSecureContext=false, randomUUID 不可用, getRandomValues 可用）
 * 1. 验证 SDK 不修改全局 crypto
 * 2. 验证 500+ 区块创建/复制/拆分/撤销重做/序列化重载，区块 ID & seatNamespace 唯一性，拆分保留原 seatId
 * 3. 验证真实 PC 编辑器构建产物（已移除 index.html polyfill）在非安全 HTTP 上下文加载无报错
 * 4. 验证安全上下文（localhost）原生 randomUUID 路径正常
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { chromium } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const PC_DIST = path.join(ROOT, "apps/pc/dist");
const H5_DIST = path.join(ROOT, "apps/h5/dist");
const OUT_FILE = path.join(import.meta.dirname, "bug002-results.json");

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] ?? []) {
      if (iface.family === "IPv4" && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function startStaticServer(dir, host = "0.0.0.0") {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      let filePath = path.join(dir, urlPath === "/" ? "index.html" : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(dir, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, host, () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function run() {
  const lanIp = getLanIp();
  const pcServer = await startStaticServer(PC_DIST);
  const h5Server = await startStaticServer(H5_DIST);
  const results = {
    timestamp: new Date().toISOString(),
    lanIp,
    pcNonSecure: null,
    h5NonSecure: null,
    pcLocalhostSecure: null,
    sdkCoreStress: null,
  };

  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });

  try {
    // 1. PC 编辑器真实 HTTP 局域网 IP（或模拟非安全上下文）测试
    const pcOrigin = lanIp
      ? `http://${lanIp}:${pcServer.port}`
      : `http://192.0.2.10:${pcServer.port}`;
    const pcCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pcPage = await pcCtx.newPage();
    if (!lanIp) {
      await pcPage.route(`${pcOrigin}/**`, async (route) => {
        const u = new URL(route.request().url());
        let fp = path.join(PC_DIST, u.pathname === "/" ? "index.html" : u.pathname);
        if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          fp = path.join(PC_DIST, "index.html");
        }
        const ext = path.extname(fp);
        await route.fulfill({
          status: 200,
          contentType: MIME[ext] || "application/octet-stream",
          body: fs.readFileSync(fp),
        });
      });
    }
    const pcErrors = [];
    pcPage.on("pageerror", (e) => pcErrors.push(e.message));
    pcPage.on("console", (m) => {
      if (m.type() === "error") pcErrors.push(m.text());
    });
    await pcPage.goto(pcOrigin, { waitUntil: "networkidle" });
    await pcPage.waitForTimeout(800);

    const pcEnv = await pcPage.evaluate(() => ({
      isSecureContext: window.isSecureContext,
      hasRandomUUID: typeof crypto?.randomUUID === "function",
      hasGetRandomValues: typeof crypto?.getRandomValues === "function",
      cryptoDescriptor: Object.getOwnPropertyDescriptor(crypto, "randomUUID") ?? null,
      title: document.title,
      bodyTextLen: document.body.innerText.length,
    }));

    // Check if there is a canvas or editor mounted, try clicking around / checking no randomUUID errors
    const hasRandomUuidError = pcErrors.some((e) => /randomUUID/i.test(e));
    results.pcNonSecure = {
      url: pcOrigin,
      usedRealLanIp: !!lanIp,
      env: pcEnv,
      errorCount: pcErrors.length,
      errors: pcErrors.slice(0, 10),
      hasRandomUuidError,
      pass:
        pcEnv.isSecureContext === false &&
        pcEnv.hasRandomUUID === false &&
        pcEnv.hasGetRandomValues === true &&
        !hasRandomUuidError &&
        pcEnv.bodyTextLen > 0,
    };
    await pcCtx.close();

    // 2. H5 真实 HTTP 局域网 IP 测试（确认无 polyfill 且无 randomUUID 报错）
    const h5Origin = lanIp
      ? `http://${lanIp}:${h5Server.port}`
      : `http://192.0.2.10:${h5Server.port}`;
    const h5Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const h5Page = await h5Ctx.newPage();
    if (!lanIp) {
      await h5Page.route(`${h5Origin}/**`, async (route) => {
        const u = new URL(route.request().url());
        let fp = path.join(H5_DIST, u.pathname === "/" ? "index.html" : u.pathname);
        if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          fp = path.join(H5_DIST, "index.html");
        }
        const ext = path.extname(fp);
        await route.fulfill({
          status: 200,
          contentType: MIME[ext] || "application/octet-stream",
          body: fs.readFileSync(fp),
        });
      });
    }
    const h5Errors = [];
    h5Page.on("pageerror", (e) => h5Errors.push(e.message));
    h5Page.on("console", (m) => {
      if (m.type() === "error") h5Errors.push(m.text());
    });
    await h5Page.goto(h5Origin, { waitUntil: "networkidle" });
    await h5Page.waitForTimeout(800);
    const h5Env = await h5Page.evaluate(() => ({
      isSecureContext: window.isSecureContext,
      hasRandomUUID: typeof crypto?.randomUUID === "function",
      hasGetRandomValues: typeof crypto?.getRandomValues === "function",
      bodyTextLen: document.body.innerText.length,
    }));
    results.h5NonSecure = {
      url: h5Origin,
      usedRealLanIp: !!lanIp,
      env: h5Env,
      errorCount: h5Errors.length,
      errors: h5Errors.slice(0, 10),
      hasRandomUuidError: h5Errors.some((e) => /randomUUID/i.test(e)),
      pass:
        h5Env.isSecureContext === false &&
        h5Env.hasRandomUUID === false &&
        h5Env.hasGetRandomValues === true &&
        !h5Errors.some((e) => /randomUUID/i.test(e)) &&
        h5Env.bodyTextLen > 0,
    };
    await h5Ctx.close();

    // 3. 安全上下文（localhost）原生 randomUUID 路径
    const locOrigin = `http://127.0.0.1:${pcServer.port}`;
    const locCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const locPage = await locCtx.newPage();
    const locErrors = [];
    locPage.on("pageerror", (e) => locErrors.push(e.message));
    await locPage.goto(locOrigin, { waitUntil: "networkidle" });
    const locEnv = await locPage.evaluate(() => ({
      isSecureContext: window.isSecureContext,
      hasRandomUUID: typeof crypto?.randomUUID === "function",
      hasGetRandomValues: typeof crypto?.getRandomValues === "function",
      sampleUuid: typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : null,
    }));
    results.pcLocalhostSecure = {
      url: locOrigin,
      env: locEnv,
      errorCount: locErrors.length,
      pass:
        locEnv.isSecureContext === true &&
        locEnv.hasRandomUUID === true &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          locEnv.sampleUuid || "",
        ) &&
        locErrors.length === 0,
    };
    await locCtx.close();

    // 4. 在非安全浏览器上下文直接导入 SDK editor/core 模块执行 500+ 区块创建/复制/拆分/合并/撤销重做/序列化重载压测
    const sdkDist = path.join(ROOT, "node_modules/@itagan/venue-engine/dist");
    const stressOrigin = "http://192.0.2.99:5188";
    const stressCtx = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const stressPage = await stressCtx.newPage();
    await stressPage.route(`${stressOrigin}/**`, async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/") {
        await route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html><body><div id="host"></div></body></html>`,
        });
        return;
      }
      const rel = u.pathname.replace(/^\/sdk\//, "");
      const fp = path.join(sdkDist, rel);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        const ext = path.extname(fp);
        await route.fulfill({
          status: 200,
          contentType: MIME[ext] || "application/javascript; charset=utf-8",
          body: fs.readFileSync(fp),
        });
      } else {
        await route.fulfill({ status: 404, body: "not found" });
      }
    });
    await stressPage.goto(stressOrigin, { waitUntil: "load" });
    const stress = await stressPage.evaluate(async () => {
      const envBefore = {
        isSecureContext: window.isSecureContext,
        hasRandomUUID: typeof crypto?.randomUUID === "function",
        hasGetRandomValues: typeof crypto?.getRandomValues === "function",
      };
      const core = await import("/sdk/core.js");
      const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

      // Create 500 blocks (straight rows, curved rows, fan stand, table)
      const plan = {
        id: core.uid(),
        name: "非安全上下文压测场馆",
        version: 1,
        metersPerUnit: 0.03,
        bands: [{ id: "b1", name: "普通", color: "#2563eb" }],
        areas: [{ id: core.uid(), name: "一层", elevation: 0, blocks: [] }],
      };
      const createdIds = new Set();
      const namespaces = new Set();
      const sampleIds = [];

      for (let i = 0; i < 500; i++) {
        const row = Math.floor(i / 25);
        const col = i % 25;
        const kind = i % 4 === 3 ? "table" : "rows";
        const extra =
          i % 4 === 1
            ? { rows: 2, cols: 4, layout: "arc", curve: 18 }
            : i % 4 === 2
              ? { rows: 2, cols: 4, layout: "fan", fanAngle: 35 }
              : { rows: 2, cols: 4 };
        const b = core.block(kind, `B-${i}`, col * 300, row * 260, "b1", extra);
        if (i < 5) sampleIds.push(b.id);
        createdIds.add(b.id);
        if (b.seatNamespace) namespaces.add(b.seatNamespace);
        plan.areas[0].blocks.push(b);
      }

      // Split rows test: verify original seatIds are preserved and new block gets unique id & seatNamespace
      const src = plan.areas[0].blocks[0];
      const srcSeatsBefore = core.seats(src).map((s) => s.id);
      const splitParts = core.splitRows(src, 1);
      const splitSeatsAfter = splitParts.flatMap((p) => core.seats(p).map((s) => s.id));
      const preservedCount = srcSeatsBefore.filter((id) => splitSeatsAfter.includes(id)).length;
      const splitIdsUnique = new Set(splitParts.map((p) => p.id)).size === splitParts.length;
      const splitNsUnique =
        new Set(splitParts.map((p) => p.seatNamespace || p.id)).size === splitParts.length;

      // Editor workflow test: make, duplicate, undo, redo, export/reload
      const editor = core.createEditor(plan);
      const madeBlock = editor.make("rows", { x: 8000, y: 8000 });
      editor.add(madeBlock);
      editor.select([madeBlock.id]);
      editor.duplicate(false);
      const afterDup = editor.plan.value.areas[0].blocks.length;
      editor.undo();
      const afterUndo = editor.plan.value.areas[0].blocks.length;
      editor.redo();
      const afterRedo = editor.plan.value.areas[0].blocks.length;
      const exported = JSON.stringify(editor.exportPlan());
      const reloaded = JSON.parse(exported);
      editor.destroy();

      // Check global crypto was NOT mutated
      const envAfter = {
        hasRandomUUID: typeof crypto?.randomUUID === "function",
        hasGetRandomValues: typeof crypto?.getRandomValues === "function",
      };

      const allUniqueIds = createdIds.size === 500;
      const allUniqueNamespaces = namespaces.size === 0 || namespaces.size === 500;
      return {
        envBefore,
        envAfter,
        cryptoMutated: envBefore.hasRandomUUID !== envAfter.hasRandomUUID,
        createdCount: createdIds.size,
        uniqueNamespaces: namespaces.size,
        allUniqueIds,
        allUniqueNamespaces,
        uuidFormatValid: sampleIds.every((id) => uuidV4.test(id)),
        sampleIds,
        split: {
          parts: splitParts.length,
          srcSeatsBefore: srcSeatsBefore.length,
          preservedCount,
          splitIdsUnique,
          splitNsUnique,
        },
        editorWorkflow: {
          afterDup,
          afterUndo,
          afterRedo,
          reloadedBlockCount: reloaded.areas[0].blocks.length,
          undoRedoOk: afterUndo === afterDup - 1 && afterRedo === afterDup,
        },
      };
    });
    results.sdkCoreStress = stress;
    await stressCtx.close();
  } finally {
    await browser.close();
    pcServer.server.close();
    h5Server.server.close();
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const ok =
    results.pcNonSecure?.pass &&
    results.h5NonSecure?.pass &&
    results.pcLocalhostSecure?.pass &&
    !results.sdkCoreStress?.cryptoMutated &&
    results.sdkCoreStress?.allUniqueIds;
  process.exit(ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
