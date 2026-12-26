import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppUpdateManager, type AppUpdaterLike } from '../src/main/updates/appUpdateManager'
import { APP_UPDATE_ERROR_MESSAGES, AppUpdateError, describeAppUpdateError } from '../src/main/updates/appUpdateCore'
import {
  APP_RELEASES_API_URL,
  PORTABLE_ASSET_NAME,
  PORTABLE_UPDATE_SCRIPT,
  extractLatestRelease,
  fetchLatestPortableRelease,
  portableAssetSha256,
  resolvePortableDownload
} from '../src/main/updates/portableUpdate'
import { EN_DICTIONARY } from '../src/renderer/src/i18n'
import type { AppUpdateStatus } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-app-update-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

interface FakeUpdater extends AppUpdaterLike {
  handlers: Map<string, (...args: any[]) => void>
  checkForUpdates: ReturnType<typeof vi.fn>
  quitAndInstall: ReturnType<typeof vi.fn>
  emit(event: string, ...args: any[]): void
}

function createFakeUpdater(): FakeUpdater {
  const handlers = new Map<string, (...args: any[]) => void>()
  const updater: FakeUpdater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: true,
    allowDowngrade: true,
    disableWebInstaller: false,
    handlers,
    on: (event: string, listener: (...args: any[]) => void) => {
      handlers.set(event, listener)
      return updater
    },
    checkForUpdates: vi.fn(async () => null),
    quitAndInstall: vi.fn(),
    emit: (event: string, ...args: any[]) => {
      handlers.get(event)?.(...args)
    }
  }
  return updater
}

function makeInstalledManager() {
  const userData = makeTempDir()
  const updater = createFakeUpdater()
  const events: AppUpdateStatus[] = []
  const audits: { action: string; detail: string }[] = []
  const app = {
    isPackaged: true,
    getVersion: () => '1.2.0',
    getPath: () => userData,
    quit: vi.fn(),
    on: vi.fn(() => app)
  }
  const manager = new AppUpdateManager({
    app,
    autoUpdater: updater,
    env: {} as NodeJS.ProcessEnv,
    platform: 'win32',
    audit: (action, detail) => audits.push({ action, detail }),
    emit: (update) => events.push(update),
    openExternal: vi.fn(async () => undefined)
  })
  manager.init({ autoCheck: false })
  return { manager, updater, app, events, audits, userData }
}

