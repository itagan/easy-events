import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const files = [
  "AGENTS.md",
  "README.md",
  "PRODUCT.md",
  ...readdirSync("docs", { recursive: true })
    .filter((name) => name.endsWith(".md"))
    .map((name) => "docs/" + name),
];
let count = 0;
for (const file of files) {
  const md = readFileSync(file, "utf8").replace(
    /^```[^\n]*\n[\s\S]*?^```/gm,
    "",
  );
  for (const [, href] of md.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^[a-z]+:/i.test(href)) continue;
    const [path, anchor] = decodeURI(href).split("#");
    const target = path ? resolve(dirname(file), path) : file;
    assert.ok(existsSync(target), file + " → " + href);
    if (anchor) {
      const headings = readFileSync(target, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("#"))
        .map((line) =>
          line
            .replace(/^#+\s+/, "")
            .toLowerCase()
            .replace(/[^\p{L}\p{N}_ -]/gu, "")
            .replaceAll(" ", "-"),
        );
      assert.ok(headings.includes(anchor), file + " → " + href);
    }
    count++;
  }
}
console.log(count + " local documentation links verified");
