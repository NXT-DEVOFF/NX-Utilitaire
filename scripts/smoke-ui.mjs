// Smoke test for the packaged Windows app: starts the unpacked executable with
// a remote debugging port, reads the loaded page, collects console errors and
// saves a screenshot to the system temp folder. Does not touch the user's VPS.
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exe = path.join(root, 'release', 'win-unpacked', 'NX-UTILITAIRE.exe')
const port = 9229
const userDataDir = path.join(os.tmpdir(), `nx-smoke-${Date.now()}`)
const screenshotPath = path.join(os.tmpdir(), 'nx-utilitaire-smoke.png')

if (!fs.existsSync(exe)) {
  console.error('Exécutable introuvable :', exe)
  process.exit(1)
}

const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`], {
  stdio: 'ignore',
  detached: false
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let exitCode = 0

async function getTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`)
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      // not ready yet
    }
    await sleep(500)
  }
  throw new Error('La fenêtre de l’application ne s’est pas ouverte.')
}

try {
  const page = await getTarget()
  console.log('Page chargée :', page.title, '—', page.url)
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  const consoleErrors = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
    if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
    }
  })
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const mid = ++id
      pending.set(mid, resolve)
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')
  await sleep(2500)
  const evalRes = await send('Runtime.evaluate', {
    expression: `JSON.stringify({ title: document.title, text: document.body.innerText.slice(0, 400), api: typeof window.nx })`,
    returnByValue: true
  })
  console.log('État du renderer :', evalRes.result?.result?.value)
  const catalogRes = await send('Runtime.evaluate', {
    expression: `window.nx.catalog.list().then(list => JSON.stringify(list.filter(s => s.status === 'available').map(s => s.id)))`,
    awaitPromise: true,
    returnByValue: true
  })
  console.log('Logiciels disponibles (IPC réel) :', catalogRes.result?.result?.value)
  const updateRes = await send('Runtime.evaluate', {
    expression: `window.nx.updates.status().then(s => JSON.stringify({ mode: s.mode, state: s.state, canCheck: s.canCheck, currentVersion: s.currentVersion }))`,
    awaitPromise: true,
    returnByValue: true
  })
  console.log('Mises à jour (IPC réel) :', updateRes.result?.result?.value)
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  if (shot.result?.data) {
    fs.writeFileSync(screenshotPath, Buffer.from(shot.result.data, 'base64'))
    console.log('Capture d’écran :', screenshotPath)
  }
  console.log('Erreurs console :', consoleErrors.length ? consoleErrors : 'aucune')
  ws.close()
} catch (err) {
  console.error('Échec du test de démarrage :', err instanceof Error ? err.message : err)
  exitCode = 1
} finally {
  try {
    child.kill()
  } catch {
    // ignore
  }
  await sleep(1500)
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

process.exit(exitCode)
