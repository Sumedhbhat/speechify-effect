import { fileURLToPath } from "node:url";
import { build } from "vite";

export const shellScript = fileURLToPath(new URL("../.shell/tauri.js", import.meta.url));

export default async () => {
  await build({
    configFile: false,
    logLevel: "warn",
    build: {
      lib: {
        entry: fileURLToPath(new URL("tauri.ts", import.meta.url)),
        formats: ["iife"],
        name: "speechifyShell",
      },
      outDir: fileURLToPath(new URL("../.shell", import.meta.url)),
      emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: "tauri.js" } },
    },
  });
};
