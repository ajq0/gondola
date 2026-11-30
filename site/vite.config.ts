import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

// The landing page. `pnpm build:site` builds it into public/, next to the
// demo in public/demo, see ../vite.config.ts.
export default defineConfig({
  plugins: [solid()],
  base: "./",
  publicDir: false,
  // licenses.txt lists the licenses of the code the build bundles.
  build: { outDir: "../public", emptyOutDir: false, license: { fileName: "licenses.txt" } },
});
