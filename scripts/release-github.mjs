// Joint les installateurs Windows à la release GitHub du tag courant (v*) et met à jour
// dans les notes le tableau des tailles et empreintes SHA-256.
// Utilisé par .github/workflows/ci.yml (GH_TOKEN, GH_REPO, GITHUB_REF_NAME).
// Toutes les opérations passent par l’API REST GitHub (fetch), brouillons inclus.
// Usage local : node scripts/release-github.mjs --dry-run [--body-file <fichier>]
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const bodyFileIndex = args.indexOf('--body-file')
const bodyFile = bodyFileIndex >= 0 ? args[bodyFileIndex + 1] : null

const APP_ASSETS = ['NX-UTILITAIRE-Setup.exe', 'NX-UTILITAIRE-Portable.exe']
// Fichiers lus par electron-updater : latest.yml (version + empreinte SHA-512) et le
// blockmap du Setup (téléchargement différentiel). Ils sont joints sans figurer dans le tableau.
const UPDATE_ASSETS = ['latest.yml', 'NX-UTILITAIRE-Setup.exe.blockmap']
const ASSETS = [...APP_ASSETS, ...UPDATE_ASSETS]
const START = '<!-- nx-assets:start -->'
const END = '<!-- nx-assets:end -->'

const tag = process.env.GITHUB_REF_NAME || ''
const repo = process.env.GH_REPO || ''
const token = process.env.GH_TOKEN || ''

function fail(message) {
  console.error('ERREUR : ' + message)
  process.exit(1)
}

