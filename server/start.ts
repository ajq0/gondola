#!/usr/bin/env node
// The gondola command: serves the built UI from dist/ui and the API under
// /api on the port in config.json, then opens the browser. Only this machine
// can reach it.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./api.ts";
import { configPath, port, workspace } from "./config.ts";

const ui = fileURLToPath(new URL("../ui/", import.meta.url));
const url = `http://localhost:${port}/`;

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

// Opens `url` in the default browser. When that fails, the url printed on
// start is still there to click.
function openBrowser() {
  let command = "xdg-open";
  let args = [url];
  if (process.platform === "darwin") command = "open";
  if (process.platform === "win32") {
    command = "cmd";
    args = ["/c", "start", "", url];
  }
  spawn(command, args, { detached: true, stdio: "ignore" })
    .on("error", () => {})
    .unref();
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://local");
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    req.url = req.url!.slice("/api".length) || "/";
    return api(req, res);
  }
  // The path starts with /, so normalize can't take it above ui.
  const file = join(ui, normalize(pathname === "/" ? "/index.html" : pathname));
  const body = await readFile(file).catch(() => undefined);
  if (!body) {
    res.statusCode = 404;
    return res.end("Not found");
  }
  res.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
  res.end(body);
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Port ${port} is in use. If gondola runs there, open ${url}. Otherwise pick another port in ${configPath}.`);
  process.exit(1);
});

server.listen(port, "localhost", () => {
  console.log(`gondola on ${url}`);
  console.log(`workspace ${workspace}, config ${configPath}`);
  openBrowser();
});
