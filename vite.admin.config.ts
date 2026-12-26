import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  server: { host: '0.0.0.0', port: 5174, strictPort: true, open: '/frontend/sign-in.html?role=store' },
  build: {
    outDir: resolve(import.meta.dirname, 'dist-admin'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'frontend/admin.html') },
  },
})
