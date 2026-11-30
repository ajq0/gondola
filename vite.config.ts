import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import { api } from "./server/api.ts";
import { port } from "./server/config.ts";

// --mode demo builds the landing page's demo, which runs without the server,
// see src/demo.ts and site/.
export default defineConfig(({ mode }) => ({
  plugins: [
    solid(),
    // Monaco bundles TypeScript and other code under their own licenses,
    // which its ThirdPartyNotices.txt lists and licenses.txt doesn't.
    {
      name: "monaco-notices",
      writeBundle: ({ dir }) => {
        appendFileSync(join(dir!, "licenses.txt"), "\n" + readFileSync("node_modules/monaco-editor/ThirdPartyNotices.txt", "utf8"));
      },
    },
    {
      name: "gondola-api",
      configureServer: (server) => {
        server.middlewares.use("/api", api);
      },
    },
  ],
  server: { port, strictPort: true },
  base: mode === "demo" ? "./" : "/",
  // public/ is where the site is built, not a folder of static files.
  publicDir: false,
  // licenses.txt lists the licenses of the code the build bundles.
  build: { outDir: mode === "demo" ? "public/demo" : "dist/ui", license: { fileName: "licenses.txt" } },
}));
