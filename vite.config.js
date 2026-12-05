import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps every asset path relative, so the same build works on Vercel
// (served at /) and on GitHub Pages (served under /framer-bridge/).
export default defineConfig({
  base: "./",
  plugins: [react()],
  // Two pages: the app (index.html), and the keynote-style tour of it (tour.html).
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: { main: "index.html", tour: "tour.html" } } },
});
