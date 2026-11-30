// `pnpm start`: the built UI from dist/ and the API under /api, without Vite.
// Only this machine can reach it. PORT picks the port, GONDOLA_DATA where
// workflows/ and specs/ live, see data.ts.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./api.ts";
import { dataDir } from "./data.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const port = Number(process.env.PORT || 5173);

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://local");
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    req.url = req.url!.slice("/api".length) || "/";
    return api(req, res);
  }
  // The path starts with /, so normalize can't take it above dist.
  const file = join(dist, normalize(pathname === "/" ? "/index.html" : pathname));
  const body = await readFile(file).catch(() => undefined);
  if (!body) {
    res.statusCode = 404;
    return res.end("Not found");
  }
  res.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
  res.end(body);
});

server.listen(port, "localhost", () => {
  console.log(`gondola on http://localhost:${port}, data in ${dataDir}`);
});
