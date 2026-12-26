import crypto from 'crypto'
import { once } from 'events'
import fs from 'fs'
import path from 'path'
import { APP_RELEASES_API_URL, APP_REPO_URL, AppUpdateError } from './appUpdateCore'

// GitHub release lookup and secure download for the portable Windows executable.
// The installed (NSIS) build uses electron-updater instead; this module only handles
// the single-file portable build, which stores its executable at a user-chosen path.

export { APP_RELEASES_API_URL }
export const PORTABLE_ASSET_NAME = 'NX-UTILITAIRE-Portable.exe'
const USER_AGENT = 'NX-UTILITAIRE-Updater'

export interface GithubReleaseAsset {
  name: string
  browser_download_url?: string
  size?: number
  digest?: string | null
}

export interface LatestGithubRelease {
  version: string
  tag: string
  notes: string
  publishedAt: string
  htmlUrl: string
  assets: GithubReleaseAsset[]
}

export interface PortableDownloadTarget {
  version: string
  url: string
  size: number
  sha256: string
}

export interface PortableDownloadProgress {
  transferred: number
  total: number
  percent: number
  bytesPerSecond: number
}

export function extractLatestRelease(raw: unknown): LatestGithubRelease {
  if (!raw || typeof raw !== 'object') throw new AppUpdateError('invalid-release', 'Invalid GitHub release payload')
  const item = raw as Record<string, unknown>
  if (item.draft === true || item.prerelease === true) throw new AppUpdateError('not-found', 'Latest release is a draft or prerelease')
  const tag = String(item.tag_name ?? '').trim()
  const match = /^v?(\d+\.\d+\.\d+)$/.exec(tag)
  if (!match) throw new AppUpdateError('invalid-release', `Invalid release tag: ${tag}`)
  const assets: GithubReleaseAsset[] = []
  if (Array.isArray(item.assets)) {
    for (const entry of item.assets) {
      if (!entry || typeof entry !== 'object') continue
      const asset = entry as Record<string, unknown>
      assets.push({
        name: String(asset.name ?? ''),
        browser_download_url: typeof asset.browser_download_url === 'string' ? asset.browser_download_url : undefined,
        size: Number.isFinite(Number(asset.size)) ? Math.max(0, Math.floor(Number(asset.size))) : undefined,
        digest: typeof asset.digest === 'string' ? asset.digest : null
      })
    }
  }
  return {
    version: match[1],
    tag,
    notes: String(item.body ?? '').slice(0, 20000),
    publishedAt: String(item.published_at ?? ''),
    htmlUrl: String(item.html_url ?? ''),
    assets
  }
}

export async function fetchLatestPortableRelease(fetchImpl: typeof fetch): Promise<LatestGithubRelease> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  let res: Response
  try {
    res = await fetchImpl(APP_RELEASES_API_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json, application/json' },
      signal: controller.signal
    })
  } catch (err) {
    if (controller.signal.aborted) throw new AppUpdateError('network', 'GitHub release lookup timed out')
    throw new AppUpdateError('network', err instanceof Error ? err.message : String(err))
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 403 || res.status === 429) throw new AppUpdateError('rate-limit', `GitHub HTTP ${res.status}`)
  if (res.status === 404) throw new AppUpdateError('not-found', 'GitHub HTTP 404')
  if (!res.ok) throw new AppUpdateError('network', `GitHub HTTP ${res.status}`)
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    throw new AppUpdateError('invalid-release', 'GitHub release JSON is invalid')
  }
  return extractLatestRelease(raw)
}

/** Returns the SHA-256 of the portable asset: GitHub asset digest first, release notes table as fallback. */
export function portableAssetSha256(asset: GithubReleaseAsset, notes: string): string {
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest ?? '').trim())
  if (digest) return digest[1].toLowerCase()
  for (const line of notes.split(/\r?\n/)) {
    if (!line.includes(PORTABLE_ASSET_NAME)) continue
    const match = /`([0-9a-f]{64})`/i.exec(line)
    if (match) return match[1].toLowerCase()
  }
  throw new AppUpdateError('checksum-unavailable', 'No SHA-256 fingerprint for the portable asset')
}

