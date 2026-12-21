// Generates the NX-UTILITAIRE application icon from the brand logo (assets/logo.svg):
// resources/icon.png (256x256) and resources/icon.ico (16 to 256 px).
// assets/logo.svg is the single source of the logo (also used by the interface): it is rendered
// with Chrome or Edge headless, like scripts/render-brand.mjs, so the icon always matches.
// Usage: npm run icons   (CHROME_PATH forces the browser path)
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const resources = path.join(root, 'resources')
const logoFile = path.join(root, 'assets', 'logo.svg')
const sizes = [16, 24, 32, 48, 64, 128, 256]

if (!fs.existsSync(logoFile)) throw new Error('Logo introuvable : assets/logo.svg')
const logo = fs.readFileSync(logoFile, 'utf8')
fs.mkdirSync(resources, { recursive: true })

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean)
  const found = candidates.find((p) => fs.existsSync(p))
  if (!found) throw new Error('Chrome ou Edge introuvable (définir CHROME_PATH).')
  return found
}

function renderPng(browser, size, tmp) {
  const html = path.join(tmp, `icon-${size}.html`)
  const shot = path.join(tmp, `icon-${size}.png`)
  fs.writeFileSync(
    html,
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${logo}</body></html>`
  )
  const res = spawnSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      `--user-data-dir=${path.join(tmp, 'profile')}`,
      '--force-device-scale-factor=1',
      `--window-size=${size},${size}`,
      '--default-background-color=00000000',
      `--screenshot=${shot}`,
      pathToFileURL(html).href
    ],
    { timeout: 90000, stdio: 'ignore' }
  )
  if (res.error) throw res.error
  if (!fs.existsSync(shot) || fs.statSync(shot).size === 0) throw new Error(`Rendu échoué pour l’icône ${size}px.`)
  const png = fs.readFileSync(shot)
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  if (width !== size || height !== size) {
    throw new Error(`Taille inattendue pour l’icône ${size}px : ${width}x${height}.`)
  }
  return png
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

const browser = findBrowser()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-icons-'))
try {
  const images = sizes.map((size) => ({ size, png: renderPng(browser, size, tmp) }))
  fs.writeFileSync(path.join(resources, 'icon.ico'), encodeIco(images))
  fs.writeFileSync(path.join(resources, 'icon.png'), images[images.length - 1].png)
  console.log('Icônes générées depuis assets/logo.svg : resources/icon.ico, resources/icon.png')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