describe('Mises à jour de l’application (version installée, electron-updater)', () => {
  it('configure electron-updater, suit le téléchargement automatique et installe avec redémarrage', async () => {
    const { manager, updater, events, audits } = makeInstalledManager()
    expect(manager.getStatus()).toMatchObject({
      state: 'idle',
      mode: 'installed',
      currentVersion: '1.2.0',
      autoCheck: true,
      canCheck: true,
      canInstall: false,
      installOnQuit: false
    })
    expect(updater.autoDownload).toBe(true)
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(updater.allowPrerelease).toBe(false)
    expect(updater.allowDowngrade).toBe(false)
    expect(updater.disableWebInstaller).toBe(true)
    expect(updater.handlers.has('download-progress')).toBe(true)
    expect(updater.handlers.has('update-downloaded')).toBe(true)

    let finishCheck!: () => void
    updater.checkForUpdates.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishCheck = resolve
        })
    )
    const pending = manager.check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(manager.getStatus().state).toBe('checking')

    updater.emit('update-available', { version: '1.3.0' })
    expect(manager.getStatus()).toMatchObject({ state: 'downloading', latestVersion: '1.3.0', percent: 0 })

    updater.emit('download-progress', { percent: 42.26, transferred: 1000, total: 2000, bytesPerSecond: 512.4 })
    expect(manager.getStatus()).toMatchObject({ state: 'downloading', percent: 42.3, transferred: 1000, total: 2000, bytesPerSecond: 512 })

    updater.emit('update-downloaded', { version: '1.3.0' })
    expect(manager.getStatus()).toMatchObject({
      state: 'downloaded',
      latestVersion: '1.3.0',
      percent: 100,
      canInstall: true,
      installOnQuit: true
    })
    finishCheck()
    const result = await pending
    expect(result.state).toBe('downloaded')
    expect(events.some((e) => e.state === 'downloading')).toBe(true)
    expect(events.some((e) => e.state === 'downloaded')).toBe(true)
    expect(audits.some((a) => a.action === 'app.update.downloaded')).toBe(true)

    // A second check is ignored while an update is ready.
    await manager.check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)

    await manager.install()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true)
    expect(audits.some((a) => a.action === 'app.update.install')).toBe(true)
  })

  it('gère un rejet de downloadPromise sans rejet non géré pendant le téléchargement automatique', async () => {
    const { manager, updater } = makeInstalledManager()
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
      return { downloadPromise: Promise.reject(new Error('network dropped during download')) }
    })
    const result = await manager.check()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(result.state).toBe('error')
    expect(result.error).toBe(APP_UPDATE_ERROR_MESSAGES.network)
  })

  it('signale une application à jour sans téléchargement', async () => {
    const { manager, updater } = makeInstalledManager()
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-not-available', { version: '1.2.0' })
      return null
    })
    const result = await manager.check()
    expect(result).toMatchObject({
      state: 'up-to-date',
      currentVersion: '1.2.0',
      latestVersion: '1.2.0',
      percent: 0,
      canInstall: false,
      installOnQuit: false
    })
    expect(result.lastCheckedAt).not.toBe('')
  })

  it('traduit les erreurs techniques en message clair et n’installe rien sans mise à jour prête', async () => {
    const { manager, updater, audits } = makeInstalledManager()
    updater.checkForUpdates.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
    const result = await manager.check()
    expect(result.state).toBe('error')
    expect(result.error).toBe(APP_UPDATE_ERROR_MESSAGES.network)
    expect(result.error).not.toContain('net::')
    expect(result.canInstall).toBe(false)
    expect(audits.filter((a) => a.action === 'app.update.failed')).toHaveLength(1)

    // The same failure emitted by autoUpdater (for example during a background download) is not logged twice.
    updater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
    expect(audits.filter((a) => a.action === 'app.update.failed')).toHaveLength(1)

    await expect(manager.install()).rejects.toMatchObject({ code: 'not-ready' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('classe les erreurs connues et traduit tous les messages d’erreur en anglais', () => {
    expect(describeAppUpdateError(new AppUpdateError('checksum'))).toBe(APP_UPDATE_ERROR_MESSAGES.checksum)
    expect(describeAppUpdateError(new Error('New version 1.3.0 is not signed by the application owner'))).toBe(APP_UPDATE_ERROR_MESSAGES.signature)
    expect(describeAppUpdateError(new Error('sha512 checksum mismatch'))).toBe(APP_UPDATE_ERROR_MESSAGES.checksum)
    expect(describeAppUpdateError(new Error('Unable to find latest version on GitHub: HttpError: 404'))).toBe(APP_UPDATE_ERROR_MESSAGES['not-found'])
    expect(describeAppUpdateError(new Error('HttpError: 403 rate limit'))).toBe(APP_UPDATE_ERROR_MESSAGES['rate-limit'])
    expect(describeAppUpdateError(new Error('EACCES: permission denied'))).toBe(APP_UPDATE_ERROR_MESSAGES.permission)
    expect(describeAppUpdateError(new Error("ENOENT: no such file app-update.yml"))).toBe(APP_UPDATE_ERROR_MESSAGES.config)
    expect(describeAppUpdateError(new Error('getaddrinfo ENOTFOUND github.com'))).toBe(APP_UPDATE_ERROR_MESSAGES.network)
    expect(describeAppUpdateError(new Error('something odd'))).toBe(APP_UPDATE_ERROR_MESSAGES.unknown)
    for (const message of Object.values(APP_UPDATE_ERROR_MESSAGES)) {
      expect(EN_DICTIONARY[message], `Traduction anglaise manquante : ${message}`).toBeTypeOf('string')
    }
  })

  it('désactive la vérification en mode développement', async () => {
    const userData = makeTempDir()
    const updater = createFakeUpdater()
    const app = { isPackaged: false, getVersion: () => '1.2.0', getPath: () => userData, quit: vi.fn(), on: vi.fn() }
    const manager = new AppUpdateManager({ app, autoUpdater: updater, env: {} as NodeJS.ProcessEnv, platform: 'win32' })
    manager.init({ autoCheck: false })
    expect(manager.getStatus()).toMatchObject({ state: 'unsupported', mode: 'development', autoCheck: false, canCheck: false })
    expect(updater.autoDownload).toBe(false)
    await manager.check()
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    await expect(manager.install()).rejects.toMatchObject({ code: 'not-ready' })
  })
})

describe('Mises à jour de la version portable depuis GitHub', () => {
  function portableRelease(version: string, content: Buffer, digest = true) {
    const sha256 = crypto.createHash('sha256').update(content).digest('hex')
    return {
      tag_name: `v${version}`,
      draft: false,
      prerelease: false,
      body: 'Release notes',
      published_at: '2026-12-24T00:00:00Z',
      html_url: `https://github.com/NXT-DEVOFF/NX-Utilitaire/releases/tag/v${version}`,
      assets: [
        {
          name: PORTABLE_ASSET_NAME,
          browser_download_url: `https://github.com/NXT-DEVOFF/NX-Utilitaire/releases/download/v${version}/${PORTABLE_ASSET_NAME}`,
          size: content.length,
          digest: digest ? `sha256:${sha256}` : null
        }
      ]
    }
  }

  function makePortableManager(content: Buffer, target: string, fetchImpl: typeof fetch, spawnImpl?: any) {
    const userData = makeTempDir()
    const updater = createFakeUpdater()
    const audits: { action: string; detail: string }[] = []
    const events: AppUpdateStatus[] = []
    let beforeQuit: (() => void) | null = null
    const app = {
      isPackaged: true,
      getVersion: () => '1.2.0',
      getPath: () => userData,
      quit: vi.fn(),
      on: vi.fn((event: string, listener: () => void) => {
        if (event === 'before-quit') beforeQuit = listener
        return app
      })
    }
    const manager = new AppUpdateManager({
      app,
      autoUpdater: updater,
      env: { PORTABLE_EXECUTABLE_FILE: target } as NodeJS.ProcessEnv,
      platform: 'win32',
      fetchImpl,
      audit: (action, detail) => audits.push({ action, detail }),
      emit: (update) => events.push(update),
      spawnImpl: spawnImpl ?? vi.fn(() => ({ unref: vi.fn(), on: vi.fn() }))
    })
    manager.init({ autoCheck: false })
    return { manager, app, userData, audits, events, getBeforeQuit: () => beforeQuit }
  }

  function portableFetch(release: unknown, content: Buffer) {
    return vi.fn(async (input: any) => {
      const url = String(input)
      if (url === APP_RELEASES_API_URL) return new Response(JSON.stringify(release), { status: 200 })
      if (url.includes(PORTABLE_ASSET_NAME)) {
        return new Response(content, { status: 200, headers: { 'Content-Length': String(content.length) } })
      }
      throw new Error(`Unexpected URL: ${url}`)
    }) as unknown as typeof fetch
  }

  it('télécharge le nouvel exécutable portable, vérifie son SHA-256, puis lance le remplacement avec redémarrage', async () => {
    const base = makeTempDir()
    const target = path.join(base, PORTABLE_ASSET_NAME)
    fs.writeFileSync(target, 'old portable executable')
    const content = Buffer.from('new portable executable bytes')
    const release = portableRelease('1.3.0', content)
    const fetchMock = portableFetch(release, content)
    const spawnImpl = vi.fn(() => ({ unref: vi.fn(), on: vi.fn() }))
    const { manager, app, userData, events, audits } = makePortableManager(content, target, fetchMock, spawnImpl)

    expect(manager.getStatus()).toMatchObject({ state: 'idle', mode: 'portable', canCheck: true })
    const result = await manager.check()
    expect(result).toMatchObject({
      state: 'downloaded',
      mode: 'portable',
      latestVersion: '1.3.0',
      percent: 100,
      transferred: content.length,
      total: content.length,
      canInstall: true,
      installOnQuit: true,
      error: ''
    })
    expect(events.some((e) => e.state === 'downloading')).toBe(true)
    expect(audits.some((a) => a.action === 'app.update.downloaded')).toBe(true)
    const downloaded = path.join(userData, 'updates', `NX-UTILITAIRE-Portable-1.3.0.exe`)
    expect(fs.existsSync(downloaded)).toBe(true)
    expect(fs.readFileSync(downloaded).equals(content)).toBe(true)
    expect(fs.existsSync(`${downloaded}.part`)).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await manager.install()
    expect(app.quit).toHaveBeenCalledTimes(1)
    expect(spawnImpl).toHaveBeenCalledTimes(1)
    const [command, args, options] = spawnImpl.mock.calls[0] as unknown as [string, string[], Record<string, unknown>]
    expect(command).toBe('powershell.exe')
    expect(options).toMatchObject({ detached: true, windowsHide: true, stdio: 'ignore' })
    expect(args).toContain('-Restart')
    expect(args[args.indexOf('-Source') + 1]).toBe(downloaded)
    expect(args[args.indexOf('-Target') + 1]).toBe(target)
    expect(args[args.indexOf('-MainPid') + 1]).toBe(String(process.pid))
    expect(args).toContain('-LauncherPid')
    const script = path.join(userData, 'updates', 'apply-portable-update.ps1')
    expect(fs.readFileSync(script, 'utf8')).toBe(PORTABLE_UPDATE_SCRIPT)
    expect(audits.some((a) => a.action === 'app.update.install')).toBe(true)
  })

  it('installe la mise à jour portable à la fermeture sans relancer l’application', async () => {
    const base = makeTempDir()
    const target = path.join(base, PORTABLE_ASSET_NAME)
    fs.writeFileSync(target, 'old portable executable')
    const content = Buffer.from('new portable executable bytes')
    const fetchMock = portableFetch(portableRelease('1.3.0', content), content)
    const spawnImpl = vi.fn(() => ({ unref: vi.fn(), on: vi.fn() }))
    const { manager, app, getBeforeQuit, audits } = makePortableManager(content, target, fetchMock, spawnImpl)
    expect((await manager.check()).state).toBe('downloaded')
    const beforeQuit = getBeforeQuit()
    expect(beforeQuit).toBeTypeOf('function')
    beforeQuit!()
    expect(spawnImpl).toHaveBeenCalledTimes(1)
    const [, args] = spawnImpl.mock.calls[0] as unknown as [string, string[], Record<string, unknown>]
    expect(args).not.toContain('-Restart')
    expect(app.quit).not.toHaveBeenCalled()
    expect(audits.some((a) => a.action === 'app.update.install')).toBe(true)
    // The helper is launched only once even if before-quit is emitted again.
    beforeQuit!()
    expect(spawnImpl).toHaveBeenCalledTimes(1)
  })

  it('refuse un téléchargement dont l’empreinte SHA-256 ne correspond pas', async () => {
    const base = makeTempDir()
    const target = path.join(base, PORTABLE_ASSET_NAME)
    fs.writeFileSync(target, 'old portable executable')
    const expected = Buffer.from('expected portable bytes')
    const actual = Buffer.from('tampered portable bytes')
    const release = portableRelease('1.3.0', expected)
    const fetchMock = portableFetch(release, actual)
    const { manager, userData } = makePortableManager(actual, target, fetchMock)
    const result = await manager.check()
    expect(result).toMatchObject({ state: 'error', error: APP_UPDATE_ERROR_MESSAGES.checksum, canInstall: false, installOnQuit: false })
    const updatesDir = path.join(userData, 'updates')
    expect(fs.existsSync(path.join(updatesDir, 'NX-UTILITAIRE-Portable-1.3.0.exe'))).toBe(false)
    expect(fs.existsSync(path.join(updatesDir, 'NX-UTILITAIRE-Portable-1.3.0.exe.part'))).toBe(false)
  })

  it('indique « à jour » sans télécharger quand la dernière release n’est pas plus récente', async () => {
    const base = makeTempDir()
    const target = path.join(base, PORTABLE_ASSET_NAME)
    fs.writeFileSync(target, 'old portable executable')
    const content = Buffer.from('same version')
    const fetchMock = portableFetch(portableRelease('1.2.0', content), content)
    const { manager } = makePortableManager(content, target, fetchMock)
    const result = await manager.check()
    expect(result).toMatchObject({ state: 'up-to-date', latestVersion: '1.2.0', canCheck: true, canInstall: false })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('explique clairement un dossier portable non inscriptible', async () => {
    const missingTarget = path.join(makeTempDir(), 'missing-dir', PORTABLE_ASSET_NAME)
    const content = Buffer.from('new portable executable bytes')
    const fetchMock = portableFetch(portableRelease('1.3.0', content), content)
    const { manager } = makePortableManager(content, missingTarget, fetchMock)
    const result = await manager.check()
    expect(result).toMatchObject({ state: 'error', error: APP_UPDATE_ERROR_MESSAGES['portable-permission'], canInstall: false })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('valide la release GitHub, les assets et les empreintes de secours', async () => {
    const content = Buffer.from('portable')
    const release = portableRelease('1.3.0', content, false)
    const sha256 = crypto.createHash('sha256').update(content).digest('hex')
    release.body = `| [\`${PORTABLE_ASSET_NAME}\`](https://example.invalid/file) | 8 octets | \`${sha256}\` |`
    const extracted = extractLatestRelease(release)
    expect(extracted.version).toBe('1.3.0')
    expect(portableAssetSha256(extracted.assets[0], extracted.notes)).toBe(sha256)
    const target = resolvePortableDownload(extracted)
    expect(target).toMatchObject({ version: '1.3.0', size: content.length, sha256 })
    expect(target.url).toContain('/releases/download/v1.3.0/')

    const noDigest = extractLatestRelease({ ...release, body: 'no checksum here' })
    expect(() => resolvePortableDownload(noDigest)).toThrow(AppUpdateError)
    try {
      resolvePortableDownload(noDigest)
    } catch (err) {
      expect((err as AppUpdateError).code).toBe('checksum-unavailable')
    }

    const badUrl = extractLatestRelease({
      ...release,
      assets: [{ ...release.assets[0], browser_download_url: 'https://evil.example/NX-UTILITAIRE-Portable.exe', digest: `sha256:${sha256}` }]
    })
    expect(() => resolvePortableDownload(badUrl)).toThrow(/Invalid portable asset URL|Missing asset/)
    try {
      resolvePortableDownload(badUrl)
    } catch (err) {
      expect((err as AppUpdateError).code).toBe('no-asset')
    }

    expect(() => extractLatestRelease({ ...release, tag_name: 'nightly' })).toThrow(/Invalid release tag/)
    expect(() => extractLatestRelease({ ...release, prerelease: true })).toThrow(/draft or prerelease/)
    expect(() => extractLatestRelease(null)).toThrow(/Invalid GitHub release payload/)
  })

  it('traduit les erreurs HTTP de l’API GitHub et protège le script de remplacement', async () => {
    await expect(fetchLatestPortableRelease(vi.fn(async () => new Response('rate limited', { status: 403 })) as unknown as typeof fetch)).rejects.toMatchObject({
      code: 'rate-limit'
    })
    await expect(fetchLatestPortableRelease(vi.fn(async () => new Response('missing', { status: 404 })) as unknown as typeof fetch)).rejects.toMatchObject({
      code: 'not-found'
    })
    await expect(fetchLatestPortableRelease(vi.fn(async () => new Response('oops', { status: 500 })) as unknown as typeof fetch)).rejects.toMatchObject({
      code: 'network'
    })
    expect(PORTABLE_UPDATE_SCRIPT).toContain('Wait-ForExit $MainPid')
    expect(PORTABLE_UPDATE_SCRIPT).toContain('Wait-ForExit $LauncherPid')
    expect(PORTABLE_UPDATE_SCRIPT).toContain('Move-Item -LiteralPath $Target -Destination $backup')
    expect(PORTABLE_UPDATE_SCRIPT).toContain('Copy-Item -LiteralPath $Source -Destination $Target -Force')
    expect(PORTABLE_UPDATE_SCRIPT).toContain('Start-Process -FilePath $Target')
  })
})