export function resolvePortableDownload(release: LatestGithubRelease): PortableDownloadTarget {
  const asset = release.assets.find((item) => item.name === PORTABLE_ASSET_NAME)
  if (!asset) throw new AppUpdateError('no-asset', `Missing asset ${PORTABLE_ASSET_NAME}`)
  const url = String(asset.browser_download_url ?? '')
  try {
    const parsed = new URL(url)
    const repoPath = new URL(APP_REPO_URL).pathname.replace(/\/$/, '')
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com' || !parsed.pathname.startsWith(`${repoPath}/releases/download/`)) {
      throw new Error('unexpected URL')
    }
  } catch {
    throw new AppUpdateError('no-asset', 'Invalid portable asset URL')
  }
  return {
    version: release.version,
    url,
    size: asset.size && asset.size > 0 ? asset.size : 0,
    sha256: portableAssetSha256(asset, release.notes)
  }
}

function isAllowedDownloadHost(rawUrl: string): boolean {
  if (!rawUrl) return true
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'https:' && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'))
  } catch {
    return false
  }
}

/** Downloads the portable executable into destDir, checks its size and SHA-256, then renames the verified .part file. */
export async function downloadPortableUpdate(
  target: PortableDownloadTarget,
  destDir: string,
  fetchImpl: typeof fetch,
  onProgress?: (progress: PortableDownloadProgress) => void
): Promise<string> {
  await fs.promises.mkdir(destDir, { recursive: true })
  const finalPath = path.join(destDir, `NX-UTILITAIRE-Portable-${target.version}.exe`)
  const partPath = `${finalPath}.part`
  await fs.promises.rm(partPath, { force: true })

  const controller = new AbortController()
  let idleTimer = setTimeout(() => controller.abort(), 60000)
  const resetIdleTimer = (): void => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(), 60000)
  }

  try {
    let res: Response
    try {
      res = await fetchImpl(target.url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream' },
        redirect: 'follow',
        signal: controller.signal
      })
    } catch (err) {
      if (controller.signal.aborted) throw new AppUpdateError('network', 'Download timed out')
      throw new AppUpdateError('network', err instanceof Error ? err.message : String(err))
    }
    if (!res.ok || !res.body) {
      throw new AppUpdateError(res.status === 404 ? 'no-asset' : 'download', `Download HTTP ${res.status}`)
    }
    if (!isAllowedDownloadHost(res.url)) throw new AppUpdateError('download', `Unexpected download host: ${res.url}`)

    const headerSize = Number(res.headers.get('content-length') || 0)
    const total = target.size > 0 ? target.size : Number.isFinite(headerSize) && headerSize > 0 ? headerSize : 0
    const hash = crypto.createHash('sha256')
    const file = fs.createWriteStream(partPath, { flags: 'wx' })
    const closed = new Promise<void>((resolve, reject) => {
      file.once('error', reject)
      file.once('finish', () => resolve())
    })
    closed.catch(() => undefined)

    let transferred = 0
    let sampleBytes = 0
    let sampleTime = Date.now()
    let lastEmit = 0
    let speed = 0
    try {
      const reader = res.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        resetIdleTimer()
        const chunk = Buffer.from(value)
        hash.update(chunk)
        if (!file.write(chunk)) await once(file, 'drain')
        transferred += chunk.length
        const now = Date.now()
        const windowMs = now - sampleTime
        if (windowMs >= 250) {
          speed = windowMs > 0 ? ((transferred - sampleBytes) * 1000) / windowMs : 0
          sampleBytes = transferred
          sampleTime = now
        }
        if (now - lastEmit >= 200 || (total > 0 && transferred >= total)) {
          lastEmit = now
          onProgress?.({
            transferred,
            total,
            percent: total > 0 ? Math.min(99.9, (transferred / total) * 100) : 0,
            bytesPerSecond: Math.max(0, Math.round(speed))
          })
        }
      }
      file.end()
      await closed
    } catch (err) {
      file.destroy()
      await closed.catch(() => undefined)
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined)
      if (err instanceof AppUpdateError) throw err
      throw new AppUpdateError(controller.signal.aborted ? 'network' : 'download', err instanceof Error ? err.message : String(err))
    }

    const digest = hash.digest('hex')
    if (total > 0 && transferred !== total) {
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined)
      throw new AppUpdateError('download', `Size mismatch: ${transferred} != ${total}`)
    }
    if (digest !== target.sha256) {
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined)
      throw new AppUpdateError('checksum', `SHA-256 mismatch: ${digest}`)
    }
    await fs.promises.rm(finalPath, { force: true })
    await fs.promises.rename(partPath, finalPath)
    return finalPath
  } finally {
    clearTimeout(idleTimer)
  }
}

