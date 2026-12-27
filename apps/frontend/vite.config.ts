import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** Writes dist/sw.js from sw.template.js, listing every built file and its hash. */
function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "life-kit-service-worker",
    apply: "build",
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const files: Record<string, string> = {};
      for (const entry of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = join(entry.parentPath, entry.name);
        const path = file.slice(outDir.length).replaceAll("\\", "/");
        if (path !== "/sw.js") files[path] = sha256(readFileSync(file));
      }
      const list = JSON.stringify(files, Object.keys(files).sort(), 2);
      const template = readFileSync(new URL("./sw.template.js", import.meta.url), "utf-8");
      writeFileSync(
        join(outDir, "sw.js"),
        template
          .replace("__FILES__", () => list)
          .replace("__VERSION__", sha256(template + list).slice(0, 12))
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: {
    proxy: {
      "/api": "http://127.0.0.1:3001",
    },
  },
});
