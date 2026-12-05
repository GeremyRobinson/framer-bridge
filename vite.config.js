import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps every asset path relative, so the same build works on Vercel
// (served at /) and on GitHub Pages (served under /framer-bridge/).
// The tour's address is /tour, and connecting ends at /connected: Vercel (cleanUrls in
// vercel.json) and GitHub Pages both serve the .html files there, and this does the same
// for `vite` and `vite preview`.
const plain = (req, _res, next) => { req.url = req.url.replace(/^\/(tour|connected)(?=\?|$)/, "/$1.html"); next(); };
const tourAddress = { name: "tour-address", configureServer: (s) => { s.middlewares.use(plain); }, configurePreviewServer: (s) => { s.middlewares.use(plain); } };

export default defineConfig({
  base: "./",
  plugins: [react(), tourAddress],
  // Three pages: the app (index.html), the keynote-style tour of it (tour.html, served at
  // /tour), and where Connect Vercel and Connect Supabase come back to (connected.html).
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: { main: "index.html", tour: "tour.html", connected: "connected.html" } } },
});
