// Optional. The shipped web tree already contains the web-optimized artwork.
import sharp from 'sharp'
for (const asset of ['orbit', 'terminal', 'network', 'research', 'draft', 'report']) {
  const masthead = asset === 'orbit'
  await sharp('artwork/' + asset + '.png')
    .resize({ width: masthead ? 2172 : 960, withoutEnlargement: true })
    .webp({ quality: masthead ? 91 : 87, effort: 6 })
    .toFile('web/public/' + asset + '.webp')
}
