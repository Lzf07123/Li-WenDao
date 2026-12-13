import { defineConfig, searchForWorkspaceRoot } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
export default defineConfig({
  plugins: [vue()],
  optimizeDeps: { include: ['phaser', 'socket.io-client', 'lucide-vue-next', 'vue'] },
  cacheDir: resolve(process.cwd(), 'node_modules/.vite'),
  server: {
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(process.cwd())] },
    watch: { usePolling: true, interval: 500 }
  },
  build: { chunkSizeWarningLimit: 1600 }
})
