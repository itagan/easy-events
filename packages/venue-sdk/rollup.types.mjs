import { dts } from "rollup-plugin-dts";
export default Object.entries({
  index: "src/index.ts",
  editor: "../venue-renderer/src/sdk.ts",
  viewer: "../venue-renderer/src/viewer.ts",
}).map(([entry, input]) => ({
  input,
  output: { file: "dist/" + entry + ".d.ts", format: "es" },
  plugins: [
    dts({
      compilerOptions: {
        strict: true,
        baseUrl: process.cwd(),
        paths: {
          "@ep/venue-model/viewer": ["../venue-model/src/viewer.ts"],
          "@ep/*": ["../*/src/index.ts"],
        },
      },
    }),
  ],
}));
