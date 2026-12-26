import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  build: { target: "es2023", outDir: "dist", emptyOutDir: true },
});
