import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import sharp from 'sharp'
import react from '@vitejs/plugin-react'

// Keep the master illustrations intact. Ship smaller variants for cellular views.
function variants(): Plugin {
  const asset = (name: string) => fileURLToPath(new URL('./public/' + name, import.meta.url))
  return {
    name: 'orbit-responsive-assets',
    apply: 'build',
    async generateBundle() {
      for (const kind of ['orbit', 'draft', 'report', 'research', 'network', 'terminal']) {
        const name = kind + '.webp'
        const image = sharp(asset(name))
        this.emitFile({
          type: 'asset',
          fileName: 'compact-' + name,
          source: await image
            .resize({ width: kind === 'orbit' ? 1020 : 680, withoutEnlargement: true })
            .webp({ quality: 83 })
            .toBuffer(),
        })
        if (kind !== 'orbit')
          this.emitFile({
            type: 'asset',
            fileName: 'tile-' + name,
            source: await image.resize({ width: 256 }).webp({ quality: 79 }).toBuffer(),
          })
      }
      const mark = await readFile(asset('star.svg'))
      const icon = await sharp(mark, { density: 600 })
        .resize(146, 146)
        .extend({ top: 17, bottom: 17, left: 17, right: 17, background: '#f8f5eb' })
        .flatten({ background: '#f8f5eb' })
        .png()
        .toBuffer()
      this.emitFile({ type: 'asset', fileName: 'touch.png', source: icon })
    },
  }
}

export default defineConfig({
  plugins: [react(), variants()],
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
