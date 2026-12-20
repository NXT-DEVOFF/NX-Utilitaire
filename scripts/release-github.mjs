// Joint les installateurs Windows à la release GitHub du tag courant (v*) et met à jour
// dans les notes le tableau des tailles et empreintes SHA-256.
// Utilisé par .github/workflows/ci.yml (GH_TOKEN, GH_REPO, GITHUB_REF_NAME).
// Usage local : node scripts/release-github.mjs --dry-run [--body-file <fichier>]
import { spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const bodyFileIndex = args.indexOf('--body-file')
const bodyFile = bodyFileIndex >= 0 ? args[bodyFileIndex + 1] : null

const ASSETS = ['NX-UTILITAIRE-Setup.exe', 'NX-UTILITAIRE-Portable.exe']
const START = '<!-- nx-assets:start -->'
const END = '<!-- nx-assets:end -->'

const tag = process.env.GITHUB_REF_NAME || ''
const repo = process.env.GH_REPO || ''
const token = process.env.GH_TOKEN || ''

function fail(message) {
  console.error('ERREUR : ' + message)
  process.exit(1)
}

function runGh(ghArgs) {
  const res = spawnSync('gh', ghArgs, { encoding: 'utf8', env: process.env })
  if (res.error) throw new Error(`gh introuvable : ${res.error.message}`)
  if (res.status !== 0) {
    throw new Error(`gh ${ghArgs[0]} a échoué (code ${res.status}) : ${(res.stderr || res.stdout || '').trim()}`)
  }
  return res.stdout
}

function api(endpoint) {
  return JSON.parse(runGh(['api', endpoint]))
}

// L’API d’envoi des fichiers utilise un autre hôte (uploads.github.com).
// Un envoi direct par l’API fonctionne aussi pour les releases en brouillon.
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

function apiPatch(endpoint, payload) {
  const tmp = path.join(os.tmpdir(), `nx-release-patch-${process.pid}.json`)
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
  try {
    runGh(['api', '-X', 'PATCH', endpoint, '-H', 'Content-Type: application/json', '--input', tmp])
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

function readAssets() {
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
  const rows = assets.map(
    (a) =>
      `| [\`${a.name}\`](https://github.com/${repoSlug}/releases/download/${relTag}/${a.name}) | ${nbsp(a.size)} octets (${mo(a.size)}) | \`${a.sha256}\` |`
  )
  const powershell = assets.map((a) => `Get-FileHash .\\${a.name} -Algorithm SHA256`).join('\n')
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

function findRelease() {
  for (let page = 1; page <= 20; page++) {
    const list = api(`repos/${repo}/releases?per_page=100&page=${page}`)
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

  let release = findRelease()
  if (!release) {
    console.log(`Aucune release pour ${tag} : création d’un brouillon.`)
    runGh(['release', 'create', tag, '--title', `NX-UTILITAIRE ${tag.replace(/^v/, '')}`, '--generate-notes', '--draft'])
    // L’API « releases/tags » ne renvoie pas les brouillons : on relit la liste complète.
    release = findRelease()
    if (!release) throw new Error(`Brouillon introuvable pour ${tag} après création.`)
  }
  console.log(`Release ${tag} trouvée (id ${release.id}, brouillon=${release.draft}).`)

  for (const a of assets) {
    const existing = (release.assets || []).find((x) => x.name === a.name)
    if (existing) {
      console.log(`Remplacement de ${a.name} (ancien fichier ${existing.id}).`)
      runGh(['api', '-X', 'DELETE', `repos/${repo}/releases/assets/${existing.id}`])
    }
  }
  for (const a of assets) {
    const uploaded = await uploadAsset(release.id, a.name, path.join(root, 'release', a.name))
    console.log(`Fichier envoyé : ${uploaded.name} (${uploaded.size} octets).`)
  }

  const after = api(`repos/${repo}/releases/${release.id}`)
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
  apiPatch(`repos/${repo}/releases/${release.id}`, patch)

  const final = api(`repos/${repo}/releases/${release.id}`)
  if (final.draft) throw new Error('La release est encore en brouillon.')
  for (const a of assets) {
    const remote = (final.assets || []).find((x) => x.name === a.name)
    if (!remote || remote.size !== a.size || remote.state !== 'uploaded') {
      throw new Error(`Fichier non joint après publication : ${a.name}`)
    }
    console.log(`${a.name} : ${nbsp(a.size)} octets, SHA-256 ${a.sha256}`)
  }
  if (!(final.body || '').includes(`\`${assets[0].sha256}\``) || !(final.body || '').includes(`\`${assets[1].sha256}\``)) {
    throw new Error('Les notes de release ne contiennent pas les empreintes attendues.')
  }
  console.log(`Release publiée : ${final.html_url}`)

  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = assets.map((a) => `| \`${a.name}\` | ${nbsp(a.size)} octets (${mo(a.size)}) | \`${a.sha256}\` |`)
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Release ${tag}\n\n| Fichier | Taille | SHA-256 |\n| --- | --- | --- |\n${rows.join('\n')}\n\n${final.html_url}\n`
    )
  }
}

main().catch((err) => fail(err.message))
