// Generates the NX-UTILITAIRE logo assets without external dependencies:
// resources/icon.png (256x256), resources/icon.ico (multi-size) and assets/logo.svg.
// Thème noir sobre : tuile sombre dégradée, liseré clair discret, monogramme NX blanc,
// ligne de statut et point vert (voir assets/logo.svg, repris dans assets/banner.svg).
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const resources = path.join(root, 'resources')
const assets = path.join(root, 'assets')
fs.mkdirSync(resources, { recursive: true })
fs.mkdirSync(assets, { recursive: true })

const N_GRID = ['10001', '11001', '10101', '10101', '10011', '10011', '10001', '10001']
const X_GRID = ['10001', '10001', '01010', '00100', '00100', '01010', '10001', '10001']

const BASE = [24, 24, 27] // #18181B
const LETTER = [250, 250, 250] // #FAFAFA

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const radius = size * 0.27
  const half = size / 2
  const cell = Math.max(1, Math.round(size * 0.0395))
  const letterW = 5 * cell
  const gap = Math.round(cell * 1.6)
  const totalW = letterW * 2 + gap
  const startX = Math.round((size - totalW) / 2)
  const startY = Math.round((size - 8 * cell) / 2)
  const borderW = Math.max(1, size * 0.024)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const qx = Math.abs(px - half) - (half - radius)
      const qy = Math.abs(py - half) - (half - radius)
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
      const alpha = clamp(0.5 - outside, 0, 1)
      const idx = (y * size + x) * 4
      if (alpha <= 0) continue
      let [r, g, b] = BASE
      // Fine bordure claire à l’intérieur du carré (rend l’icône lisible sur barre des tâches sombre).
      if (outside > -borderW) {
        const m = 0.22 * clamp((outside + borderW) / borderW, 0, 1)
        r += (255 - r) * m
        g += (255 - g) * m
        b += (255 - b) * m
      }

      // letters N and X
      const isLetter = (ox) => {
        const lx = px - ox
        const ly = py - startY
        if (lx < 0 || ly < 0 || lx >= letterW || ly >= 8 * cell) return false
        const col = Math.floor(lx / cell)
        const row = Math.floor(ly / cell)
        return { grid: ox === startX ? N_GRID : X_GRID, row, col }
      }
      let white = false
      const nPos = isLetter(startX)
      if (nPos && N_GRID[nPos.row][nPos.col] === '1') white = true
      const xPos = isLetter(startX + letterW + gap)
      if (xPos && X_GRID[xPos.row][xPos.col] === '1') white = true
      if (white) {
        r = LETTER[0]
        g = LETTER[1]
        b = LETTER[2]
      }
      rgba[idx] = Math.round(r)
      rgba[idx + 1] = Math.round(g)
      rgba[idx + 2] = Math.round(b)
      rgba[idx + 3] = Math.round(alpha * 255)
    }
  }
  return rgba
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + images.length * 16
  for (const img of images) {
    const entry = Buffer.alloc(16)
    entry[0] = img.size >= 256 ? 0 : img.size
    entry[1] = img.size >= 256 ? 0 : img.size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(img.png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += img.png.length
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)])
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = sizes.map((size) => ({ size, png: encodePng(size, drawIcon(size)) }))
fs.writeFileSync(path.join(resources, 'icon.ico'), encodeIco(images))
fs.writeFileSync(path.join(resources, 'icon.png'), images[images.length - 1].png)

fs.writeFileSync(
  path.join(assets, 'logo.svg'),
  // Marque synchronisée avec assets/banner.svg et resources/icon.* (npm run brand pour les PNG).
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="nx-tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1C1C20"/>
      <stop offset="1" stop-color="#0B0B0D"/>
    </linearGradient>
    <linearGradient id="nx-edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.24"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0.07"/>
    </linearGradient>
    <radialGradient id="nx-sheen" cx="50%" cy="0%" r="78%">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.10"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="118" fill="url(#nx-tile)"/>
  <rect width="512" height="512" rx="118" fill="url(#nx-sheen)"/>
  <rect x="1.75" y="1.75" width="508.5" height="508.5" rx="116.25" fill="none" stroke="url(#nx-edge)" stroke-width="3.5"/>
  <g fill="none" stroke="#FAFAFA" stroke-width="34" stroke-linecap="round" stroke-linejoin="round">
    <path d="M146 312V148L236 312V148"/>
    <path d="M286 148L370 312M370 148L286 312"/>
  </g>
  <rect x="186" y="366" width="104" height="12" rx="6" fill="#3F3F46"/>
  <circle cx="318" cy="372" r="20" fill="none" stroke="#34D399" stroke-opacity="0.28" stroke-width="3"/>
  <circle cx="318" cy="372" r="11" fill="#34D399"/>
</svg>
`
)
console.log('Icônes générées : resources/icon.ico, resources/icon.png, assets/logo.svg')
