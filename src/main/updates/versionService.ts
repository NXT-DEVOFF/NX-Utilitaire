// Fetches real, official versions from GitHub releases and vendor endpoints.
// No version is ever invented: if the source is unreachable, an error is raised.

export interface GithubRelease {
  tag: string
  version: string
  name: string
  notes: string
  publishedAt: string
}

const cache = new Map<string, { at: number; releases: GithubRelease[] }>()
const CACHE_MS = 10 * 60 * 1000
const UA = 'NX-UTILITAIRE/1.0'

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10))
  const pb = b.replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0
    const y = Number.isFinite(pb[i]) ? pb[i] : 0
    if (x !== y) return y - x
  }
  return 0
}

async function fetchJson(url: string, timeoutMs = 15000): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json, application/json' },
      signal: controller.signal
    })
    if (!res.ok) {
      if (res.status === 403 || res.status === 429) throw new Error('Limite de l’API GitHub atteinte. Réessayez dans quelques minutes.')
      throw new Error(`Source officielle indisponible (HTTP ${res.status}).`)
    }
    return (await res.json()) as unknown
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('Délai dépassé en contactant la source officielle des versions.')
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export async function githubReleases(repo: string, limit = 5): Promise<GithubRelease[]> {
  const cached = cache.get(repo)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.releases.slice(0, limit)
  const raw = await fetchJson(`https://api.github.com/repos/${repo}/releases?per_page=20`)
  if (!Array.isArray(raw)) throw new Error('Réponse inattendue de l’API GitHub.')
  const releases: GithubRelease[] = []
  for (const item of raw as Record<string, unknown>[]) {
    if (item.draft === true || item.prerelease === true) continue
    const tag = String(item.tag_name ?? '')
    if (!/^v?\d+\.\d+\.\d+/.test(tag)) continue
    releases.push({
      tag,
      version: tag.replace(/^v/i, ''),
      name: String(item.name ?? tag),
      notes: String(item.body ?? '').slice(0, 1500),
      publishedAt: String(item.published_at ?? '')
    })
  }
  releases.sort((a, b) => compareSemver(a.version, b.version))
  if (releases.length === 0) throw new Error('Aucune version stable trouvée dans les releases officielles.')
  cache.set(repo, { at: Date.now(), releases })
  return releases.slice(0, limit)
}

export async function phpMyAdminVersions(): Promise<{ version: string; date: string }[]> {
  const raw = (await fetchJson('https://www.phpmyadmin.net/home_page/version.json')) as {
    version?: string
    date?: string
    releases?: { version: string; date: string }[]
  }
  const out: { version: string; date: string }[] = []
  if (raw.version) out.push({ version: raw.version, date: raw.date ?? '' })
  for (const rel of raw.releases ?? []) {
    if (/^5\.\d+\.\d+$/.test(rel.version) && !out.some((o) => o.version === rel.version)) {
      out.push({ version: rel.version, date: rel.date })
    }
  }
  return out.slice(0, 5)
}

export function compareVersions(a: string, b: string): number {
  // Negative when a is older than b, positive when a is newer, 0 when equal.
  return compareSemver(b, a)
}
