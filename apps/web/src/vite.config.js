import { fileURLToPath } from "node:url";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const appRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [
    tanstackStart({
      srcDirectory: ".",
      router: {
        enableRouteGeneration: false,
      },
      server: { entry: "server" },
    }),
    nitro({ preset: "cloudflare_module" }),
    viteReact(),
    tailwindcss(),
  ],
  resolve: {
    alias: { "@": appRoot },
    dedupe: ["react", "react-dom", "@tanstack/react-start", "@tanstack/react-router"],
  },
});