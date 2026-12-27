// Package the application's SVG mark as a native, multi-resolution Windows icon.
import sharp from 'sharp'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const svg = (await readFile('web/public/star.svg', 'utf8')).replace(
  'viewBox="0 0 52 52">',
  'viewBox="0 0 52 52"><rect width="52" height="52" rx="11" fill="#f8f4e7"/>',
)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
const bitmaps = []
let cursor = header.length
for (const [i, n] of sizes.entries()) {
  const bitmap = await sharp(Buffer.from(svg), { density: 600 }).resize(n, n).png().toBuffer()
  const entry = 6 + i * 16
  header[entry] = header[entry + 1] = n % 256
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(bitmap.length, entry + 8)
  header.writeUInt32LE(cursor, entry + 12)
  bitmaps.push(bitmap)
  cursor += bitmap.length
}
await mkdir('build/orbit', { recursive: true })
await writeFile('build/orbit/orbit.ico', Buffer.concat([header, ...bitmaps]))
