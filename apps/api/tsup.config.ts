import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Workspace sources are TypeScript; bundle them so `node dist/index.js` works.
  noExternal: ["@krikbuzz/shared"],
});