/**
 * PowerShell helper launched detached before the app exits. It waits for both the Electron
 * process and its portable launcher to exit, swaps the executable with a backup rollback,
 * then restarts the new version when requested. Paths are passed as arguments, never
 * interpolated into the script text.
 */
export const PORTABLE_UPDATE_SCRIPT = String.raw`param(
  [Parameter(Mandatory = $true)][int]$MainPid,
  [Parameter(Mandatory = $true)][int]$LauncherPid,
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$Target,
  [switch]$Restart
)
$ErrorActionPreference = 'Stop'
$logFile = Join-Path (Split-Path -Parent $PSCommandPath) 'portable-update.log'
function Write-UpdateLog([string]$Message) {
  try { Add-Content -LiteralPath $logFile -Value ((Get-Date).ToString('o') + ' ' + $Message) } catch {}
}
function Test-ProcessAlive([int]$ProcessId) {
  if ($ProcessId -le 0) { return $false }
  return [bool](Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}
function Wait-ForExit([int]$ProcessId, [int]$Loops) {
  for ($i = 0; $i -lt $Loops; $i++) {
    if (-not (Test-ProcessAlive $ProcessId)) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return -not (Test-ProcessAlive $ProcessId)
}
try {
  Write-UpdateLog "Waiting for NX-UTILITAIRE to exit before installing $($Target)"
  if (-not (Wait-ForExit $MainPid 240)) { throw 'main process still running' }
  if (-not (Wait-ForExit $LauncherPid 60)) { throw 'portable launcher still running' }
  if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw 'downloaded update is missing' }
  $backup = $Target + '.old'
  $moved = $false
  if (Test-Path -LiteralPath $Target -PathType Leaf) {
    for ($i = 0; $i -lt 60; $i++) {
      try {
        if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue }
        Move-Item -LiteralPath $Target -Destination $backup -Force
        $moved = $true
        break
      } catch {
        Start-Sleep -Milliseconds 500
      }
    }
    if (-not $moved) { throw 'cannot replace the running portable file' }
  }
  try {
    Copy-Item -LiteralPath $Source -Destination $Target -Force
    if ((Get-Item -LiteralPath $Target).Length -ne (Get-Item -LiteralPath $Source).Length) { throw 'copied file size mismatch' }
  } catch {
    Write-UpdateLog ("Copy failed: " + $_.Exception.Message)
    try {
      if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Force -ErrorAction SilentlyContinue }
      if ($moved -and (Test-Path -LiteralPath $backup)) { Move-Item -LiteralPath $backup -Destination $Target -Force }
    } catch {}
    exit 1
  }
  if ($moved) { Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $Source -Force -ErrorAction SilentlyContinue
  Write-UpdateLog "Update installed at $($Target)"
  if ($Restart) { Start-Process -FilePath $Target }
} catch {
  Write-UpdateLog ("Update failed: " + $_.Exception.Message)
  exit 1
}
`
