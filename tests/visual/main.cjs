// Electron entry point for the visual test. It loads the built renderer with a fake
// window.nx API, switches the interface to English + light theme from the Settings page,
// then visits every page, saves a screenshot and runs contrast / leftover-French checks.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

const outDir = process.env.NX_VISUAL_OUT || path.join(os.tmpdir(), 'nx-visual')
const userDataDir = path.join(os.tmpdir(), `nx-visual-profile-${Date.now()}`)
app.setPath('userData', userDataDir)
app.disableHardwareAcceleration()

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const PAGES = [
  { key: 'dashboard', name: '01-dashboard' },
  { key: 'vps', name: '02-vps' },
  { key: 'catalog', name: '03-catalog' },
  { key: 'installations', name: '04-installations' },
  { key: 'services', name: '05-services' },
  { key: 'domains', name: '06-domains' },
  { key: 'backups', name: '07-backups' },
  { key: 'monitoring', name: '08-monitoring' },
  { key: 'settings', name: '09-settings' }
]

// Injected into the renderer: checks visible French text and WCAG text contrast.
const AUDIT_SCRIPT = String.raw`
(() => {
  const normalize = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const isVisible = (el) => {
    if (!el || !el.isConnected) return false
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }

  // ---------- Leftover French ----------
  const FRENCH_WORDS = /\b(le|la|les|des|du|une|et|ou|pour|avec|sans|dans|sur|par|aux|est|sont|vous|votre|nous|notre|pas|aucun|aucune|vers|depuis|entre|avant|après|être|avoir|qui|que|quoi|dont|où|sous|chez|lors|déjà|cliquez|choisissez|ajouter|encore|jamais|toujours|paramètres|sauvegardes|surveillance|créer|supprimer|modifier|enregistrer|annuler|fermer|retour|suivant|précédent|rechercher|tous|toutes|activé|activée|désactivé|désactivée|disponible|disponibles|attente|cours|terminé|terminée|échoué|échouée|erreur|erreurs|impossible|ouvrir|copier|voir|moins|bientôt|dernier|dernière|prochain|prochaine|cibles|alertes|langue|thème|sombre|clair|français|anglais|oui|non|nom|hôte|adresse|utilisateur|mot|passe|domaine|serveur|serveurs|logiciel|logiciels|sauvegarde|planification|journal|journaux|statut|état|détails|résumé|aide|heure|fréquence|intervalle|activité|activités|sécurité|clé|jeton|vérifier|vérification|exécuter|démarrer|arrêter|redémarrer|télécharger|modifier|créée|créé|requis|requise|facultatif|facultative|exemple|aucunes|aucuns|chaque|selon|défaut|activer|désactiver|exécutée|réussie|réussi|échouée|échec|succès|connecté|connectée|hors|injoignable|inconnu|inconnue)\b/i
  const ACCENTS = /[àâäçéèêëîïôöùûüÿœæ]/i
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE'])
  const french = []
  const seenFrench = new Set()
  const addFrench = (source, text, el) => {
    const value = normalize(text)
    if (!value || value.length < 2) return
    // Native language names are expected in the language selector.
    if (el && el.closest('option[value="fr"]')) return
    if (!(ACCENTS.test(value) || FRENCH_WORDS.test(value) || /[«»]/.test(value))) return
    // Ignore e-mail addresses, URLs and technical identifiers.
    if (/^[\w.+-]+@[\w.-]+$/.test(value) || /^https?:\/\//.test(value)) return
    const key = source + '|' + value.slice(0, 80)
    if (seenFrench.has(key)) return
    seenFrench.add(key)
    french.push({ source, text: value.slice(0, 140), tag: el ? el.tagName.toLowerCase() : '', cls: el ? String(el.className || '').slice(0, 90) : '' })
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const text = normalize(node.nodeValue)
    if (!text) continue
    const el = node.parentElement
    if (!el || SKIP_TAGS.has(el.tagName) || !isVisible(el)) continue
    if (el.closest('[aria-hidden="true"]')) continue
    addFrench('text', text, el)
  }
  for (const el of document.querySelectorAll('[placeholder], [title], [aria-label], [alt]')) {
    if (!isVisible(el)) continue
    for (const attr of ['placeholder', 'title', 'aria-label', 'alt']) {
      const value = el.getAttribute(attr)
      if (value) addFrench(attr, value, el)
    }
  }

  // ---------- WCAG contrast ----------
  const parse = (value) => {
    const m = String(value || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?/i)
    if (!m) return null
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  }
  const blend = (fg, bg) => [
    fg[0] * fg[3] + bg[0] * (1 - fg[3]),
    fg[1] * fg[3] + bg[1] * (1 - fg[3]),
    fg[2] * fg[3] + bg[2] * (1 - fg[3]),
    1
  ]
  const bgFor = (el) => {
    const layers = []
    let n = el
    while (n && n.nodeType === 1) {
      const cs = getComputedStyle(n)
      const c = parse(cs.backgroundColor)
      if (c && c[3] > 0) {
        layers.push(c)
        if (c[3] >= 0.995) break
      }
      n = n.parentElement
    }
    let out = [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out)
    return out
  }
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
  }
  const ratio = (a, b) => {
    const la = lum(a)
    const lb = lum(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }
  const opacityFor = (el) => {
    let op = 1
    let n = el
    while (n && n.nodeType === 1) {
      op *= Number(getComputedStyle(n).opacity || 1)
      n = n.parentElement
    }
    return op
  }
  const skipTextEl = (el) => {
    if (!el || SKIP_TAGS.has(el.tagName)) return true
    if (el.closest('option, script, style, noscript')) return true
    if (el.closest('[disabled]')) return true
    if (el.closest('[aria-hidden="true"]')) return true
    return false
  }

  const lowContrast = []
  const seenContrast = new Set()
  const checkTextNode = (el) => {
    if (!el || skipTextEl(el) || !isVisible(el)) return
    const text = normalize(el.textContent)
    if (!text) return
    const cs = getComputedStyle(el)
    const fg = parse(cs.color)
    if (!fg) return
    const bg = bgFor(el)
    const op = opacityFor(el)
    if (op < 0.05) return
    const fgComposite = blend([fg[0], fg[1], fg[2], fg[3] * op], bg)
    const r = ratio(fgComposite, bg)
    const size = parseFloat(cs.fontSize) || 14
    const weight = parseInt(cs.fontWeight, 10) || 400
    const large = size >= 24 || (size >= 18.66 && weight >= 700)
    const threshold = large ? 3 : 4.5
    if (r + 0.01 < threshold) {
      const signature = el.tagName + '|' + String(el.className || '') + '|' + cs.color + '|' + Math.round(size)
      if (seenContrast.has(signature)) return
      seenContrast.add(signature)
      lowContrast.push({
        text: text.slice(0, 90),
        tag: el.tagName.toLowerCase(),
        cls: String(el.className || '').slice(0, 110),
        ratio: Math.round(r * 100) / 100,
        threshold,
        fg: cs.color,
        bg: 'rgb(' + bg.slice(0, 3).map((v) => Math.round(v)).join(', ') + ')',
        size
      })
    }
  }

  const elements = document.querySelectorAll('body *')
  for (const el of elements) {
    if (!isVisible(el)) continue
    // Check only elements with direct text (leaf-ish) and form controls with text values.
    let hasDirectText = false
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && normalize(child.nodeValue)) {
        hasDirectText = true
        break
      }
    }
    if (hasDirectText) checkTextNode(el)
    if (el.matches('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select') && el.value) {
      const cs = getComputedStyle(el)
      const fg = parse(cs.color)
      const bg = bgFor(el)
      if (fg && !el.disabled) {
        const fgC = blend([fg[0], fg[1], fg[2], fg[3] * opacityFor(el)], bg)
        const r = ratio(fgC, bg)
        if (r + 0.01 < 4.5) {
          const signature = el.tagName + '|' + String(el.className || '') + '|input'
          if (!seenContrast.has(signature)) {
            seenContrast.add(signature)
            lowContrast.push({ text: normalize(el.value).slice(0, 60), tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 110), ratio: Math.round(r * 100) / 100, threshold: 4.5, fg: cs.color, bg: 'rgb(' + bg.slice(0, 3).map((v) => Math.round(v)).join(', ') + ')', size: parseFloat(cs.fontSize) || 14 })
          }
        }
      }
    }
    if (el.matches('input[placeholder]') && el.placeholder && !el.disabled) {
      const cs = getComputedStyle(el)
      const fg = parse(getComputedStyle(el, '::placeholder').color) || parse(cs.color)
      const bg = bgFor(el)
      if (fg) {
        const r = ratio(blend([fg[0], fg[1], fg[2], fg[3]], bg), bg)
        if (r + 0.01 < 4.5) {
          const signature = el.tagName + '|placeholder|' + cs.color
          if (!seenContrast.has(signature)) {
            seenContrast.add(signature)
            lowContrast.push({ text: 'placeholder: ' + el.placeholder.slice(0, 60), tag: 'input', cls: String(el.className || '').slice(0, 110), ratio: Math.round(r * 100) / 100, threshold: 4.5, fg: cs.color, bg: 'rgb(' + bg.slice(0, 3).map((v) => Math.round(v)).join(', ') + ')', size: parseFloat(cs.fontSize) || 14 })
          }
        }
      }
    }
  }

  return {
    lang: document.documentElement.lang,
    theme: document.documentElement.dataset.theme || '',
    title: normalize(document.querySelector('main h1')?.textContent),
    french,
    lowContrast,
    bodyTextLength: normalize(document.body.innerText).length
  }
})()
`

