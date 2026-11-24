import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import { api } from "./server/api";

export default defineConfig({
  plugins: [
    solid(),
    {
      name: "gondola-api",
      configureServer: (server) => {
        server.middlewares.use("/api", api);
      },
    },
  ],
});
