import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:43127',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (request, incoming) => {
            const host = incoming.headers.host
            if (
              (host === '127.0.0.1:5173' || host === 'localhost:5173') &&
              incoming.headers.origin === 'http://' + host
            ) {
              request.setHeader('Origin', 'http://127.0.0.1:43127')
            }
          })
        },
      },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 600 },
})
