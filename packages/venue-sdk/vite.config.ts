import { defineConfig } from "vite";
export default defineConfig({
  build: {
    lib: {
      entry: {
        index: "src/index.ts",
        editor: "../venue-renderer/src/sdk.ts",
        viewer: "../venue-renderer/src/viewer.ts",
      },
      formats: ["es"],
      fileName: (_format, entry) => entry + ".js",
    },
    rollupOptions: {
      plugins: [
        {
          name: "check-entry-boundaries",
          generateBundle(_, bundle) {
            for (const name of ["index", "viewer"]) {
              const seen = new Set<string>();
              const check = (file: string) => {
                if (seen.has(file)) return;
                seen.add(file);
                const chunk = bundle[file];
                if (!chunk || chunk.type !== "chunk") return;
                for (const id of Object.keys(chunk.modules)) {
                  if (
                    id.includes("/venue-core/src/editor.ts") ||
                    id.includes("/venue-core/src/interaction.ts") ||
                    (name === "index" && /pixi|venue-renderer/.test(id))
                  )
                    this.error(name + " should not load " + id);
                }
                for (const dep of [...chunk.imports, ...chunk.dynamicImports])
                  check(dep);
              };
              check(name + ".js");
            }
          },
        },
      ],
    },
  },
});
