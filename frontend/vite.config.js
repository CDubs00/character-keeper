import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite replaced Create React App (react-scripts) on 2027-01-01. CRA was
// deprecated in 2025 and its build tooling carried advisories that could
// never be fixed in place.
//
// Two settings keep the output shaped the way CRA left it, so nothing
// outside this folder had to change:
//   • outDir 'build'    — the Dockerfile copies frontend/build and server.js
//                         serves it; Vite's default would be 'dist'.
//   • assetsDir 'static' — Vite's default 'assets' would land on top of
//                         public/assets (dice-box, themes) in the output.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'build',
    assetsDir: 'static',
  },
  // Same port CRA used, so the README's CORS_ORIGINS=http://localhost:3000 holds.
  server: { port: 3000 },
  test: {
    globals: true,        // fog.test.js uses jest-style describe/test/expect globals
    environment: 'node',  // the tests are pure functions, no DOM needed
  },
});
