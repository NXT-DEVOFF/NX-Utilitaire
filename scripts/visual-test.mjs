// Simple visual test: runs the built renderer in Electron with a fake window.nx API,
// switches the app to English + light theme from Settings, visits every page, saves a
// screenshot per page in tests/.tmp/visual and fails on console errors, leftover French
// text or WCAG text-contrast issues. Run `npm run build` first, or `npm run test:visual`.
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = require('electron')
const rendererIndex = path.join(root, 'out', 'renderer', 'index.html')
const mainScript = path.join(root, 'tests', 'visual', 'main.cjs')

if (!fs.existsSync(rendererIndex)) {
  console.error('Built renderer not found. Run "npm run build" first (or "npm run test:visual").')
  process.exit(1)
}

const outArgIndex = process.argv.indexOf('--out')
const outDir = outArgIndex >= 0 && process.argv[outArgIndex + 1] ? path.resolve(process.argv[outArgIndex + 1]) : path.join(root, 'tests', '.tmp', 'visual')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const child = spawn(electronPath, [mainScript], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NX_VISUAL_OUT: outDir }
})

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`Visual test stopped by signal ${signal}`)
    process.exit(1)
  }
  console.log(`Screenshots and report: ${outDir}`)
  process.exit(code ?? 1)
})

child.on('error', (err) => {
  console.error('Unable to start Electron:', err.message)
  process.exit(1)
})
