// UI smoke test: opens the packaged app with a temporary user-data folder,
// creates a demo VPS locally (no SSH connection), opens Catalogue -> phpMyAdmin
// wizard and saves screenshots to the system temp folder.
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exe = path.join(root, 'release', 'win-unpacked', 'NX-UTILITAIRE.exe')
const port = 9231
const userDataDir = path.join(os.tmpdir(), `nx-smoke-wizard-${Date.now()}`)
const shots = [path.join(os.tmpdir(), 'nx-catalog.png'), path.join(os.tmpdir(), 'nx-wizard.png'), path.join(os.tmpdir(), 'nx-wizard-step2.png')]

const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function target() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`)
      const page = (await res.json()).find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      // not ready
    }
    await sleep(500)
  }
  throw new Error('Fenêtre non ouverte.')
}

let exitCode = 0
try {
  const page = await target()
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  const errors = []
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text)
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  })
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const mid = ++id
      pending.set(mid, resolve)
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)
    return r.result?.result?.value
  }
  const shot = async (i) => {
    const s = await send('Page.captureScreenshot', { format: 'png' })
    if (s.result?.data) fs.writeFileSync(shots[i], Buffer.from(s.result.data, 'base64'))
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await sleep(2000)

  const created = await evaluate(`window.nx.vps.create({ name: 'VPS Démo', host: '203.0.113.10', port: 22, username: 'root', authType: 'password', password: 'DemoPass123!', domain: 'demo.example.com' }).then(v => v.name)`)
  console.log('VPS de test créé (base temporaire) :', created)

  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Catalogue'); if (!b) return 'bouton Catalogue introuvable'; b.click(); return 'ok' })()`)
  await sleep(900)
  await evaluate(`(() => { const btns = [...document.querySelectorAll('button')].filter(x => x.textContent.trim() === 'Installer'); const b = btns.find(x => { let p = x; for (let i = 0; i < 8 && p; i++) { if ((p.textContent || '').includes('phpMyAdmin')) return true; p = p.parentElement } return false }); if (!b) return 'bouton Installer phpMyAdmin introuvable'; b.click(); return 'ok' })()`)
  await sleep(900)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('VPS Démo')); if (!b) return 'carte VPS introuvable'; b.click(); return 'ok' })()`)
  await sleep(400)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().startsWith('Suivant')); if (!b) return 'bouton Suivant introuvable'; b.click(); return 'ok' })()`)
  await sleep(2500)
  await shot(0)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().startsWith('Suivant')); if (b) b.click(); return 'ok' })()`)
  await sleep(700)
  await shot(1)
  console.log('Étape 2 (domaine) :', await evaluate(`document.body.innerText.slice(document.body.innerText.indexOf('Installer phpMyAdmin'), document.body.innerText.indexOf('Installer phpMyAdmin') + 700)`))
  await shot(2)
  console.log('Erreurs console :', errors.length ? errors : 'aucune')
  ws.close()
} catch (err) {
  console.error('Échec :', err instanceof Error ? err.message : err)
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
