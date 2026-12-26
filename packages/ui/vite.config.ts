import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  build: {
    target: "es2023",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: { main: "index.html", bar: "bar.html" } },
  },
});