const main = async () => {
  fs.mkdirSync(outDir, { recursive: true })
  const win = new BrowserWindow({
    width: 1500,
    height: 1050,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: true,
      backgroundThrottling: false
    }
  })

  const consoleErrors = []
  win.webContents.on('console-message', (...args) => {
    const first = args[0]
    const level = first && typeof first === 'object' && 'level' in first ? first.level : args[1]
    const message = first && typeof first === 'object' && 'message' in first ? first.message : args[2]
    if (level === 'error' || level === 3) consoleErrors.push(String(message || args[1] || ''))
  })
  win.webContents.on('render-process-gone', (_e, details) => consoleErrors.push('renderer gone: ' + details.reason))

  const evaluate = (code) => win.webContents.executeJavaScript(code, true)
  const nextFrame = () => evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  const shot = async (name) => {
    const image = await win.webContents.capturePage()
    const file = path.join(outDir, name + '.png')
    fs.writeFileSync(file, image.toPNG())
    return file
  }
  const waitForPage = async (key) => {
    for (let i = 0; i < 50; i++) {
      const state = await evaluate(`(() => {
        const main = document.querySelector('main')
        const active = document.querySelector('[data-page="${key}"]')
        return Boolean(main && main.querySelector('h1') && !main.querySelector('.animate-spin') && active)
      })()`)
      if (state) break
      await sleep(100)
    }
    await sleep(200)
    await nextFrame()
    await sleep(120)
  }
  const clickPage = async (key) => {
    await evaluate(`(() => { const el = document.querySelector('[data-page="${key}"]'); if (!el) throw new Error('missing nav ${key}'); el.click(); return true })()`)
    await waitForPage(key)
  }

  const report = {
    startedAt: new Date().toISOString(),
    outDir,
    initial: null,
    languageThemeSwitch: null,
    settingsSelects: null,
    pages: [],
    panels: [],
    consoleErrors
  }
  let failed = false

  try {
    await win.loadFile(path.join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
    // Animations are disabled so screenshots and contrast checks see the final rendered state.
    await win.webContents.insertCSS('*, *::before, *::after { animation: none !important; transition: none !important; }')
    await sleep(1200)
    await nextFrame()
    report.initial = await evaluate(`JSON.stringify({ lang: document.documentElement.lang, theme: document.documentElement.dataset.theme, hasNx: Boolean(window.nx), title: document.querySelector('main h1')?.textContent || '' })`)
    await clickPage('settings')

    // Read the selector options, then switch language and theme through the real UI controls.
    report.settingsSelects = await evaluate(`JSON.stringify([...document.querySelectorAll('select')].map((s) => ({
      label: s.getAttribute('aria-label') || '',
      value: s.value,
      options: [...s.options].map((o) => ({ value: o.value, label: o.textContent, disabled: o.disabled }))
    })))`)

    const setSelect = async (optionValue) => {
      const res = await evaluate(`(() => {
        const select = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === ${JSON.stringify(optionValue)}))
        if (!select) return { ok: false, reason: 'select not found for ${optionValue}' }
        const option = [...select.options].find((o) => o.value === ${JSON.stringify(optionValue)})
        if (option.disabled) return { ok: false, reason: 'option disabled: ${optionValue}' }
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setter.call(select, ${JSON.stringify(optionValue)})
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return { ok: true }
      })()`)
      await sleep(700)
      return res
    }
    const langResult = await setSelect('en')
    const themeResult = await setSelect('light')
    report.languageThemeSwitch = {
      langResult,
      themeResult,
      html: await evaluate(`JSON.stringify({ lang: document.documentElement.lang, theme: document.documentElement.dataset.theme })`)
    }

    for (const page of PAGES) {
      await clickPage(page.key)
      // Special wait: dashboard chart / monitoring rows can settle slightly later.
      await sleep(page.key === 'dashboard' ? 700 : 300)
      const shotFile = await shot(page.name)
      const auditRaw = await evaluate(AUDIT_SCRIPT)
      const audit = typeof auditRaw === 'string' ? JSON.parse(auditRaw) : auditRaw
      const pageOk = audit.lang === 'en' && audit.theme === 'light' && audit.french.length === 0 && audit.lowContrast.length === 0
      if (!pageOk) failed = true
      report.pages.push({ key: page.key, screenshot: shotFile, ok: pageOk, ...audit })
      console.log(`[${pageOk ? 'OK' : 'KO'}] ${page.key} — title="${audit.title}" lang=${audit.lang} theme=${audit.theme} french=${audit.french.length} lowContrast=${audit.lowContrast.length}`)
    }

    // Check every conditional application-update status on the Settings page
    // (downloaded is already checked above by the regular Settings page audit).
    await clickPage('settings')
    report.updateStates = []
    const updateStates = [
      { name: 'idle', patch: { state: 'idle', mode: 'installed', canCheck: true, canInstall: false, installOnQuit: false, error: '' } },
      { name: 'checking', patch: { state: 'checking', canCheck: true, canInstall: false, installOnQuit: false, error: '' } },
      { name: 'downloading', patch: { state: 'downloading', percent: 47.6, transferred: 52428800, total: 104857600, bytesPerSecond: 5242880, canCheck: true, canInstall: false, installOnQuit: false, error: '' } },
      { name: 'up-to-date', patch: { state: 'up-to-date', latestVersion: '1.2.0', percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, canCheck: true, canInstall: false, installOnQuit: false, error: '' } },
      { name: 'error', patch: { state: 'error', error: 'Impossible de joindre GitHub. Vérifiez votre connexion Internet.', percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, canCheck: true, canInstall: false, installOnQuit: false } },
      { name: 'unsupported', patch: { state: 'unsupported', mode: 'development', canCheck: false, canInstall: false, installOnQuit: false, error: '' } }
    ]
    for (const item of updateStates) {
      await evaluate(`window.__nxVisual.setUpdateStatus(${JSON.stringify(item.patch)})`)
      await sleep(120)
      await nextFrame()
      const stateRaw = await evaluate(AUDIT_SCRIPT)
      const stateAudit = typeof stateRaw === 'string' ? JSON.parse(stateRaw) : stateRaw
      const stateOk = stateAudit.lang === 'en' && stateAudit.theme === 'light' && stateAudit.french.length === 0 && stateAudit.lowContrast.length === 0
      if (!stateOk) failed = true
      report.updateStates.push({ state: item.name, ok: stateOk, ...stateAudit })
      console.log(`[${stateOk ? 'OK' : 'KO'}] settings update state ${item.name} — french=${stateAudit.french.length} lowContrast=${stateAudit.lowContrast.length}`)
    }

    // Also check the notification panel (backend monitoring titles/messages) opened from the top bar.
    await clickPage('dashboard')
    await evaluate(`(() => { const el = document.querySelector('[data-panel="notifications"]'); if (!el) throw new Error('missing notifications button'); el.click(); return true })()`)
    await sleep(250)
    await nextFrame()
    const panelShot = await shot('10-notifications-panel')
    const panelRaw = await evaluate(AUDIT_SCRIPT)
    const panelAudit = typeof panelRaw === 'string' ? JSON.parse(panelRaw) : panelRaw
    const panelOk = panelAudit.french.length === 0 && panelAudit.lowContrast.length === 0
    if (!panelOk) failed = true
    report.panels.push({ key: 'notifications', screenshot: panelShot, ok: panelOk, ...panelAudit })
    console.log(`[${panelOk ? 'OK' : 'KO'}] notifications panel — french=${panelAudit.french.length} lowContrast=${panelAudit.lowContrast.length}`)
    await evaluate(`(() => { const el = document.querySelector('[data-panel="notifications"]'); if (el) el.click(); return true })()`)

    const switchState = JSON.parse(report.languageThemeSwitch.html)
    if (!langResult.ok || !themeResult.ok || switchState.lang !== 'en' || switchState.theme !== 'light') failed = true
    if (consoleErrors.length > 0) failed = true
  } catch (err) {
    failed = true
    report.error = err instanceof Error ? err.stack || err.message : String(err)
    console.error('Visual test error:', report.error)
  }

  report.ok = !failed
  const reportPath = path.join(outDir, 'report.json')
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
  console.log('Report:', reportPath)
  if (report.error) console.log('Error:', report.error)
  if (consoleErrors.length) console.log('Console errors:', JSON.stringify(consoleErrors, null, 2))
  for (const p of [...report.pages, ...report.panels, ...(report.updateStates || [])]) {
    if (p.french.length) console.log(`French leftovers [${p.key}]:`, JSON.stringify(p.french, null, 2))
    if (p.lowContrast.length) console.log(`Low contrast [${p.key}]:`, JSON.stringify(p.lowContrast, null, 2))
  }
  if (report.settingsSelects) console.log('Settings selects:', report.settingsSelects)
  if (report.initial) console.log('Initial state:', report.initial)
  if (report.languageThemeSwitch) console.log('Switch result:', report.languageThemeSwitch.html)
  return !failed
}

app.whenReady().then(async () => {
  const ok = await main()
  // Small delay so stdout flushes before quitting.
  await sleep(200)
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true })
  } catch {
    // ignore
  }
  app.exit(ok ? 0 : 1)
})

process.on('uncaughtException', (err) => {
  console.error('Uncaught visual test error:', err)
  app.exit(1)
})
