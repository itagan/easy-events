import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright";

const cwd = realpathSync(mkdtempSync(join(tmpdir(), "venue-sdk-")));
let browser, server;
try {
  const [pack] = JSON.parse(
    execFileSync(
      "npm",
      [
        "pack",
        "--json",
        "--ignore-scripts",
        "--offline",
        "--pack-destination",
        cwd,
      ],
      { cwd: resolve("packages/venue-sdk"), encoding: "utf8" },
    ),
  );
  assert.ok(
    pack.files.every(
      (f) =>
        f.path.startsWith("dist/") ||
        ["README.md", "package.json"].includes(f.path),
    ),
  );
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ type: "module", private: true }),
  );
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--offline",
    "./" + pack.filename,
  ]);
  run(process.execPath, [
    "--input-type=module",
    "-e",
    'import {sample,toVenueDocument,createViewer} from "@ep/venue-sdk";createViewer(toVenueDocument(sample())).destroy()',
  ]);
  writeFileSync(
    join(cwd, "index.html"),
    '<main style="width:640px;height:480px"></main><script type="module" src="/main.ts"></script>',
  );
  writeFileSync(
    join(cwd, "main.ts"),
    `
 import {sample,toVenueDocument,type VenueDocument} from "@ep/venue-sdk";
 import {createPixiViewer} from "@ep/venue-sdk/viewer";
 import {VenueEditor} from "@ep/venue-sdk/editor";
 async function test(){
 const container=document.querySelector("main")!;
 const data=sample();
 const original=JSON.stringify(data);
 const editor=new VenueEditor({container,data});
 await editor.ready;
 const doc:VenueDocument=editor.exportDocument();
 editor.destroy();
 if(JSON.stringify(doc)!==JSON.stringify(toVenueDocument(data)))throw Error("projection mismatch");
 const viewer=createPixiViewer(data);
 await viewer.mount(container);
 const id=doc.seats.at(-1)!.id;
 viewer.focusSeat(id);
 viewer.select([id]);
 const rect=container.getBoundingClientRect();
 const hit=viewer.pick({clientX:rect.left+320,clientY:rect.top+240});
 if(hit!==id||viewer.selection[0]!==id||"undo" in viewer)throw Error("focus or selection mismatch");
 viewer.destroy();
 if(container.querySelector("canvas")||JSON.stringify(data)!==original)throw Error("snapshot or cleanup failure");
 document.title="passed";
 }
 void test();
 `,
  );
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "--target",
    "es2022",
    "main.ts",
  ]);
  server = await createServer({
    root: cwd,
    server: { host: "127.0.0.1", port: 0 },
    optimizeDeps: {
      exclude: [
        "@ep/venue-sdk",
        "@ep/venue-sdk/editor",
        "@ep/venue-sdk/viewer",
      ],
    },
  });
  await server.listen();
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => document.title === "passed", null, {
    timeout: 12000,
  });
  assert.deepEqual(errors, []);
  console.log(
    "Offline npm install, Node, types, vanilla editor and viewer passed",
  );
} finally {
  await browser?.close();
  await server?.close();
  rmSync(cwd, { force: true, recursive: true });
}
