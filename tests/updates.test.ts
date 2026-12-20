import { afterEach, describe, expect, it, vi } from 'vitest'
import { compareVersions, githubReleases, phpMyAdminVersions } from '../src/main/updates/versionService'

const jsonResponse = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Versions officielles et mises à jour', () => {
  it('githubReleases : ignore brouillons, préversions et tags invalides, puis trie par version décroissante', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([
        { tag_name: 'v1.9.0', draft: false, prerelease: false, published_at: '2025-01-01T00:00:00Z' },
        { tag_name: 'v1.15.3', draft: false, prerelease: false, published_at: '2025-11-30T00:00:00Z', body: 'notes' },
        { tag_name: 'v1.16.0-rc.1', draft: false, prerelease: true },
        { tag_name: 'v1.14.0', draft: true, prerelease: false },
        { tag_name: 'nightly', draft: false, prerelease: false },
        { tag_name: 'v1.10.0', draft: false, prerelease: false, published_at: '2025-06-01T00:00:00Z' }
      ])
    )
    vi.stubGlobal('fetch', fetchMock)
    const rel = await githubReleases('nx-test/sort', 10)
    expect(rel.map((r) => r.tag)).toEqual(['v1.15.3', 'v1.10.0', 'v1.9.0'])
    expect(rel[0].version).toBe('1.15.3')
    expect(rel[0].publishedAt).toBe('2025-11-30T00:00:00Z')
    expect(rel[0].notes).toBe('notes')
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://api.github.com/repos/nx-test/sort/releases')
  })

  it('met en cache les releases et applique la limite demandée', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([
        { tag_name: 'v2.0.0', draft: false, prerelease: false },
        { tag_name: 'v1.15.3', draft: false, prerelease: false }
      ])
    )
    vi.stubGlobal('fetch', fetchMock)
    const first = await githubReleases('nx-test/cache', 1)
    const second = await githubReleases('nx-test/cache', 5)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(first).toHaveLength(1)
    expect(second.map((r) => r.tag)).toEqual(['v2.0.0', 'v1.15.3'])
  })

  it('signale les erreurs de l’API GitHub et les réponses inattendues', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'rate limit' }, 403)))
    await expect(githubReleases('nx-test/forbidden')).rejects.toThrow(/Limite de l’API GitHub/)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ not: 'an array' })))
    await expect(githubReleases('nx-test/bad')).rejects.toThrow(/Réponse inattendue/)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([{ tag_name: 'nightly', draft: false, prerelease: false }])))
    await expect(githubReleases('nx-test/empty')).rejects.toThrow(/Aucune version stable/)
  })

  it('phpMyAdmin : garde uniquement les versions 5.x.y officielles, sans doublon', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          version: '5.2.3',
          date: '2025-10-08',
          releases: [
            { version: '5.2.3', date: '2025-10-08' },
            { version: '5.2.2', date: '2025-04-08' },
            { version: '4.9.0', date: '2020-01-01' },
            { version: '6.0.0-dev', date: '2026-01-01' }
          ]
        })
      )
    )
    const list = await phpMyAdminVersions()
    expect(list.map((l) => l.version)).toEqual(['5.2.3', '5.2.2'])
  })

  it('compareVersions : négatif si a est plus ancien, positif si a est plus récent, 0 si égal', () => {
    expect(compareVersions('1.15.3', '2.0.0')).toBeLessThan(0)
    expect(compareVersions('2.0.0', '1.15.3')).toBeGreaterThan(0)
    expect(compareVersions('1.15.3', '1.15.3')).toBe(0)
    expect(compareVersions('1.9.0', '1.10.0')).toBeLessThan(0)
    // Usage réel : installed < latest => mise à jour disponible.
    expect(compareVersions('1.15.3', '2.0.0') < 0).toBe(true)
    expect(compareVersions('2.0.0', '1.15.3') < 0).toBe(false)
  })
})
