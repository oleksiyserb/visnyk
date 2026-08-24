import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const API = 'http://localhost:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Same-origin in dev too, so the SameSite=Strict session cookie behaves as in production.
    proxy: { '/admin': API, '/ci': API, '/d': API, '/enroll': API, '/health': API },
  },
  build: { outDir: 'dist', sourcemap: true },
});
