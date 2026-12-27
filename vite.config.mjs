import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  build: { copyPublicDir: false, target: 'chrome140', chunkSizeWarningLimit: 850 },
  server: { host: '127.0.0.1' },
})
