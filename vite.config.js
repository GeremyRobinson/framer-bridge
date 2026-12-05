import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps every asset path relative, so the same build works on Vercel
// (served at /) and on GitHub Pages (served under /framer-bridge/).
// The tour's address is /tour: Vercel (cleanUrls in vercel.json) and GitHub Pages both
// serve tour.html there, and this does the same for `vite` and `vite preview`.
const plain = (req, _res, next) => { if (/^\/tour(\?|$)/.test(req.url)) req.url = req.url.replace("/tour", "/tour.html"); next(); };
const tourAddress = { name: "tour-address", configureServer: (s) => { s.middlewares.use(plain); }, configurePreviewServer: (s) => { s.middlewares.use(plain); } };

export default defineConfig({
  base: "./",
  plugins: [react(), tourAddress],
  // Two pages: the app (index.html), and the keynote-style tour of it (tour.html, served at /tour).
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: { main: "index.html", tour: "tour.html" } } },
});
