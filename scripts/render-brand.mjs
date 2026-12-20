// Rend les PNG de marque depuis les SVG, sans dépendance npm :
// assets/logo.svg   -> assets/logo.png   (1024x1024, coins transparents)
// assets/banner.svg -> assets/banner.png (1280x640, aperçu social et README)
// Utilise Chrome ou Edge en mode headless (chemin forcé possible via CHROME_PATH).
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const assets = path.join(root, 'assets')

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

function render(browser, svgFile, pngFile, width, height, transparent) {
  const svg = fs.readFileSync(path.join(assets, svgFile), 'utf8')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-brand-'))
  const html = path.join(tmp, 'render.html')
  const shot = path.join(tmp, 'shot.png')
  const profile = path.join(tmp, 'profile')
  const background = transparent ? 'transparent' : '#0A0A0B'
  fs.writeFileSync(
    html,
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:${background}}svg{display:block;width:${width}px;height:${height}px}</style></head><body>${svg}</body></html>`
  )
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    `--user-data-dir=${profile}`,
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    ...(transparent ? ['--default-background-color=00000000'] : []),
    `--screenshot=${shot}`,
    pathToFileURL(html).href
  ]
  try {
    const res = spawnSync(browser, args, { timeout: 90000, stdio: 'ignore' })
    if (res.error) throw res.error
    if (!fs.existsSync(shot) || fs.statSync(shot).size === 0) {
      throw new Error(`Rendu échoué : ${svgFile}`)
    }
    fs.copyFileSync(shot, path.join(assets, pngFile))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

const browser = findBrowser()
render(browser, 'logo.svg', 'logo.png', 1024, 1024, true)
render(browser, 'banner.svg', 'banner.png', 1280, 640, false)
console.log('Images générées : assets/logo.png, assets/banner.png')
