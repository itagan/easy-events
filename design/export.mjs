import { readFileSync, writeFileSync } from "node:fs";
const read = (file) =>
  readFileSync(new URL("dist/" + file, import.meta.url), "utf8");
writeFileSync(
  new URL("preview.html", import.meta.url),
  read("index.html")
    .replace(
      /<script [^>]*src="\/([^"]+)"[^>]*><\/script>/,
      (_, src) => '<script type="module">' + read(src) + "</script>",
    )
    .replace(
      /<link [^>]*href="\/(assets\/[^"]+)"[^>]*>/,
      (_, href) => "<style>" + read(href) + "</style>",
    ),
);