async function api(method, endpoint, payload) {
  const res = await fetch(`https://api.github.com/${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(payload ? { 'Content-Type': 'application/json' } : {})
    },
    body: payload ? JSON.stringify(payload) : undefined
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`API ${method} ${endpoint} : HTTP ${res.status} ${text.slice(0, 300)}`)
  return text.trim() ? JSON.parse(text) : null
}

// L’API d’envoi des fichiers utilise un autre hôte (uploads.github.com).
async function uploadAsset(releaseId, name, filePath) {
  const buf = fs.readFileSync(filePath)
  const url = `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/octet-stream',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: buf
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Envoi de ${name} : HTTP ${res.status} ${text.slice(0, 300)}`)
  return JSON.parse(text)
}

// Vérifie que latest.yml correspond bien au Setup construit (version, cible et SHA-512).
function validateUpdaterMetadata() {
  const ymlPath = path.join(root, 'release', 'latest.yml')
  const setupPath = path.join(root, 'release', 'NX-UTILITAIRE-Setup.exe')
  const text = fs.readFileSync(ymlPath, 'utf8')
  const version = /^version:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(text)?.[1]?.trim() || ''
  const target = /^path:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(text)?.[1]?.trim() || ''
  const ymlSha = /^sha512:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(text)?.[1]?.trim() || ''
  if (!version) throw new Error('latest.yml ne contient pas de version.')
  if (target !== 'NX-UTILITAIRE-Setup.exe') {
    throw new Error(`latest.yml pointe vers « ${target || 'aucun fichier'} » au lieu de NX-UTILITAIRE-Setup.exe.`)
  }
  if (tag && version !== tag.replace(/^v/, '')) {
    throw new Error(`Version de latest.yml (${version}) différente du tag (${tag}).`)
  }
  const setupBuf = fs.readFileSync(setupPath)
  const expectedSha = crypto.createHash('sha512').update(setupBuf).digest('base64')
  if (ymlSha !== expectedSha) throw new Error('Empreinte sha512 de latest.yml différente de NX-UTILITAIRE-Setup.exe.')
  // electron-updater uses the per-file entry (files[0].sha512) for the actual download check.
  const fileBlock = /files:\s*\n\s*-\s*url:\s*['"]?([^'"\r\n]+)['"]?\s*\n\s*sha512:\s*['"]?([^'"\r\n]+)['"]?\s*\n\s*size:\s*(\d+)/.exec(text)
  if (!fileBlock) throw new Error('latest.yml ne décrit pas le fichier Setup.')
  if (fileBlock[1].trim() !== 'NX-UTILITAIRE-Setup.exe') {
    throw new Error(`latest.yml décrit « ${fileBlock[1].trim()} » au lieu de NX-UTILITAIRE-Setup.exe.`)
  }
  if (fileBlock[2].trim() !== expectedSha) {
    throw new Error('Empreinte sha512 de files[0] dans latest.yml différente de NX-UTILITAIRE-Setup.exe.')
  }
  if (Number(fileBlock[3]) !== setupBuf.length) {
    throw new Error('Taille de files[0] dans latest.yml différente de NX-UTILITAIRE-Setup.exe.')
  }
}

function readAssets() {
  validateUpdaterMetadata()
  return ASSETS.map((name) => {
    const file = path.join(root, 'release', name)
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      throw new Error(`Fichier manquant ou vide : release/${name}`)
    }
    const buf = fs.readFileSync(file)
    return {
      name,
      size: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex')
    }
  })
}

const nbsp = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f')
const mo = (n) => (n / 1048576).toFixed(1).replace('.', ',') + ' Mo'

function buildBlock(repoSlug, relTag, assets) {
  const tableAssets = assets.filter((a) => APP_ASSETS.includes(a.name))
  const rows = tableAssets.map(
    (a) =>
      `| [\`${a.name}\`](https://github.com/${repoSlug}/releases/download/${relTag}/${a.name}) | ${nbsp(a.size)} octets (${mo(a.size)}) | \`${a.sha256}\` |`
  )
  const powershell = tableAssets.map((a) => `Get-FileHash .\\${a.name} -Algorithm SHA256`).join('\n')
  return `${START}
### Fichiers téléchargeables

| Fichier | Taille | SHA-256 |
| --- | --- | --- |
${rows.join('\n')}

Vérification sous Windows (PowerShell) :

\`\`\`powershell
${powershell}
\`\`\`

La valeur affichée doit être identique à la colonne SHA-256 ci-dessus.

Les métadonnées de mise à jour automatique (\`latest.yml\` et \`NX-UTILITAIRE-Setup.exe.blockmap\`) sont aussi jointes à la release ; elles ne figurent pas dans le tableau ci-dessus.
${END}`
}

// Remplace le bloc balisé s'il existe, sinon la section « ### Fichiers téléchargeables »
// déjà présente (notes rédigées à la main), sinon ajoute le bloc à la fin.
function updateBody(body, block) {
  const current = body || ''
  const marked = new RegExp(`${START}[\\s\\S]*?${END}`)
  if (marked.test(current)) return current.replace(marked, () => block)
  const heading = /^### Fichiers téléchargeables\s*$/m.exec(current)
  if (heading) {
    const start = heading.index
    const afterHeading = start + heading[0].length
    const next = /^#{2,3} /m.exec(current.slice(afterHeading))
    const end = next ? afterHeading + next.index : current.length
    const before = current.slice(0, start).replace(/\s+$/, '')
    const after = current.slice(end).replace(/^\s+/, '')
    const parts = [before, block, after.replace(/\s+$/, '')].filter(Boolean)
    return parts.join('\n\n') + '\n'
  }
  const trimmed = current.replace(/\s+$/, '')
  return (trimmed ? `${trimmed}\n\n` : '') + block + '\n'
}

async function findRelease() {
  for (let page = 1; page <= 20; page++) {
    const list = await api('GET', `repos/${repo}/releases?per_page=100&page=${page}`)
    if (!Array.isArray(list)) throw new Error('Réponse inattendue de l’API releases.')
    const found = list.find((r) => r.tag_name === tag)
    if (found) return found
    if (list.length < 100) return null
  }
  return null
}

async function main() {
  const assets = readAssets()
  if (dryRun) {
    const block = buildBlock(repo || 'NXT-DEVOFF/NX-Utilitaire', tag || 'v1.0.0', assets)
    if (bodyFile) process.stdout.write(updateBody(fs.readFileSync(bodyFile, 'utf8'), block))
    else process.stdout.write(block + '\n')
    return
  }
  if (!tag || !repo || !token) {
    fail('GITHUB_REF_NAME, GH_REPO et GH_TOKEN sont requis.')
  }
  if (!tag.startsWith('v')) fail(`Le tag ${tag} ne commence pas par v.`)

  let release = await findRelease()
  if (!release) {
    console.log(`Aucune release pour ${tag} : création d’un brouillon.`)
    release = await api('POST', `repos/${repo}/releases`, {
      tag_name: tag,
      name: `NX-UTILITAIRE ${tag.replace(/^v/, '')}`,
      draft: true,
      prerelease: false,
      generate_release_notes: true
    })
    if (!release || !release.id) throw new Error(`Création du brouillon impossible pour ${tag}.`)
  }
  console.log(`Release ${tag} trouvée (id ${release.id}, brouillon=${release.draft}).`)

  for (const a of assets) {
    const existing = (release.assets || []).find((x) => x.name === a.name)
    if (existing) {
      console.log(`Remplacement de ${a.name} (ancien fichier ${existing.id}).`)
      await api('DELETE', `repos/${repo}/releases/assets/${existing.id}`)
    }
  }
  for (const a of assets) {
    const uploaded = await uploadAsset(release.id, a.name, path.join(root, 'release', a.name))
    console.log(`Fichier envoyé : ${uploaded.name} (${uploaded.size} octets).`)
  }

  const after = await api('GET', `repos/${repo}/releases/${release.id}`)
  for (const a of assets) {
    const remote = (after.assets || []).find((x) => x.name === a.name)
    if (!remote || remote.size !== a.size) throw new Error(`Fichier joint manquant ou de taille différente : ${a.name}`)
    if (remote.digest && remote.digest !== `sha256:${a.sha256}`) {
      throw new Error(`Empreinte distante différente pour ${a.name} : ${remote.digest}`)
    }
  }

  const newBody = updateBody(after.body, buildBlock(repo, tag, assets))
  const patch = { body: newBody }
  if (after.draft) {
    // Publie le brouillon (créé par ce workflow ou laissé par une exécution interrompue).
    patch.draft = false
    patch.make_latest = 'true'
  }
  await api('PATCH', `repos/${repo}/releases/${release.id}`, patch)

  const final = await api('GET', `repos/${repo}/releases/${release.id}`)
  if (final.draft) throw new Error('La release est encore en brouillon.')
  for (const a of assets) {
    const remote = (final.assets || []).find((x) => x.name === a.name)
    if (!remote || remote.size !== a.size || remote.state !== 'uploaded') {
      throw new Error(`Fichier non joint après publication : ${a.name}`)
    }
    console.log(`${a.name} : ${nbsp(a.size)} octets, SHA-256 ${a.sha256}`)
  }
  for (const name of APP_ASSETS) {
    const asset = assets.find((a) => a.name === name)
    if (!asset || !(final.body || '').includes(`\`${asset.sha256}\``)) {
      throw new Error(`Les notes de release ne contiennent pas l’empreinte attendue pour ${name}.`)
    }
  }
  console.log(`Release publiée : ${final.html_url}`)

  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = assets
      .filter((a) => APP_ASSETS.includes(a.name))
      .map((a) => `| \`${a.name}\` | ${nbsp(a.size)} octets (${mo(a.size)}) | \`${a.sha256}\` |`)
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Release ${tag}\n\n| Fichier | Taille | SHA-256 |\n| --- | --- | --- |\n${rows.join('\n')}\n\n${final.html_url}\n`
    )
  }
}

main().catch((err) => fail(err.message))
