import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { CATALOG, SOFTWARE_BY_ID } from '../src/shared/catalog'
import { listInstallers, getInstaller } from '../src/main/deployment/registry'
import { normalizeParams } from '../src/main/deployment/engine'
import { accessHostPorts, certbotStep, collectHost, composeUpdateSteps, domainProxySteps, domainProxyUninstallSteps, evaluateHost, httpCodeSnippet, isVersionAtLeast } from '../src/main/deployment/installerKit'
import type { HostFacts, HostRequirements } from '../src/main/deployment/installerKit'
import { validateParams, secretFieldKeys } from '../src/shared/validators'
import { ACCESS_HIDDEN_IN_IP_MODE, accessMode, accessModeField, accessUnits, accessUrl, domainAccessCheck, domainProbeArgs, domainProbeCapture, isFieldVisible, resolveAccess, urlHost } from '../src/shared/access'
import { parseMetrics, parseOsRelease, parsePorts } from '../src/main/ssh/vpsService'
import type { InstallerContext } from '../src/shared/interfaces/installer'

const SAMPLE_VERSION: Record<string, string> = {
  docker: 'official',
  'docker-compose': 'official',
  mariadb: 'distro',
  mysql: 'distro',
  redis: 'distro',
  nginx: 'distro',
  phpmyadmin: '5.2.3',
  featherpanel: 'stable',
  pterodactyl: 'v1.15.3',
  wings: 'v1.13.6',
  'nginx-proxy-manager': 'latest',
  portainer: 'latest',
  'uptime-kuma': 'stable',
  grafana: 'latest',
  prometheus: 'latest',
  postgresql: 'distro',
  adminer: '6.3.3',
  traefik: 'v3.8',
  caddy: 'stable',
  apache: 'distro',
  watchtower: 'latest',
  dockge: 'stable',
  netdata: 'stable',
  beszel: 'latest',
  nextcloud: 'latest',
  vaultwarden: 'latest',
  wireguard: 'distro',
  'cloudflare-tunnel': 'latest',
  silo: 'RELEASE.2026-12-16T00-00-00Z',
  gitea: 'latest',
  gitlab: 'latest',
  jellyfin: 'latest',
  n8n: 'latest'
}

const SAMPLE_OVERRIDES: Record<string, string> = {
  domain: 'panel.example.com',
  ssl: 'true',
  ssl_email: 'admin@example.com',
  admin_email: 'admin@example.com',
  admin_username: 'nxadmin',
  admin_first_name: 'Alex',
  admin_last_name: 'Martin',
  admin_password: 'AdminPass_2026',
  db_password: 'DbPass_2026',
  db_name: 'app_db',
  db_user: 'app_user',
  web_user: 'pmaadmin',
  web_password: 'WebPass_2026',
  panel_url: 'https://panel.example.com',
  node_id: '1',
  deploy_token: 'ptla_abcdef1234567890',
  redis_password: 'RedisPass_2026',
  admin_user: 'admin',
  docker_network: 'pterodactyl_nw',
  allowed_ips: '203.0.113.0/24',
  db_host: '127.0.0.1',
  db_port: '3306',
  dashboard_password: 'DashPass_2026',
  root_password: 'RootPass_2026',
  tunnel_token: 'ZXhhbXBsZS10dW5uZWwtdG9rZW4tZm9yLXRlc3RzLTAwMDE=',
  client_public_key: 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=',
  public_url: 'https://vault.example.com'
}

function dummyCtx(params: Record<string, string>, version: string, fromVersion?: string): InstallerContext {
  return {
    vps: { id: 'vps-1', name: 'VPS Test', host: '203.0.113.10', port: 22, username: 'root', domain: params.domain ?? '' },
    params,
    version,
    ...(fromVersion ? { fromVersion } : {}),
    isSimulation: false,
    exec: async () => {
      throw new Error('SSH non disponible dans les tests unitaires')
    }
  }
}

function sampleParams(installerId: string, secretMarker?: string): Record<string, string> {
  const installer = getInstaller(installerId)
  const raw: Record<string, string> = {}
  for (const f of installer.fields) {
    raw[f.key] = f.default ?? (f.type === 'checkbox' ? 'false' : '')
  }
  const secrets = new Set(secretFieldKeys(installer.fields))
  for (const f of installer.fields) {
    if (SAMPLE_OVERRIDES[f.key] !== undefined) raw[f.key] = SAMPLE_OVERRIDES[f.key]
    if (secretMarker && secrets.has(f.key)) raw[f.key] = secretMarker
  }
  const params = normalizeParams(installer, raw)
  // Required fields without a value are a bug in the test data: fail loudly.
  for (const f of installer.fields) {
    if (f.required && !params[f.key] && f.type !== 'checkbox') {
      throw new Error(`Donnée d'exemple manquante pour ${installerId}:${f.key}`)
    }
  }
  return params
}

// Asynchronous spawn keeps the worker free to answer Vitest RPC calls while bash parses long scripts.
function bashSyntaxCheck(script: string, label: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-test-'))
  const file = path.join(dir, 'script.sh')
  fs.writeFileSync(file, `#!/usr/bin/env bash\nset -euo pipefail\n${script}\n`, 'utf8')
  return new Promise((resolve, reject) => {
    const child = spawn('bash', ['-n', file], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      fs.rmSync(dir, { recursive: true, force: true })
      fn()
    }
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (err) => finish(() => reject(err)))
    child.on('close', (code) => {
      finish(() => {
        try {
          expect(code, `Syntaxe bash invalide pour ${label} : ${stderr}`).toBe(0)
          resolve()
        } catch (err) {
          reject(err)
        }
      })
    })
  })
}

describe('Catalogue et registre', () => {
  it('chaque logiciel disponible possède un module installateur réel', () => {
    for (const sw of CATALOG) {
      if (sw.status === 'available') {
        expect(sw.installerId, `${sw.id} sans installerId`).toBeTruthy()
        const installer = getInstaller(sw.installerId as string)
        expect(installer.softwareId).toBe(sw.id)
      }
    }
  })

  it('chaque module installateur correspond à une entrée disponible du catalogue', () => {
    for (const mod of listInstallers()) {
      const sw = SOFTWARE_BY_ID[mod.softwareId]
      expect(sw, `logiciel inconnu pour ${mod.id}`).toBeTruthy()
      expect(sw.status).toBe('available')
      expect(sw.installerId).toBe(mod.id)
      expect(mod.fields.length).toBeGreaterThanOrEqual(0)
    }
  })

  it('les logiciels non développés sont marqués « À venir » et tous les autres ont un module réel', () => {
    const coming = CATALOG.filter((s) => s.status === 'coming_soon')
    for (const sw of coming) expect(sw.installerId).toBeUndefined()
    // Tous les modules du registre couvrent une entrée disponible du catalogue.
    expect(CATALOG.filter((s) => s.status === 'available').length).toBe(listInstallers().length)
    expect(SOFTWARE_BY_ID['postgresql'].status).toBe('available')
    expect(SOFTWARE_BY_ID['featherpanel'].status).toBe('available')
    // MinIO Community n’est plus distribué : remplacé par Silo (fork S3 maintenu).
    expect(SOFTWARE_BY_ID['minio']).toBeUndefined()
    expect(SOFTWARE_BY_ID['silo'].status).toBe('available')
    expect(SOFTWARE_BY_ID['silo'].installerId).toBe('silo')
  })
})

describe('Plans d’installation', () => {
  const installers = listInstallers()

  for (const installer of installers) {
    it(`${installer.id} : paramètres valides, plan non vide et syntaxe bash correcte`, async () => {
      const params = sampleParams(installer.id)
      const errs = validateParams(installer.fields, params)
      expect(errs, `Paramètres d'exemple invalides : ${errs.join(' ')}`).toEqual([])
      const version = SAMPLE_VERSION[installer.id]
      const plan = await installer.generatePlan(dummyCtx(params, version))
      expect(plan.steps.length).toBeGreaterThan(0)
      for (const step of plan.steps) {
        expect(step.title.length).toBeGreaterThan(2)
        expect(step.script.trim().length).toBeGreaterThan(0)
        await bashSyntaxCheck(step.script, `${installer.id}:${step.id}`)
        if (step.verify) await bashSyntaxCheck(step.verify, `${installer.id}:${step.id}:verify`)
      }
      const summary = installer.getResultSummary(dummyCtx(params, version))
      expect(summary).toBeTruthy()
    })

    it(`${installer.id} : aucun secret n’est concaténé dans les scripts`, async () => {
      const marker = 'Zx9SecretMarker2026'
      const params = sampleParams(installer.id, marker)
      const errs = validateParams(installer.fields, params)
      expect(errs, `Marqueur secret invalide pour ${installer.id} : ${errs.join(' ')}`).toEqual([])
      const version = SAMPLE_VERSION[installer.id]
      const plan = await installer.generatePlan(dummyCtx(params, version))
      const combined = plan.steps.map((s) => `${s.title}\n${s.description ?? ''}\n${s.script}\n${s.verify ?? ''}\n${Object.entries(s.env ?? {}).join('=')}`).join('\n')
      expect(combined).not.toContain(marker)
      expect(JSON.stringify(plan.meta.result ?? {})).not.toContain(marker)
    })
  }

  it('Pterodactyl : les étapes officielles clés sont présentes', async () => {
    const installer = getInstaller('pterodactyl')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('pterodactyl'), 'v1.15.3'))
    const ids = plan.steps.map((s) => s.id)
    expect(ids).toEqual(expect.arrayContaining(['system', 'database', 'nginx', 'download', 'composer', 'configure', 'admin', 'cron_queue', 'nginx_config', 'ssl', 'verify']))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('https://github.com/pterodactyl/panel/releases/download/v1.15.3/panel.tar.gz')
    expect(script).toContain('p:user:make')
    expect(script).toContain('--admin=1')
    expect(script).toContain('pteroq.service')
    expect(script).toContain('certbot --nginx')
    expect(script).toContain("https://getcomposer.org/installer")
    expect(script).not.toContain('featherpanel')
    // Debian 12/13 (et Ubuntu sans PHP 8.3) : dépôt Sury signé, PHP 8.3, extensions vérifiées et cron installé.
    expect(script).toContain('https://packages.sury.org/php/')
    expect(script).toContain('ensure_php83_repo()')
    expect(script).toContain('. /etc/os-release')
    expect(script).toContain('DEBIAN_CODENAME')
    expect(script).toContain('UBUNTU_CODENAME')
    expect(script).toContain('signed-by=/etc/apt/keyrings/sury-php.gpg')
    expect(script).toContain('https://packages.sury.org/php/ $CODENAME main')
    expect(script).toContain('PHP 8.3 indisponible dans le dépôt Sury')
    expect(script).toContain('php8.3-common')
    expect(script).toContain('Extension PHP 8.3 manquante')
    expect(script).toContain('systemctl enable --now php8.3-fpm cron')
    expect(script).toContain('runuser -u www-data -- php8.3 artisan')
    expect(script).toContain('ExecStart=/usr/bin/php8.3 /var/www/pterodactyl/artisan')
    expect(script).toContain('location ^~ /assets/')
    expect(script).not.toContain('sudo -u www-data')
    expect(script).not.toContain('ppa:ondrej/php')
  })

  it('Pterodactyl : le dépôt Sury résout Debian 12/13, Ubuntu, LMDE et refuse un nom de code invalide', async () => {
    const installer = getInstaller('pterodactyl')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('pterodactyl'), 'v2.0.0'))
    const system = plan.steps.find((s) => s.id === 'system')!.script
    const start = system.indexOf('ensure_php83_repo() {')
    const end = system.indexOf('\n}\nexport DEBIAN_FRONTEND', start) + 2
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const helper = system.slice(start, end)
    const prelude = `apt-cache() { if [ "\${HAS_PHP83:-0}" = "1" ] || [ -s "\${SURY_LIST:-}" ]; then return 0; fi; return 1; }
apt-get() { printf '%s\\n' "$*" >> "$APT_LOG"; return 0; }
curl() { printf 'KEY\\n'; }
gpg() { while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; : > "$1"; fi; shift; done; cat >/dev/null; }
install() { return 0; }
chmod() { return 0; }
lsb_release() { printf '%s\\n' "\${FALLBACK_CODENAME:-}"; }
`
    const runCase = (osRelease: string, opts: { hasPhp83?: boolean; fallback?: string } = {}) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-sury-'))
      const native = (p: string) => p.replace(/\\/g, '/')
      const keyrings = path.join(dir, 'keyrings')
      const sources = path.join(dir, 'sources')
      fs.mkdirSync(keyrings)
      fs.mkdirSync(sources)
      const osFile = path.join(dir, 'os-release')
      fs.writeFileSync(osFile, osRelease, 'utf8')
      const listFile = native(path.join(sources, 'sury-php.list'))
      const logFile = native(path.join(dir, 'apt.log'))
      const script = helper
        .replaceAll('/etc/os-release', native(osFile))
        .replaceAll('/etc/apt/keyrings', native(keyrings))
        .replaceAll('/etc/apt/sources.list.d', native(sources))
      const res = spawnSync('bash', ['-c', `${prelude}${script}\nensure_php83_repo\n`], {
        encoding: 'utf8',
        env: {
          ...process.env,
          SURY_LIST: listFile,
          APT_LOG: logFile,
          HAS_PHP83: opts.hasPhp83 ? '1' : '0',
          FALLBACK_CODENAME: opts.fallback ?? ''
        }
      })
      const list = fs.existsSync(listFile) ? fs.readFileSync(listFile, 'utf8') : ''
      const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
      const keyring = native(path.join(keyrings, 'sury-php.gpg'))
      fs.rmSync(dir, { recursive: true, force: true })
      return { status: res.status, stderr: res.stderr, list, log, keyring }
    }

    const debian12 = runCase('ID=debian\nVERSION_CODENAME=bookworm\n')
    expect(debian12.status, debian12.stderr).toBe(0)
    expect(debian12.list).toBe(`deb [signed-by=${debian12.keyring}] https://packages.sury.org/php/ bookworm main\n`)

    const debian13 = runCase('ID=debian\nVERSION_CODENAME=trixie\n')
    expect(debian13.status, debian13.stderr).toBe(0)
    expect(debian13.list).toContain('https://packages.sury.org/php/ trixie main')

    const ubuntu2204 = runCase('ID=ubuntu\nID_LIKE=debian\nVERSION_CODENAME=jammy\nUBUNTU_CODENAME=jammy\nDEBIAN_CODENAME=bookworm\n')
    expect(ubuntu2204.status, ubuntu2204.stderr).toBe(0)
    expect(ubuntu2204.list).toContain('https://packages.sury.org/php/ jammy main')

    const lmde7 = runCase('ID=linuxmint\nID_LIKE=debian\nVERSION_CODENAME=gigi\nDEBIAN_CODENAME=trixie\n')
    expect(lmde7.status, lmde7.stderr).toBe(0)
    expect(lmde7.list).toContain('https://packages.sury.org/php/ trixie main')

    const fallback = runCase('ID=debian\n', { fallback: 'trixie' })
    expect(fallback.status, fallback.stderr).toBe(0)
    expect(fallback.list).toContain('https://packages.sury.org/php/ trixie main')

    // Ubuntu 24.04 fournit déjà PHP 8.3 : aucun dépôt Sury ni apt-get n’est nécessaire.
    const ubuntu2404 = runCase('ID=ubuntu\nVERSION_CODENAME=noble\n', { hasPhp83: true })
    expect(ubuntu2404.status, ubuntu2404.stderr).toBe(0)
    expect(ubuntu2404.list).toBe('')
    expect(ubuntu2404.log).toBe('')

    const missingCodename = runCase('ID=debian\n')
    expect(missingCodename.status).not.toBe(0)
    expect(missingCodename.stderr).toContain('Nom de code Debian/Ubuntu introuvable')
    expect(missingCodename.list).toBe('')
  })

  it('Pterodactyl : sans SSL, aucune étape certbot', async () => {
    const installer = getInstaller('pterodactyl')
    const params = sampleParams('pterodactyl')
    params.ssl = 'false'
    const plan = await installer.generatePlan(dummyCtx(params, 'v2.0.0'))
    expect(plan.steps.some((s) => s.id === 'ssl')).toBe(false)
    expect(plan.steps.map((s) => s.script).join('\n')).not.toContain('certbot --nginx')
  })

  it('Pterodactyl : mise à jour 1.x → 2.x officielle avec sauvegarde, validation et vérification', async () => {
    const installer = getInstaller('pterodactyl')
    const steps = await installer.update!(dummyCtx(sampleParams('pterodactyl'), 'v2.0.0', 'v1.15.3'))
    expect(steps.map((s) => s.id)).toEqual(['backup', 'update', 'restart'])
    const [backup, update, restart] = steps
    // Sauvegarde : dump SQL, .env et fichiers dans /var/backups/nx-utilitaire, vérifiée avant de continuer.
    expect(backup.script).toContain('mariadb-dump --single-transaction --routines --triggers panel')
    expect(backup.script).toContain('BACKUP_DIR="/var/backups/nx-utilitaire"')
    expect(backup.script).toContain('ARCHIVE="$BACKUP_DIR/pterodactyl-panel-$STAMP.tar.gz"')
    expect(backup.script).toContain('panel-files.tar.gz')
    expect(backup.script).toContain('panel.env')
    expect(backup.script).toContain('umask 077')
    expect(backup.verify).toContain('panel.sql')
    // Mise à jour majeure : nouveau répertoire, .env conservé, migration, bascule, ancienne version gardée.
    expect(update.env).toEqual({ NX_VERSION: 'v2.0.0' })
    expect(update.script).toContain('pterodactyl/panel/releases/download/$NX_VERSION/panel.tar.gz')
    expect(update.script).toContain("'version'")
    expect(update.script).toContain('ARCHIVE_VERSION')
    expect(update.script).toContain('ensure_php83_repo()')
    expect(update.script).toContain('PHP 8.3 requis pour Pterodactyl $TARGET')
    expect(update.script).toContain('grep -qix intl <<< "$PHP83_MODULES"')
    expect(update.script).toContain('DEBIAN_FRONTEND=noninteractive apt-get install -y php8.3-intl')
    expect(update.script).not.toContain('apt-get install -y php8.3-cli')
    expect(update.script).toContain('CURRENT_VERSION=')
    expect(update.script).toContain('version_compare($argv[1], "1.12.0", ">=")')
    expect(update.script).toContain('/var/www/pterodactyl-2.0')
    expect(update.script).toContain('cp -p "$PANEL_DIR/.env" "$NEW_DIR/.env"')
    expect(update.script).toContain('composer install --no-dev --optimize-autoloader --no-interaction')
    expect(update.script).toContain('artisan migrate --force')
    expect(update.script).toContain('artisan db:seed --force')
    expect(update.script).toContain('mv "$PANEL_DIR" "$OLD_DIR"')
    expect(update.script).toContain('mv "$NEW_DIR" "$PANEL_DIR"')
    expect(update.script).toContain('mariadb panel < "$RST/panel.sql"')
    expect(update.verify).toContain('ACTUAL')
    // Redémarrage : bloc /assets/, sortie de maintenance, redémarrage et contrôles.
    expect(restart.env).toEqual({ NX_VERSION: 'v2.0.0' })
    expect(restart.script).toContain('location ^~ /assets/')
    expect(restart.script).toContain('try_files $uri =404;')
    expect(restart.script).toContain('artisan optimize:clear || true')
    expect(restart.script).toContain('artisan up || fail_restart')
    expect(restart.script).toContain('systemctl restart php8.3-fpm || fail_restart')
    expect(restart.script).toContain('systemctl restart pteroq.service || fail_restart')
    // Échec de redémarrage : retour arrière automatique (fichiers, base et configuration Nginx) puis ancienne version remise en ligne.
    expect(restart.script).toContain('FROM_VERSION="1.15.3"')
    expect(restart.script).toContain('MAJOR_UPGRADE="1"')
    expect(restart.script).toContain("trap 'fail_restart")
    expect(restart.script).toContain('panel-files.tar.gz')
    expect(restart.script).toContain('DROP DATABASE IF EXISTS panel; CREATE DATABASE panel')
    expect(restart.script).toContain('nx-ptero-nginx-bak')
    expect(restart.script).toContain('RESTORED_DB=1')
    expect(restart.script).toContain('Fichiers Pterodactyl $FROM_VERSION restaurés depuis la sauvegarde')
    expect(restart.script).toContain('Pterodactyl $FROM_VERSION remis en ligne après échec du redémarrage')
    expect(restart.script).toContain('Restauration automatique incomplète après l’échec du redémarrage')
    expect(update.script).toContain('DB_RESTORED=1')
    expect(update.script).toContain('restauration de la base incomplète')
    expect(restart.verify).toContain('systemctl is-active --quiet nginx php8.3-fpm mariadb redis-server pteroq')
    expect(restart.verify).toContain('if [ "$ACTUAL" != "$TARGET" ]')
    expect(restart.verify).toContain('https://panel.example.com/')
    expect(restart.verify).toContain("grep -qi 'pterodactyl'")
    for (const step of steps) {
      await bashSyntaxCheck(step.script, `pterodactyl:update:${step.id}`)
      if (step.verify) await bashSyntaxCheck(step.verify, `pterodactyl:update:${step.id}:verify`)
    }
  })

  it('Pterodactyl : mise à jour 2.x → 2.x sur place, prérequis contrôlés avant maintenance', async () => {
    const installer = getInstaller('pterodactyl')
    const params = { ...sampleParams('pterodactyl'), access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '' }
    const steps = await installer.update!(dummyCtx(params, 'v2.0.1', 'v2.0.0'))
    expect(steps.map((s) => s.id)).toEqual(['backup', 'update', 'restart'])
    const update = steps[1]
    expect(update.env).toEqual({ NX_VERSION: 'v2.0.1' })
    expect(update.script).toContain('composer check-platform-reqs --no-dev')
    expect(update.script).toContain('cp -a "$WORK/new/." "$PANEL_DIR/"')
    expect(update.script).toContain('artisan migrate --seed --force')
    expect(update.script).toContain('artisan queue:restart')
    expect(update.script).toContain('fail_rollback')
    expect(update.script).toContain('DROP DATABASE IF EXISTS panel; CREATE DATABASE panel')
    expect(update.script).toContain('panel-files.tar.gz')
    expect(update.script).not.toContain('fail_online')
    expect(update.script).not.toContain('/var/www/pterodactyl-2.0')
    expect(steps[2].script).toContain('FROM_VERSION="2.0.0"')
    expect(steps[2].script).toContain('MAJOR_UPGRADE="0"')
    expect(steps[2].script).toContain('fail_restart')
    expect(steps[2].script).toContain('panel-files.tar.gz')
    expect(steps[2].script).toContain('nx-ptero-nginx-bak')
    expect(steps[2].script).toContain('RESTORED_DB=1')
    expect(steps[2].script).toContain('if [ "$MAJOR_UPGRADE" = "1" ]; then')
    expect(steps[2].verify).toContain('http://127.0.0.1/')
    for (const step of steps) {
      await bashSyntaxCheck(step.script, `pterodactyl:update:${step.id}`)
      if (step.verify) await bashSyntaxCheck(step.verify, `pterodactyl:update:${step.id}:verify`)
    }
  })

  it('Pterodactyl : refuse une cible invalide, antérieure, identique ou un saut de version non pris en charge', async () => {
    const installer = getInstaller('pterodactyl')
    const params = sampleParams('pterodactyl')
    const run = (version: string, fromVersion?: string) => installer.update!(dummyCtx(params, version, fromVersion))
    await expect(run('latest', 'v2.0.0')).rejects.toThrow(/cible invalide/)
    await expect(run('2.0.1', 'v2.0.0')).rejects.toThrow(/cible invalide/)
    await expect(run('v2.0.0', undefined)).rejects.toThrow(/Version installée/)
    await expect(run('v2.0.0', 'v2.0.0')).rejects.toThrow(/plus récente/)
    await expect(run('v1.15.2', 'v1.15.3')).rejects.toThrow(/plus récente/)
    await expect(run('v2.0.0', 'v1.11.11')).rejects.toThrow(/1\.12\.0/)
    await expect(run('v3.0.0', 'v2.0.0')).rejects.toThrow(/Saut de version majeure/)
  })

  it('FeatherPanel : voie Docker officielle (Compose de la branche main, .env documenté, port 4831)', async () => {
    const installer = getInstaller('featherpanel')
    const domainParams = { ...sampleParams('featherpanel'), access_mode: 'domain' }
    const plan = await installer.generatePlan(dummyCtx(domainParams, 'stable'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('https://raw.githubusercontent.com/MythicalLTD/FeatherPanel/main/docker-compose.yml')
    expect(script).toContain('MARIADB_ROOT_PASSWORD=featherpanel_root')
    expect(script).toContain('MARIADB_DATABASE=featherpanel')
    expect(script).toContain('MARIADB_USER=featherpanel')
    expect(script).toContain('MARIADB_PASSWORD=$NX_DB_PASSWORD')
    expect(script).toContain('REDIS_PASSWORD=$NX_REDIS_PASSWORD')
    expect(script).toContain('FEATHERPANEL_PANEL_PORT=$NX_PORT')
    expect(script).toContain('chmod 600 .env')
    expect(script).toContain('umask 077')
    expect(script).toContain('Une installation FeatherPanel existe déjà')
    expect(script).toContain("docker volume ls -q --filter 'name=^featherpanel_'")
    expect(script).toContain('seq 1 150')
    expect(script).toContain('docker compose')
    expect(script).not.toMatch(/mariadb-server|apt-get install -y mariadb/)
    // Avec domaine + HTTPS : pile Docker, Nginx (modèle officiel), Certbot puis vérification par domaine.
    expect(plan.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'nginx', 'ssl', 'web'])
    expect(plan.meta.composeDir).toBe('/var/www/featherpanel')
    expect(plan.meta.result?.url).toBe('https://panel.example.com')
    expect(plan.meta.units).toEqual(['docker', 'nginx'])
    const nginx = plan.steps.find((s) => s.id === 'nginx')!.script
    expect(nginx).toContain('server_name panel.example.com;')
    expect(nginx).toContain('proxy_pass http://127.0.0.1:4831;')
    expect(nginx).toContain('map $http_upgrade $connection_upgrade')
    expect(nginx).toContain('client_max_body_size 250M;')
    expect(nginx).toContain('large_client_header_buffers 8 64k;')
    expect(nginx).toContain('proxy_buffer_size 128k;')
    expect(nginx).toContain('proxy_set_header X-Forwarded-Proto $scheme;')
    expect(nginx).toContain('proxy_read_timeout 3600s;')
    expect(nginx).toContain("cat > /etc/nginx/sites-available/featherpanel.conf <<'NXNGINX'")
    const sslStep = plan.steps.find((s) => s.id === 'ssl')!.script
    expect(sslStep).toContain('certbot certonly --nginx -d "$NX_DOMAIN"')
    expect(sslStep).not.toMatch(/certbot --nginx/)
    expect(sslStep).toContain('ssl_certificate     /etc/letsencrypt/live/panel.example.com/fullchain.pem;')
    expect(sslStep).toContain('ssl_certificate_key /etc/letsencrypt/live/panel.example.com/privkey.pem;')
    expect(sslStep).toContain('listen 443 ssl http2;')
    expect(sslStep).toContain('return 301 https://$host$request_uri;')
    expect(sslStep).toContain('proxy_pass http://127.0.0.1:4831;')
    expect(sslStep).toContain('nginx -t')
    expect(sslStep).toContain('systemctl reload nginx')
    const webStep = plan.steps.find((s) => s.id === 'web')!.script
    expect(webStep).toContain('--resolve panel.example.com:443:127.0.0.1')
    expect(webStep).toContain("'https://panel.example.com/'")
    expect(webStep).not.toContain('-k ') // strict certificate validation

    // Mode direct sans domaine : pas de Nginx, URL par IP et port.
    const direct = await installer.generatePlan(dummyCtx({ ...sampleParams('featherpanel'), domain: '', ssl: 'false' }, 'stable'))
    expect(direct.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify'])
    expect(direct.meta.result?.url).toBe('http://203.0.113.10:4831')
    expect(direct.meta.units).toEqual(['docker'])

    // Domaine sans HTTPS : Nginx en HTTP uniquement, pas de Certbot.
    const httpProxy = await installer.generatePlan(dummyCtx({ ...domainParams, ssl: 'false' }, 'stable'))
    expect(httpProxy.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'nginx', 'web'])
    expect(httpProxy.meta.result?.url).toBe('http://panel.example.com')

    // Règles : HTTPS exige un domaine et un e-mail ; domaine invalide refusé.
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, domain: '' }, 'stable'))).toThrow(/domaine est requis/)
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, ssl_email: '' }, 'stable'))).toThrow(/E-mail Let’s Encrypt/)
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, domain: 'pas un domaine' }, 'stable'))).toThrow(/Domaine/)
    // Version unique documentée : tout autre canal est refusé.
    expect(() => installer.generatePlan(dummyCtx(sampleParams('featherpanel'), 'v9.9.9'))).toThrow(/Version FeatherPanel/)
    // Un secret avec un caractère interdit ($ ou espace) est refusé.
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('featherpanel'), redis_password: 'bad$pass123' }, 'stable'))).toThrow()
  })

  it('FeatherPanel : vérification finale avec domaine (Nginx + accès local par domaine)', async () => {
    const installer = getInstaller('featherpanel')
    let captured = ''
    const ctx: InstallerContext = {
      ...dummyCtx({ ...sampleParams('featherpanel'), access_mode: 'domain' }, 'stable'),
      exec: async (cmd: string) => {
        captured = cmd
        return { code: 0, stdout: 'RUNNING=4\nHTTP=200\nCOMPOSE=ok\nNGINX=active\nWEB=200\n', stderr: '' }
      }
    }
    const res = await installer.verifyInstallation(ctx)
    expect(res.ok).toBe(true)
    expect(res.checks.map((c) => c.label)).toEqual(expect.arrayContaining(['Service nginx actif', 'Accès par le domaine (https://panel.example.com)']))
    expect(captured).toContain('--resolve panel.example.com:443:127.0.0.1')
    expect(captured).toContain('https://panel.example.com/')

    // Mode direct sans domaine : aucune vérification Nginx/domaine, aucune URL interpolée.
    let directCmd = ''
    const directCtx: InstallerContext = {
      ...dummyCtx({ ...sampleParams('featherpanel'), domain: '', ssl: 'false' }, 'stable'),
      exec: async (cmd: string) => {
        directCmd = cmd
        return { code: 0, stdout: 'RUNNING=2\nHTTP=200\nCOMPOSE=ok\n', stderr: '' }
      }
    }
    const directRes = await installer.verifyInstallation(directCtx)
    expect(directRes.ok).toBe(true)
    expect(directRes.checks.some((c) => c.label.includes('nginx'))).toBe(false)
    expect(directCmd).not.toContain('NGINX=')

    // Un domaine invalide fourni directement n’est jamais interpolé dans la commande.
    let badCmd = ''
    const badCtx: InstallerContext = {
      ...dummyCtx({ ...sampleParams('featherpanel'), access_mode: 'domain', domain: "x'; rm -rf / #" }, 'stable'),
      exec: async (cmd: string) => {
        badCmd = cmd
        return { code: 0, stdout: 'RUNNING=2\nHTTP=200\nCOMPOSE=ok\n', stderr: '' }
      }
    }
    const badRes = await installer.verifyInstallation(badCtx)
    expect(badRes.ok).toBe(true)
    expect(badCmd).not.toContain('rm -rf')
    expect(badCmd).not.toContain('NGINX=')
  })

  it('FeatherPanel : la désinstallation retire aussi la configuration Nginx si un domaine était utilisé', async () => {
    const installer = getInstaller('featherpanel')
    const withDomain = await installer.uninstall!(dummyCtx({ ...sampleParams('featherpanel'), access_mode: 'domain' }, 'stable'))
    expect(withDomain.map((s) => s.id)).toEqual(['uninstall', 'uninstall-nginx'])
    expect(withDomain[1].script).toContain('/etc/nginx/sites-enabled/featherpanel.conf')
    expect(withDomain[1].script).toContain('nginx -t && systemctl reload nginx')
    await bashSyntaxCheck(withDomain[1].script, 'featherpanel:uninstall-nginx')
    const direct = await installer.uninstall!(dummyCtx({ ...sampleParams('featherpanel'), domain: '', ssl: 'false' }, 'stable'))
    expect(direct.map((s) => s.id)).toEqual(['uninstall'])
  })

  it('Wings : utilise « wings version », la commande officielle « wings configure » avec la clé Application API et ne fabrique aucun jeton', async () => {
    const installer = getInstaller('wings')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('wings'), 'v1.13.6'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('wings configure --panel-url "$NX_PANEL_URL" --token "$NX_DEPLOY_TOKEN" --node "$NX_NODE_ID"')
    expect(script).toContain('/usr/local/bin/wings version')
    expect(script).toContain('https://github.com/pterodactyl/wings/releases/download/${NX_VERSION}/wings_linux_${WARCH}')
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('wings'), deploy_token: '' }, 'v1.13.6'))).toThrow()
    const allSteps = plan.steps.map((s) => `${s.script}\n${s.verify ?? ''}`).join('\n')
    expect(allSteps).not.toMatch(/wings[^\n]*--version/)
    expect(script).toContain('if ! /usr/local/bin/wings version | grep -q "^wings v"')
    expect(installer.fields.find((f) => f.key === 'deploy_token')).toMatchObject({ type: 'password', secret: true, required: true })
    expect(installer.fields.some((f) => f.key === 'node_token')).toBe(false)
  })

  it('phpMyAdmin : refuse une version non officielle', async () => {
    const installer = getInstaller('phpmyadmin')
    expect(() => installer.generatePlan(dummyCtx(sampleParams('phpmyadmin'), '5.2.3;rm -rf /'))).toThrow(/Version/)
  })

  it('Nginx Proxy Manager : refuse des ports identiques', async () => {
    const installer = getInstaller('nginx-proxy-manager')
    const params = { ...sampleParams('nginx-proxy-manager'), http_port: '8080', admin_port: '8080' }
    expect(() => installer.generatePlan(dummyCtx(params, 'latest'))).toThrow(/différents/)
  })

  it('Nginx Proxy Manager : compte administrateur créé au démarrage via les variables officielles, aucun identifiant par défaut', async () => {
    const installer = getInstaller('nginx-proxy-manager')
    const params = sampleParams('nginx-proxy-manager')
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    const deploy = plan.steps.find((s) => s.id === 'deploy')!.script
    expect(deploy).toContain('INITIAL_ADMIN_EMAIL: "${NX_ADMIN_EMAIL}"')
    expect(deploy).toContain('INITIAL_ADMIN_PASSWORD: "${NX_ADMIN_PASSWORD}"')
    expect(deploy).toContain('NX_ADMIN_EMAIL=$NX_ADMIN_EMAIL')
    expect(deploy).toContain('NX_ADMIN_PASSWORD=$NX_ADMIN_PASSWORD')
    // L’étape de vérification attend que le compte administrateur soit actif (API setup=true).
    const verifyStep = plan.steps.find((s) => s.id === 'verify')!.script
    expect(verifyStep).toContain('"setup"[[:space:]]*:[[:space:]]*true')
    expect(verifyStep).toContain('seq 1 30')
    expect(verifyStep).toContain('Compte administrateur actif (API setup=true).')
    expect(plan.meta.result?.username).toBe('admin@example.com')
    const allText = plan.steps.map((s) => `${s.title}\n${s.description ?? ''}\n${s.script}`).join('\n') + JSON.stringify(plan.meta)
    expect(allText).not.toMatch(/changeme/i)
    expect(allText).not.toContain('AdminPass_2026')
    expect(installer.getResultSummary(dummyCtx(params, 'latest')).notes!.join(' ')).not.toMatch(/changeme/i)
    // E-mail invalide ou mot de passe avec un caractère interdit : refusés.
    expect(() => installer.generatePlan(dummyCtx({ ...params, admin_email: 'pas-un-email' }, 'latest'))).toThrow(/e-mail invalide/i)
    expect(() => installer.generatePlan(dummyCtx({ ...params, admin_password: 'bad$pass123' }, 'latest'))).toThrow()
  })

  it('MySQL : paquet Ubuntu ou dépôt Oracle sur Debian, service mysql, base créée via variables NX_*', async () => {
    const installer = getInstaller('mysql')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('mysql'), 'distro'))
    const script = plan.steps.map((s) => s.script).join('\n')
    // Ubuntu : paquet de la distribution. Debian et dérivés : dépôt APT officiel Oracle MySQL 8.4 LTS.
    expect(script).toContain('apt-get install -y mysql-server mysql-client')
    expect(script).toContain('https://repo.mysql.com/apt/debian/')
    expect(script).toContain('mysql-8.4-lts')
    expect(script).toContain('https://repo.mysql.com/RPM-GPG-KEY-mysql-2025')
    expect(script).toContain('apt-get install -y mysql-community-server mysql-community-client')
    expect(script).toContain('systemctl enable --now mysql')
    expect(script).toContain('CREATE DATABASE IF NOT EXISTS $NX_DB_NAME')
    expect(script).not.toMatch(/mariadb/i)
    expect(plan.meta.units).toEqual(['mysql'])
    expect(plan.steps.map((s) => s.id)).toEqual(['install', 'database'])
    // Sans identifiants, seule l’étape d’installation est planifiée.
    const bare = await installer.generatePlan(dummyCtx({}, 'distro'))
    expect(bare.steps.map((s) => s.id)).toEqual(['install'])
  })

  it('MySQL et MariaDB : refusent une création de base partielle (anti-oubli silencieux)', () => {
    for (const id of ['mysql', 'mariadb']) {
      const installer = getInstaller(id)
      const partial = { ...sampleParams(id), db_password: '' }
      expect(() => installer.generatePlan(dummyCtx(partial, SAMPLE_VERSION[id]))).toThrow(/trois vides/)
      const onlyUser = { ...sampleParams(id), db_name: '', db_password: '' }
      expect(() => installer.generatePlan(dummyCtx(onlyUser, SAMPLE_VERSION[id]))).toThrow(/trois vides/)
      const none = { ...sampleParams(id), db_name: '', db_user: '', db_password: '' }
      const plan = installer.generatePlan(dummyCtx(none, SAMPLE_VERSION[id]))
      expect(plan).toBeTruthy()
    }
  })

  it('les piles Docker Compose exposent une désinstallation réelle (étapes bash valides)', async () => {
    for (const id of [
      'nginx-proxy-manager',
      'portainer',
      'uptime-kuma',
      'grafana',
      'prometheus',
      'featherpanel',
      'traefik',
      'watchtower',
      'dockge',
      'netdata',
      'beszel',
      'nextcloud',
      'vaultwarden',
      'cloudflare-tunnel',
      'silo',
      'gitea',
      'gitlab',
      'jellyfin',
      'n8n'
    ]) {
      const installer = getInstaller(id)
      expect(typeof installer.uninstall).toBe('function')
      const steps = await installer.uninstall!(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(steps.length).toBeGreaterThan(0)
      expect(steps[0].script).toContain('down -v --remove-orphans')
      expect(steps[0].script).toContain('rm -rf')
      for (const step of steps) {
        await bashSyntaxCheck(step.script, `${id}:uninstall:${step.id}`)
      }
    }
  })

  it('les services systemd pris en charge exposent une désinstallation réelle (scripts bash valides sans suppression des bases)', async () => {
    for (const id of ['apache', 'caddy', 'nginx', 'redis', 'adminer', 'phpmyadmin', 'wireguard', 'wings', 'pterodactyl']) {
      const installer = getInstaller(id)
      expect(typeof installer.uninstall, `${id} expose uninstall()`).toBe('function')
      const steps = await installer.uninstall!(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(steps.length).toBeGreaterThan(0)
      for (const step of steps) {
        await bashSyntaxCheck(step.script, `${id}:uninstall:${step.id}`)
        expect(step.script).not.toMatch(/DROP DATABASE|purge -y (mariadb|mysql|postgresql)/i)
      }
      const plan = await installer.generatePlan(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(plan.meta.uninstallable, `${id} est désinstallable`).toBe(true)
    }
    for (const id of ['mariadb', 'mysql', 'postgresql', 'docker', 'docker-compose']) {
      const installer = getInstaller(id)
      expect(installer.uninstall, `${id} reste en désinstallation manuelle`).toBeUndefined()
    }
    // Les scripts natifs ciblent uniquement les fichiers et services dédiés.
    const nginx = await getInstaller('nginx').uninstall!(dummyCtx(sampleParams('nginx'), 'distro'))
    expect(nginx[0].script).toContain('/etc/nginx/sites-enabled/pterodactyl.conf')
    expect(nginx[0].script).toContain('dpkg -l')
    expect(nginx[0].script).not.toContain('rm -rf /etc/nginx')
    const apache = await getInstaller('apache').uninstall!(dummyCtx(sampleParams('apache'), 'distro'))
    expect(apache[0].script).toContain('/srv/nx-apache')
    expect(apache[0].script).not.toContain('rm -rf /srv/nx-apache /etc/apache2')
    const redis = await getInstaller('redis').uninstall!(dummyCtx(sampleParams('redis'), 'distro'))
    expect(redis[0].script).toContain('redis-server')
    expect(redis[0].script).not.toContain('/var/lib/redis')
    const phpma = await getInstaller('phpmyadmin').uninstall!(dummyCtx(sampleParams('phpmyadmin'), SAMPLE_VERSION['phpmyadmin']))
    expect(phpma[0].script).toContain('/etc/nginx/sites-available/nx-phpmyadmin.conf')
    expect(phpma[0].script).not.toContain('apt-get remove')
    // En mode domaine + SSL, le certificat Certbot du vhost est supprimé (et lui seul).
    for (const id of ['adminer', 'phpmyadmin']) {
      const ctx = dummyCtx({ ...sampleParams(id), access_mode: 'domain', domain: `${id}.example.test`, ssl: 'true' }, SAMPLE_VERSION[id])
      const steps = await getInstaller(id).uninstall!(ctx)
      const sslStep = steps.find((s) => s.id === 'uninstall-ssl')
      expect(sslStep, `${id} supprime le certificat SSL`).toBeDefined()
      expect(sslStep!.env).toEqual({ NX_DOMAIN: `${id}.example.test` })
      expect(sslStep!.script).toContain('certbot delete --cert-name "$NX_DOMAIN" --non-interactive')
      await bashSyntaxCheck(sslStep!.script, `${id}:uninstall-ssl`)
      const ipSteps = await getInstaller(id).uninstall!(dummyCtx({ ...sampleParams(id), access_mode: 'ip' }, SAMPLE_VERSION[id]))
      expect(ipSteps.some((s) => s.id === 'uninstall-ssl'), `${id} ne touche pas aux certificats en mode IP`).toBe(false)
    }
    const wireguard = await getInstaller('wireguard').uninstall!(dummyCtx(sampleParams('wireguard'), 'distro'))
    expect(wireguard[0].script).toContain('/etc/wireguard/wg0.conf')
    expect(wireguard[0].script).toContain('wg-quick down wg0')
    const wings = await getInstaller('wings').uninstall!(dummyCtx(sampleParams('wings'), SAMPLE_VERSION['wings']))
    expect(wings[0].script).toContain('/etc/systemd/system/wings.service')
    expect(wings[0].script).not.toContain('/var/lib/pterodactyl')
    // Pterodactyl : retire le panel et ses fichiers propres, sans toucher à la base ni aux services partagés.
    const pteroBase = { ...sampleParams('pterodactyl'), access_mode: 'domain', domain: 'panel.example.com', ssl_email: 'admin@example.com' }
    const pteroHttp = await getInstaller('pterodactyl').uninstall!(dummyCtx({ ...pteroBase, ssl: 'false' }, 'v1.15.3'))
    expect(pteroHttp.map((s) => s.id)).toEqual(['uninstall'])
    expect(pteroHttp[0].script).toContain('/etc/systemd/system/pteroq.service')
    expect(pteroHttp[0].script).toContain('/etc/cron.d/pterodactyl')
    expect(pteroHttp[0].script).toContain('/etc/nginx/sites-available/pterodactyl.conf')
    expect(pteroHttp[0].script).toContain('/etc/nginx/sites-enabled/pterodactyl.conf')
    expect(pteroHttp[0].script).toContain('/var/www/pterodactyl')
    expect(pteroHttp[0].script).not.toMatch(/DROP DATABASE|DROP USER|apt-get (remove|purge)|dnf remove/i)
    await bashSyntaxCheck(pteroHttp[0].script, 'pterodactyl:uninstall')
    const pteroHttps = await getInstaller('pterodactyl').uninstall!(dummyCtx({ ...pteroBase, ssl: 'true' }, 'v1.15.3'))
    expect(pteroHttps.map((s) => s.id)).toEqual(['uninstall', 'uninstall-ssl'])
    expect(pteroHttps[1].env).toEqual({ NX_DOMAIN: 'panel.example.com' })
    const pteroIp = await getInstaller('pterodactyl').uninstall!(dummyCtx({ ...pteroBase, access_mode: 'ip', domain: '', ssl: 'false' }, 'v1.15.3'))
    expect(pteroIp.map((s) => s.id)).toEqual(['uninstall'])
  }, 60000)

  it('les services à mise à jour exposent des étapes réelles et les piles Docker tirent leurs images', async () => {
    const targets: Record<string, string> = { adminer: '6.3.3', phpmyadmin: '5.2.3', wings: 'v1.13.6' }
    for (const [id, version] of Object.entries(targets)) {
      const installer = getInstaller(id)
      expect(typeof installer.update, `${id} expose update()`).toBe('function')
      const steps = await installer.update!(dummyCtx(sampleParams(id), version))
      expect(steps.length).toBeGreaterThan(0)
      expect(steps[0].env?.NX_VERSION, `${id} transmet NX_VERSION`).toBe(version)
      for (const step of steps) {
        await bashSyntaxCheck(step.script, `${id}:update:${step.id}`)
        if (step.verify) await bashSyntaxCheck(step.verify, `${id}:update:${step.id}:verify`)
        expect(step.script).not.toMatch(/wings configure|htpasswd|DROP DATABASE/i)
      }
    }
    const adminer = await getInstaller('adminer').update!(dummyCtx(sampleParams('adminer'), '6.3.3'))
    expect(adminer[0].script).toContain('adminer-${NX_VERSION}.php')
    expect(adminer[0].script).toContain('install -m 644')
    expect(adminer[0].script).not.toContain('htpasswd')
    const pma = await getInstaller('phpmyadmin').update!(dummyCtx(sampleParams('phpmyadmin'), '5.2.3'))
    expect(pma[0].script).toContain('phpMyAdmin-${NX_VERSION}-all-languages.tar.gz')
    expect(pma[0].script).toContain('cp -p /usr/share/phpmyadmin/config.inc.php')
    expect(pma[0].script).toContain('/usr/share/phpmyadmin.old')
    const wings = await getInstaller('wings').update!(dummyCtx(sampleParams('wings'), 'v1.13.6'))
    expect(wings[0].script).toContain('wings_linux_${WARCH}')
    expect(wings[0].script).toContain('systemctl restart wings.service')
    expect(wings[0].script).toContain('"$TMP" version')
    expect(wings[0].script).not.toMatch(/wings[^\n]*--version/)
    expect(wings[0].script).not.toContain('wings configure')
    // Les 15 piles Docker Compose éligibles utilisent la mise à jour générique (pull + recréation, volumes conservés).
    const composeIds = ['beszel', 'cloudflare-tunnel', 'dockge', 'gitea', 'grafana', 'jellyfin', 'n8n', 'netdata', 'nginx-proxy-manager', 'portainer', 'prometheus', 'traefik', 'uptime-kuma', 'vaultwarden', 'watchtower']
    for (const id of composeIds) {
      const plan = await getInstaller(id).generatePlan(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(plan.meta.composeDir, `${id} utilise Docker Compose`).toBeTruthy()
      expect(getInstaller(id).update, `${id} passe par la mise à jour générique Compose`).toBeUndefined()
    }
    // Piles exclues par serviceManager : version épinglée, fichier Compose téléchargé ou saut majeur risqué.
    for (const id of ['featherpanel', 'gitlab', 'nextcloud', 'silo']) {
      const plan = await getInstaller(id).generatePlan(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(plan.meta.composeDir, `${id} utilise Docker Compose`).toBeTruthy()
      expect(getInstaller(id).update, `${id} n’a pas de mise à jour générique`).toBeUndefined()
    }
    for (const id of ['mariadb', 'mysql', 'postgresql', 'docker', 'docker-compose', 'nginx', 'apache', 'redis', 'caddy', 'wireguard']) {
      expect(getInstaller(id).update, `${id} reste en mise à jour manuelle`).toBeUndefined()
    }
    const composeSteps = composeUpdateSteps('/opt/grafana')
    expect(composeSteps.map((s) => s.id)).toEqual(['update-pull', 'update-recreate'])
    expect(composeSteps[0].script).toContain("docker compose --project-directory '/opt/grafana' -f '/opt/grafana/docker-compose.yml' pull")
    expect(composeSteps[1].script).toContain('up -d --remove-orphans')
    expect(composeSteps[1].verify).toContain('config --services')
    expect(composeSteps[1].verify).toContain('Tous les services de la pile sont actifs')
    const composeText = composeSteps.map((s) => `${s.script}\n${s.verify ?? ''}`).join('\n')
    expect(composeText).not.toContain('down -v')
    expect(composeText).not.toContain('rm -rf')
    for (const step of composeSteps) {
      await bashSyntaxCheck(step.script, `compose:update:${step.id}`)
      if (step.verify) await bashSyntaxCheck(step.verify, `compose:update:${step.id}:verify`)
    }
  }, 60000)

  it('Dockge, Jellyfin et n8n : images officielles, ports, santé et accès par domaine', async () => {
    const cases = [
      { id: 'dockge', dir: '/opt/dockge', image: 'louislam/dockge:1', internal: '5001', health: '/', title: 'Déploiement de Dockge (Docker Compose)' },
      { id: 'jellyfin', dir: '/opt/jellyfin', image: 'jellyfin/jellyfin:latest', internal: '8096', health: '/health', title: 'Déploiement de Jellyfin (Docker Compose)' },
      { id: 'n8n', dir: '/opt/n8n', image: 'docker.n8n.io/n8nio/n8n:latest', internal: '5678', health: '/healthz', title: 'Déploiement de n8n (Docker Compose)' }
    ]
    for (const c of cases) {
      const base = sampleParams(c.id)
      const ipPlan = await getInstaller(c.id).generatePlan(dummyCtx(base, SAMPLE_VERSION[c.id]))
      expect(ipPlan.meta.composeDir).toBe(c.dir)
      expect(ipPlan.steps.map((s) => s.title)).toContain(c.title)
      const deploy = ipPlan.steps.find((s) => s.id === 'deploy')!
      expect(deploy.script).toContain(`image: ${c.image}`)
      expect(deploy.script).toContain(`\${NX_BIND_IP}:\${NX_PORT}:${c.internal}`)
      expect(deploy.env?.NX_BIND_IP).toBe('0.0.0.0')
      const verifyScript = ipPlan.steps.find((s) => s.id === 'verify')!.script
      expect(verifyScript).toContain(c.health)
      if (c.id === 'jellyfin') {
        // /health répond 200 pendant le démarrage (état Degraded) : l’interface web doit aussi répondre.
        expect(verifyScript).toContain('http://127.0.0.1:$NX_PORT/ || true')
        expect(verifyScript).toContain('http://127.0.0.1:$NX_PORT/health || true')
        expect(verifyScript.indexOf('/ || true')).toBeGreaterThan(-1)
        expect(verifyScript.indexOf('/ || true')).toBeLessThan(verifyScript.indexOf('/health || true'))
      }
      const domainParams = { ...base, access_mode: 'domain', domain: `${c.id}.example.test`, ssl: 'true', ssl_email: 'admin@example.com' }
      const domainPlan = await getInstaller(c.id).generatePlan(dummyCtx(domainParams, SAMPLE_VERSION[c.id]))
      expect(domainPlan.steps.find((s) => s.id === 'deploy')!.env?.NX_BIND_IP).toBe('127.0.0.1')
      expect(domainPlan.steps.map((s) => s.id)).toEqual(expect.arrayContaining(['proxy', 'ssl', 'web']))
      const deployScript = deploy.script
      if (c.id === 'n8n') expect(deployScript).toContain("chown -R 1000:1000 '/opt/n8n/n8n_data'")
      const uninstall = await getInstaller(c.id).uninstall!(dummyCtx(domainParams, SAMPLE_VERSION[c.id]))
      expect(uninstall.map((s) => s.id)).toEqual(['uninstall', 'uninstall-nginx', 'uninstall-ssl'])
      expect(uninstall[2].env?.NX_DOMAIN).toBe(`${c.id}.example.test`)
      const noSslUninstall = await getInstaller(c.id).uninstall!(dummyCtx({ ...domainParams, ssl: 'false', ssl_email: '' }, SAMPLE_VERSION[c.id]))
      expect(noSslUninstall.map((s) => s.id)).toEqual(['uninstall', 'uninstall-nginx'])
      if (c.id === 'dockge') {
        expect(uninstall[0].script).toContain("rm -rf '/opt/dockge'")
        expect(uninstall[0].script).not.toContain('/opt/stacks')
      }
      const healthyStdout = c.id === 'jellyfin' || c.id === 'n8n' ? 'RUNNING=1\nHCODES=200\nHTTP=200\n' : 'RUNNING=1\nHTTP=200\n'
      const healthy = await getInstaller(c.id).verifyInstallation({ ...dummyCtx(base, SAMPLE_VERSION[c.id]), exec: async () => ({ code: 0, stdout: healthyStdout, stderr: '' }) })
      expect(healthy.ok, c.id).toBe(true)
      const broken = await getInstaller(c.id).verifyInstallation({ ...dummyCtx(base, SAMPLE_VERSION[c.id]), exec: async () => ({ code: 0, stdout: 'RUNNING=0\nHTTP=000\n', stderr: '' }) })
      expect(broken.ok, c.id).toBe(false)
    }
    const n8nDomain = { ...sampleParams('n8n'), access_mode: 'domain', domain: 'n8n.example.test', ssl: 'true', ssl_email: 'admin@example.com' }
    const domainEnv = (await getInstaller('n8n').generatePlan(dummyCtx(n8nDomain, 'latest'))).steps.find((s) => s.id === 'deploy')!.env!
    expect(domainEnv.NX_N8N_HOST).toBe('n8n.example.test')
    expect(domainEnv.NX_N8N_PROTOCOL).toBe('https')
    expect(domainEnv.NX_N8N_SECURE_COOKIE).toBe('true')
    expect(domainEnv.NX_N8N_WEBHOOK_URL).toBe('https://n8n.example.test/')
    const httpDomainParams = { ...n8nDomain, ssl: 'false', ssl_email: '' }
    const httpDomainEnv = (await getInstaller('n8n').generatePlan(dummyCtx(httpDomainParams, 'latest'))).steps.find((s) => s.id === 'deploy')!.env!
    expect(httpDomainEnv.NX_N8N_PROTOCOL).toBe('http')
    expect(httpDomainEnv.NX_N8N_SECURE_COOKIE).toBe('false')
    expect(httpDomainEnv.NX_N8N_WEBHOOK_URL).toBe('http://n8n.example.test/')
    const ipPlan = await getInstaller('n8n').generatePlan(dummyCtx(sampleParams('n8n'), 'latest'))
    const ipDeploy = ipPlan.steps.find((s) => s.id === 'deploy')!
    expect(ipDeploy.env!.NX_N8N_PROTOCOL).toBe('http')
    expect(ipDeploy.env!.NX_N8N_SECURE_COOKIE).toBe('false')
    expect(ipDeploy.env!.NX_N8N_WEBHOOK_URL).toBe('http://203.0.113.10:5678/')
    expect(ipDeploy.script).toContain('WEBHOOK_URL=\${NX_N8N_WEBHOOK_URL}')
  })

  it('chaque variable NX_* utilisée par une étape est fournie par un paramètre, NX_VERSION ou step.env', async () => {
    // Les scripts distants tournent avec `set -u` : une variable NX_* non fournie fait échouer le déploiement.
    for (const installer of installers) {
      const base = sampleParams(installer.id)
      const version = SAMPLE_VERSION[installer.id]
      const modes = installer.fields.some((f) => f.key === 'access_mode') ? ['ip', 'domain'] : ['']
      for (const mode of modes) {
        const params = mode ? { ...base, access_mode: mode } : base
        const plan = await installer.generatePlan(dummyCtx(params, version))
        const paramVars = new Set(Object.keys(params).map((k) => `NX_${k.toUpperCase()}`))
        for (const step of plan.steps) {
          const text = `${step.script}\n${step.verify ?? ''}`
          // Variables assigned in the generated .env heredoc (e.g. NX_HOSTNAME=... computed at plan time)
          // are resolved by docker compose, not by the shell.
          const assigned = new Set([...text.matchAll(/^NX_([A-Z0-9_]+)=/gm)].map((m) => `NX_${m[1]}`))
          const provided = new Set([...paramVars, 'NX_VERSION', ...Object.keys(step.env ?? {}), ...assigned])
          for (const m of text.matchAll(/\$\{?NX_([A-Z0-9_]+)/g)) {
            const name = `NX_${m[1]}`
            expect(provided.has(name), `${installer.id}:${mode || 'défaut'}:${step.id} référence $${name} non fourni`).toBe(true)
          }
        }
      }
    }
  })
})

describe('Vérifications finales (verifyInstallation)', () => {
  const installers = listInstallers()

  it('Grafana et Prometheus : répertoires de données attribués aux utilisateurs des images officielles', async () => {
    const g = await getInstaller('grafana').generatePlan(dummyCtx(sampleParams('grafana'), 'latest'))
    const dataStep = g.steps.find((s) => s.id === 'datadir')
    expect(dataStep?.script).toContain("chown -R 472:0 '/opt/grafana/data'")
    expect(g.steps.findIndex((s) => s.id === 'datadir')).toBeLessThan(g.steps.findIndex((s) => s.id === 'deploy'))
    // La base Grafana peut répondre HTTP 200 avant d’être prête : la vérification réessaie.
    const gVerify = g.steps.find((s) => s.id === 'verify')!.script
    expect(gVerify).toContain('"database"[[:space:]]*:[[:space:]]*"ok"')
    expect(gVerify).toContain('seq 1 60')
    expect(gVerify).toContain('sleep 3')
    expect(gVerify).toContain('Grafana non prête après 180 secondes')
    expect(gVerify).not.toContain('httpCodeSnippet')
    const p = await getInstaller('prometheus').generatePlan(dummyCtx(sampleParams('prometheus'), 'latest'))
    const deploy = p.steps.find((s) => s.id === 'deploy')
    expect(deploy?.script).toContain("chown -R 65534:65534 '/opt/prometheus/data'")
    expect(deploy!.script.indexOf('chown -R 65534:65534')).toBeLessThan(deploy!.script.indexOf('up -d'))
  })

  it('aucune vérification finale ne dépend de variables NX_* (absentes des commandes brutes)', async () => {
    for (const installer of installers) {
      if (!installer.verifyInstallation) continue
      const base = sampleParams(installer.id)
      const modes = installer.fields.some((f) => f.key === 'access_mode') ? ['ip', 'domain'] : ['']
      for (const mode of modes) {
        const commands: string[] = []
        const ctx: InstallerContext = {
          ...dummyCtx(mode ? { ...base, access_mode: mode } : base, SAMPLE_VERSION[installer.id] ?? 'latest'),
          exec: async (cmd: string) => {
            commands.push(cmd)
            return { code: 0, stdout: '', stderr: '' }
          }
        }
        try {
          await installer.verifyInstallation(ctx)
        } catch {
          // The result is irrelevant here: only the generated commands matter.
        }
        expect(commands.length, `${installer.id} n’a exécuté aucune commande`).toBeGreaterThan(0)
        for (const c of commands) expect(c, `${installer.id} verifyInstallation (${mode || 'défaut'})`).not.toMatch(/\$NX_[A-Z0-9_]+/)
      }
    }
  })

  it('Grafana : la vérification finale lit /api/health (JSON avec espaces, Grafana 13) et en extrait la version', async () => {
    const installer = getInstaller('grafana')
    let captured = ''
    const ctx: InstallerContext = {
      ...dummyCtx({ port: '3000' }, 'latest'),
      exec: async (cmd: string) => {
        captured = cmd
        return { code: 0, stdout: 'RUNNING=1\nHEALTH={ "database": "ok", "version": "13.0.2", "commit": "3fcdbc5a" }\n', stderr: '' }
      }
    }
    const res = await installer.verifyInstallation!(ctx)
    expect(res.ok).toBe(true)
    expect(res.version).toBe('13.0.2')
    // Le corps JSON est aplati avant lecture (une seule ligne) et le contrôle tolère les espaces.
    expect(captured).toContain("tr -d '\\n\\r'")
  })

  it('Nginx Proxy Manager : la vérification finale exige un compte administrateur actif (setup=true)', async () => {
    const installer = getInstaller('nginx-proxy-manager')
    const params = sampleParams('nginx-proxy-manager')
    const base = 'RUNNING=1\nHTTP=200\nLISTEN=1\n'
    const api = (setup: boolean): string => `${base}API={"status":"OK","setup":${setup},"version":{"major":2,"minor":17,"revision":1}}\n`
    const run = (stdout: string) =>
      installer.verifyInstallation!({
        ...dummyCtx(params, 'latest'),
        exec: async () => ({ code: 0, stdout, stderr: '' })
      })
    const ok = await run(api(true))
    expect(ok.ok).toBe(true)
    expect(ok.version).toBe('2.17.1')
    expect(ok.checks.find((c) => c.label === 'Compte administrateur créé')?.status).toBe('ok')
    // setup=false : la page publique de création du premier compte est ouverte → échec.
    const open = await run(api(false))
    expect(open.ok).toBe(false)
    expect(open.checks.find((c) => c.label === 'Compte administrateur créé')?.status).toBe('error')
    // Réponse absente : jamais de succès par défaut.
    const missing = await run(base)
    expect(missing.ok).toBe(false)
  })

  it('Pterodactyl : la vérification finale contrôle la version réelle du panel et détecte un écart', async () => {
    const installer = getInstaller('pterodactyl')
    const params = sampleParams('pterodactyl')
    const base = 'UNITS=active,active,active,active,active\nVERSION=Laravel Framework 12.0.0\n'
    const run = (panel: string) =>
      installer.verifyInstallation!({
        ...dummyCtx(params, 'v2.0.0'),
        exec: async () => ({ code: 0, stdout: `${base}PANEL=${panel}\nHTTP=200\nCRON=ok\n`, stderr: '' })
      })
    const ok = await run('2.0.0')
    expect(ok.ok).toBe(true)
    expect(ok.version).toBe('v2.0.0')
    expect(ok.checks.find((c) => c.label === 'Version du panel')?.status).toBe('ok')
    const mismatch = await run('1.15.3')
    expect(mismatch.ok).toBe(false)
    expect(mismatch.checks.find((c) => c.label === 'Version du panel')?.status).toBe('error')
    expect(mismatch.checks.find((c) => c.label === 'Version du panel')?.detail).toContain('1.15.3')
    const missing = await run('')
    expect(missing.ok).toBe(false)
    expect(missing.checks.find((c) => c.label === 'Version du panel')?.status).toBe('error')
  })

  it('Redis : la vérification finale lit requirepass dans redis.conf et n’expose jamais le mot de passe', async () => {
    const installer = getInstaller('redis')
    let captured = ''
    const ctx: InstallerContext = {
      ...dummyCtx({ redis_password: 'RedisPass_2026' }, 'distro'),
      exec: async (cmd: string) => {
        captured = cmd
        return { code: 0, stdout: 'ACTIVE=active\nPING=PONG\nAUTH=yes\nVERSION=7.0.15\n', stderr: '' }
      }
    }
    const res = await installer.verifyInstallation!(ctx)
    expect(res.ok).toBe(true)
    expect(captured).not.toContain('NX_REDIS_PASSWORD')
    expect(captured).not.toContain('RedisPass_2026')
    expect(captured).toContain('requirepass')
  })
})

describe('Nouveaux services (installateurs réels)', () => {
  it('PostgreSQL : rôle et base créés via variables NX_*, écoute distante optionnelle', async () => {
    const installer = getInstaller('postgresql')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('postgresql'), 'distro'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(plan.steps.map((s) => s.id)).toEqual(['install', 'database'])
    expect(script).toContain("CREATE ROLE $NX_DB_USER WITH LOGIN PASSWORD '$NX_DB_PASSWORD'")
    expect(script).toContain('CREATE DATABASE $NX_DB_NAME OWNER $NX_DB_USER')
    expect(script).toContain('runuser -u postgres -- psql')
    expect(script).toContain('if [ "$NX_EXPOSE" = "true" ]; then')
    // Idempotence : sans écoute distante, listen_addresses revient à localhost et les lignes ajoutées à pg_hba.conf sont retirées.
    expect(script).toContain("listen_addresses = 'localhost'")
    expect(script).toContain('/^host all all (0[.]0[.]0[.]0[/]0|::[/]0) scram-sha-256$/d')
    expect(plan.meta.result?.notes?.join(' ')).toContain('uniquement en local')
    const exposed = { ...sampleParams('postgresql'), expose: 'true' }
    const exposedPlan = await installer.generatePlan(dummyCtx(exposed, 'distro'))
    const exposedScript = exposedPlan.steps.map((s) => s.script).join('\n')
    expect(exposedScript).toContain("listen_addresses = '*'")
    expect(exposedScript).toContain('host all all 0.0.0.0/0 scram-sha-256')
    expect(exposedPlan.meta.result?.notes?.join(' ')).toContain('toutes les interfaces')
    expect(plan.meta.units).toEqual(['postgresql'])
    expect(plan.meta.uninstallable).toBe(false)
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('postgresql'), db_name: 'x;drop' }, 'distro'))).toThrow()
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('postgresql'), db_name: 'App_DB' }, 'distro'))).toThrow(/Identifiant SQL/)
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('postgresql'), db_user: '1user' }, 'distro'))).toThrow(/Identifiant SQL/)
  })

  it('Adminer : fichier PHP unique officiel, Nginx + PHP-FPM, authentification HTTP et HTTPS facultatif', async () => {
    const installer = getInstaller('adminer')
    const params = { ...sampleParams('adminer'), access_mode: 'domain' }
    const plan = await installer.generatePlan(dummyCtx(params, '6.3.3'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('https://github.com/vrana/adminer/releases/download/v${ADMINER_VERSION}/adminer-${ADMINER_VERSION}.php')
    expect(script).toContain('htpasswd -i -B -c /etc/nginx/.htpasswd-adminer "$NX_WEB_USER"')
    expect(script).toContain('auth_basic "NX-UTILITAIRE - Adminer";')
    expect(script).toContain('fastcgi_pass unix:/run/php/php${PHP_VER}-fpm.sock;')
    expect(plan.steps.map((s) => s.id)).toContain('ssl')
    // Sans domaine : pas de Certbot, Nginx répond sur le port choisi avec server_name _.
    const noDomain = { ...params, access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '', port: '8085' }
    const direct = await installer.generatePlan(dummyCtx(noDomain, '6.3.3'))
    expect(direct.steps.some((s) => s.id === 'ssl')).toBe(false)
    const directScript = direct.steps.map((s) => s.script).join('\n')
    expect(directScript).toContain('server_name ${SERVER_NAME};')
    expect(direct.meta.result?.url).toBe('http://203.0.113.10:8085')
    expect(() => installer.generatePlan(dummyCtx({ ...params, ssl: 'true', domain: '' }, '6.3.3'))).toThrow(/domaine est requis/)
    expect(() => installer.generatePlan(dummyCtx(params, '6.3.3;rm -rf /'))).toThrow(/Version Adminer/)
  })

  it('Traefik : hachage apr1 du tableau de bord, API non insecure, provider Docker opt-in', async () => {
    const installer = getInstaller('traefik')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('traefik'), 'v3.8'))
    const deploy = plan.steps.find((s) => s.id === 'deploy')!.script
    expect(deploy).toContain('image: traefik:v3.8')
    expect(deploy).toContain("printf '%s' \"$NX_DASHBOARD_PASSWORD\" | openssl passwd -apr1 -stdin")
    expect(deploy).not.toContain('openssl passwd -apr1 "$NX_DASHBOARD_PASSWORD"')
    expect(deploy).toContain("sed 's/\\$/$$/g'")
    expect(deploy).toContain('basicauth.users=${NX_DASHBOARD_USER}:${HASH_ESC}')
    expect(deploy).toContain('"--api.insecure=false"')
    expect(deploy).toContain('"--providers.docker.exposedbydefault=false"')
    expect(deploy).toContain('traefik.http.routers.dashboard.service=api@internal')
    expect(deploy).not.toContain('DashPass_2026')
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('traefik'), http_port: '443' }, 'v3.8'))).toThrow(/différents/)
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('traefik'), dashboard_password: 'bad$pass123' }, 'v3.8'))).toThrow()
    // Vérification finale : 401 sans identifiants et version lue via traefik version.
    const res = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('traefik'), 'v3.8'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nDASH=401\nAPI=401\nLISTEN=3\nVERSION=3.8.1\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('3.8.1')
    const open = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('traefik'), 'v3.8'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nDASH=200\nAPI=401\nLISTEN=3\nVERSION=3.8.1\n', stderr: '' })
    })
    expect(open.ok).toBe(false)
  })

  it('Caddy : dépôt APT officiel, Caddyfile statique ou proxy inverse avec HTTPS automatique par domaine', async () => {
    const installer = getInstaller('caddy')
    const plan = await installer.generatePlan(dummyCtx({ ...sampleParams('caddy'), access_mode: 'domain' }, 'stable'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('https://dl.cloudsmith.io/public/caddy/stable/gpg.key')
    expect(script).toContain('https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt')
    expect(script).toContain('apt-get install -y caddy')
    expect(script).toContain('caddy validate --config /etc/caddy/Caddyfile')
    expect(script).toContain('reverse_proxy %s')
    expect(script).toContain('file_server')
    expect(plan.meta.result?.url).toBe('https://panel.example.com')
    expect(plan.meta.units).toEqual(['caddy'])
    // Sans domaine ni proxy : site statique en HTTP sur le port choisi.
    const direct = await installer.generatePlan(dummyCtx({ ...sampleParams('caddy'), access_mode: 'ip', domain: '', ssl_email: '', port: '8088' }, 'stable'))
    expect(direct.meta.result?.url).toBe('http://203.0.113.10:8088')
    expect(direct.steps.map((s) => s.script).join('\n')).toContain('file_server')
    // Proxy inverse sans cible ou cible invalide : refusé.
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('caddy'), site_mode: 'proxy', proxy_target: '' }, 'stable'))).toThrow(/proxy inverse/)
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('caddy'), site_mode: 'proxy', proxy_target: '127.0.0.1:3000; rm -rf /' }, 'stable'))).toThrow(/proxy inverse/)
  })

  it('Apache : paquet apache2, port personnalisé et vérification finale de la version', async () => {
    const installer = getInstaller('apache')
    const plan = await installer.generatePlan(dummyCtx({ port: '8088' }, 'distro'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('apt-get install -y apache2 curl')
    expect(script).toContain('sed -i -E "s|^Listen[[:space:]]+80$|Listen $NX_PORT|" /etc/apache2/ports.conf')
    expect(script).toContain('DocumentRoot /srv/nx-apache')
    expect(script).toContain('/etc/apache2/sites-available/nx-apache.conf')
    expect(script).toContain('a2dissite 000-default')
    expect(script).toContain('a2ensite nx-apache')
    expect(script).toContain('systemctl enable apache2')
    expect(plan.meta.units).toEqual(['apache2'])
    const res = await installer.verifyInstallation!({
      ...dummyCtx({ port: '8088' }, 'distro'),
      exec: async () => ({ code: 0, stdout: 'ACTIVE=active\nTEST=Syntax OK\nVERSION=Server version: Apache/2.4.62 (Debian)\nHTTP=200\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('2.4.62')
  })

  it('Watchtower : fork maintenu nickfedor, mode opt-in par étiquette, planification validée', async () => {
    const installer = getInstaller('watchtower')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('watchtower'), 'latest'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('image: nickfedor/watchtower:latest')
    expect(script).toContain('WATCHTOWER_LABEL_ENABLE: "true"')
    expect(script).toContain('WATCHTOWER_CLEANUP: "true"')
    expect(script).toContain('WATCHTOWER_SCHEDULE: "${NX_SCHEDULE}"')
    expect(script).toContain('Session done|Next scheduled run')
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('watchtower'), schedule: '0 4 * * *; rm -rf /' }, 'latest'))).toThrow(/Planification/)
    const daily = await installer.generatePlan(dummyCtx({ ...sampleParams('watchtower'), schedule: '@daily' }, 'latest'))
    expect(daily.meta.result?.notes?.join(' ')).toContain('@daily')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('watchtower'), 'latest'),
      exec: async () => ({
        code: 0,
        stdout: 'RUNNING=1\nVERSION=1.24.3\nLABEL=1\nCLEANUP=1\nSCHEDULE=WATCHTOWER_SCHEDULE=0 0 4 * * *\n',
        stderr: ''
      })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('1.24.3')
  })

  it('Netdata : exemple Docker Compose officiel (réseau hôte, port 19999) et lecture de /api/v1/info', async () => {
    const installer = getInstaller('netdata')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('netdata'), 'stable'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('image: netdata/netdata:stable')
    expect(script).toContain('network_mode: host')
    expect(script).toContain('NETDATA_LISTENER_PORT: "${NX_PORT}"')
    expect(script).toContain('SYS_PTRACE')
    expect(plan.meta.result?.url).toBe('http://203.0.113.10:19999')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('netdata'), 'stable'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nINFO={"version":"v2.13.0","uid":"abc"}\nLISTEN=1\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('2.13.0')
  })

  it('Beszel : hub officiel henrygd/beszel et API de santé', async () => {
    const installer = getInstaller('beszel')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('beszel'), 'latest'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('image: henrygd/beszel:latest')
    expect(script).toContain('"${NX_BIND_IP}:${NX_PORT}:8090"')
    expect(script).toContain('./beszel_data:/beszel_data')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('beszel'), 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nHCODES=200\nHEALTH={"status":"ok"}\nHTTP=200\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    const bad = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('beszel'), 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nHCODES=503\nHEALTH=\nHTTP=200\n', stderr: '' })
    })
    expect(bad.ok).toBe(false)
  })

  it('Nextcloud : pile officielle apache + mariadb + redis + cron, domaines de confiance et statut installé', async () => {
    const installer = getInstaller('nextcloud')
    const params = { ...sampleParams('nextcloud'), access_mode: 'domain' }
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    const deploy = plan.steps.find((s) => s.id === 'deploy')!
    expect(deploy.script).toContain('image: nextcloud:apache')
    expect(deploy.script).toContain('image: mariadb:lts')
    expect(deploy.script).toContain('image: redis:alpine')
    expect(deploy.script).toContain('entrypoint: /cron.sh')
    expect(deploy.script).toContain('command: --transaction-isolation=READ-COMMITTED')
    expect(deploy.script).toContain('NEXTCLOUD_ADMIN_USER: "${NX_ADMIN_USER}"')
    expect(deploy.script).toContain('NEXTCLOUD_TRUSTED_DOMAINS: "${NX_TRUSTED_DOMAINS}"')
    expect(deploy.script).toContain('chmod 600')
    // Domaines de confiance : adresse du VPS + domaine (transmis par variable d’environnement de l’étape).
    expect(deploy.env?.NX_TRUSTED_DOMAINS).toBe('203.0.113.10 panel.example.com')
    expect(JSON.stringify(deploy.env)).not.toContain('AdminPass_2026')
    const verifyStep = plan.steps.find((s) => s.id === 'verify')!.script
    expect(verifyStep).toContain('"installed"[[:space:]]*:[[:space:]]*true')
    expect(verifyStep).toContain('seq 1 80')
    expect(plan.meta.result?.url).toBe('https://panel.example.com')
    const noDomain = await installer.generatePlan(dummyCtx({ ...params, access_mode: 'ip', domain: '' }, 'latest'))
    expect(noDomain.steps.find((s) => s.id === 'deploy')!.env?.NX_TRUSTED_DOMAINS).toBe('203.0.113.10')
    expect(noDomain.meta.result?.url).toBe('http://203.0.113.10:8080')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({
        code: 0,
        stdout: 'RUNNING=4\nSTATUS={"installed":true,"maintenance":false,"version":"33.0.0.1","versionstring":"33.0.0","edition":""}\nWEB=200\n',
        stderr: ''
      })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('33.0.0')
    const notReady = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=3\nSTATUS={"installed":false,"maintenance":false}\nWEB=200\n', stderr: '' })
    })
    expect(notReady.ok).toBe(false)
  })

  it('Vaultwarden : accès local ou par sous-domaine (Nginx, HTTPS facultatif), DOMAIN officiel et vérifications', async () => {
    const installer = getInstaller('vaultwarden')
    const params = sampleParams('vaultwarden')
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    const deploy = plan.steps.find((s) => s.id === 'deploy')!
    expect(deploy.script).toContain('image: vaultwarden/server:latest')
    expect(deploy.script).toContain('"127.0.0.1:${NX_PORT}:80"')
    expect(deploy.script).toContain('DOMAIN: "${NX_DOMAIN_URL}"')
    expect(deploy.script).toContain('SIGNUPS_ALLOWED: "${NX_SIGNUPS_ALLOWED}"')
    expect(deploy.script).toContain('NX_SIGNUPS_ALLOWED=$NX_SIGNUPS_ALLOWED')
    expect(deploy.env?.NX_DOMAIN_URL).toBe('https://vault.example.com')
    expect(plan.meta.result?.url).toBe('https://vault.example.com')
    const local = await installer.generatePlan(dummyCtx({ ...params, public_url: '', signups_allowed: 'false' }, 'latest'))
    expect(local.steps.find((s) => s.id === 'deploy')!.env?.NX_DOMAIN_URL).toBe('http://127.0.0.1:8000')
    expect(local.meta.result?.url).toBeUndefined()
    expect(() => installer.generatePlan(dummyCtx({ ...params, public_url: 'ftp://mauvais' }, 'latest'))).toThrow(/URL invalide/)
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nLOCAL_WEB=200\nBIND=1\nVERSION=1.37.5\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('1.37.5')
    const exposed = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nLOCAL_WEB=200\nBIND=0\nVERSION=1.37.5\n', stderr: '' })
    })
    expect(exposed.ok).toBe(false)
    // Mode sous-domaine : Nginx relaie vers 127.0.0.1:port, DOMAIN utilise l’URL du domaine et Let’s Encrypt est facultatif.
    const domainParams = { ...params, access_mode: 'domain', domain: 'vault.example.com', ssl: 'true', ssl_email: 'admin@example.com', public_url: '' }
    const secured = await installer.generatePlan(dummyCtx(domainParams, 'latest'))
    expect(secured.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'proxy', 'ssl', 'web'])
    expect(secured.steps.find((s) => s.id === 'deploy')!.env?.NX_DOMAIN_URL).toBe('https://vault.example.com')
    const proxy = secured.steps.find((s) => s.id === 'proxy')!
    expect(proxy.script).toContain('proxy_pass http://127.0.0.1:$NX_PORT;')
    expect(proxy.script).toContain('client_max_body_size 1024m;')
    expect(secured.meta.units).toContain('nginx')
    expect(secured.meta.result?.url).toBe('https://vault.example.com')
    expect(secured.meta.result?.adminUrl).toBe('https://vault.example.com/admin')
    expect(secured.meta.result?.notes?.join(' ')).toContain('HTTPS Let’s Encrypt')
    const plain = await installer.generatePlan(dummyCtx({ ...domainParams, ssl: 'false', ssl_email: '' }, 'latest'))
    expect(plain.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'proxy', 'web'])
    expect(plain.steps.find((s) => s.id === 'deploy')!.env?.NX_DOMAIN_URL).toBe('http://vault.example.com')
    expect(plain.meta.result?.url).toBe('http://vault.example.com')
    expect(plain.meta.result?.notes?.join(' ')).toContain('en HTTP')
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, domain: '' }, 'latest'))).toThrow(/domaine est requis/i)
    expect(plain.meta.result?.notes).toEqual(installer.getResultSummary(dummyCtx({ ...domainParams, ssl: 'false', ssl_email: '' }, 'latest')).notes)
    expect(plain.meta.result?.notes?.join(' ')).toContain('nécessite HTTPS')
    const localPublic = installer.getResultSummary(dummyCtx(params, 'latest'))
    expect(localPublic.url).toBe('https://vault.example.com')
    expect(localPublic.notes?.join(' ')).toContain('URL publique configurée : https://vault.example.com')
    // Anciens paramètres enregistrés sans access_mode : l’accès local et public_url restent inchangés.
    const legacy = normalizeParams(installer, { port: '8000', public_url: 'https://vault.example.com', signups_allowed: 'true' })
    expect(legacy.access_mode).toBe('ip')
    expect(legacy.public_url).toBe('https://vault.example.com')
    const legacyPlan = await installer.generatePlan(dummyCtx(legacy, 'latest'))
    expect(legacyPlan.steps.find((s) => s.id === 'deploy')!.env?.NX_DOMAIN_URL).toBe('https://vault.example.com')
    expect(legacyPlan.meta.result?.url).toBe('https://vault.example.com')
    expect(legacyPlan.steps.some((s) => s.id === 'proxy')).toBe(false)
    const legacyNoUrl = normalizeParams(installer, { port: '8000' })
    expect(legacyNoUrl.access_mode).toBe('ip')
    expect((await installer.generatePlan(dummyCtx(legacyNoUrl, 'latest'))).meta.result?.url).toBeUndefined()
    // Préflight : le port 80 occupé par Nginx est réutilisable en mode sous-domaine, pas en accès local.
    const busy80 = ['@@OSID@@', 'debian|12|Debian GNU/Linux 12', '@@ARCH@@', 'x86_64', '@@MEM@@', '8388608', '@@DISK@@', '52428800', '@@INIT@@', 'systemd', '@@PORTS@@', '80 ', '@@LISTENERS@@', '0.0.0.0:80|users:(("nginx",pid=101,fd=6))', '@@END@@'].join('\n')
    const preflight = (p: Record<string, string>) => preflightWithHost('vaultwarden', 'latest', p, busy80)
    const ipPre = await preflight(params)
    expect(ipPre.checks.find((c) => c.label === 'Port 80')).toBeUndefined()
    expect(ipPre.checks.find((c) => c.label === 'Port 8000')?.status).toBe('ok')
    const domPre = await preflight({ ...domainParams, ssl: 'false', ssl_email: '' })
    expect(domPre.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
    const domSslPre = await preflight(domainParams)
    expect(domSslPre.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
    expect(domSslPre.checks.find((c) => c.label === 'Port 443')?.status).toBe('ok')
    const noDomainPre = await preflight({ ...domainParams, domain: '' })
    expect(noDomainPre.checks.find((c) => c.label === 'Domaine')?.status).toBe('error')
    const noMailPre = await preflight({ ...domainParams, ssl_email: '' })
    expect(noMailPre.checks.find((c) => c.label === 'E-mail Let’s Encrypt')?.status).toBe('error')
    const badUrlPre = await preflight({ ...params, public_url: 'ftp://mauvais' })
    expect(badUrlPre.checks.find((c) => c.label === 'URL publique')?.status).toBe('error')
    const domainCheck = await installer.verifyInstallation!({
      ...dummyCtx(domainParams, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nLOCAL_WEB=200\nBIND=1\nVERSION=1.37.5\nWEB=200\n', stderr: '' })
    })
    expect(domainCheck.ok).toBe(true)
    expect(domainCheck.checks.some((c) => c.label.includes('Accès par le domaine') && c.status === 'ok')).toBe(true)
    const domainBroken = await installer.verifyInstallation!({
      ...dummyCtx(domainParams, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nLOCAL_WEB=200\nBIND=1\nVERSION=1.37.5\nWEB=502\n', stderr: '' })
    })
    expect(domainBroken.ok).toBe(false)
    const uninstallSteps = await installer.uninstall!(dummyCtx(domainParams, 'latest'))
    expect(uninstallSteps.map((s) => s.id)).toEqual(['uninstall', 'uninstall-nginx', 'uninstall-ssl'])
    expect(uninstallSteps[1].script).toContain('/etc/nginx/sites-available/nx-vaultwarden.conf')
    expect(uninstallSteps[2].env).toEqual({ NX_DOMAIN: 'vault.example.com' })
    const localUninstall = await installer.uninstall!(dummyCtx(params, 'latest'))
    expect(localUninstall.map((s) => s.id)).toEqual(['uninstall'])
  })

  it('WireGuard : clé publique validée, clé privée générée par wg genkey, NAT vers l’interface détectée', async () => {
    const installer = getInstaller('wireguard')
    const params = sampleParams('wireguard')
    const plan = await installer.generatePlan(dummyCtx(params, 'distro'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('wg genkey > /etc/wireguard/server_private.key')
    expect(script).toContain("ip -4 route show default")
    expect(script).toContain('iptables -t nat -A POSTROUTING -o %s -j MASQUERADE')
    expect(script).toContain('net.ipv4.ip_forward=1')
    expect(script).toContain('systemctl enable wg-quick@wg0')
    expect(script).toContain('chmod 600 /etc/wireguard/wg0.conf')
    expect(plan.meta.units).toEqual(['wg-quick@wg0'])
    expect(plan.meta.uninstallable).toBe(true)
    expect(() => installer.generatePlan(dummyCtx({ ...params, client_public_key: 'pas-une-cle' }, 'distro'))).toThrow(/Clé publique/)
    expect(() => installer.generatePlan(dummyCtx({ ...params, address: '10.8.0.1' }, 'distro'))).toThrow(/CIDR/)
    expect(() => installer.generatePlan(dummyCtx({ ...params, egress_interface: 'eth0; rm -rf /' }, 'distro'))).toThrow(/interface/)
    const noNat = await installer.generatePlan(dummyCtx({ ...params, masquerade: 'false' }, 'distro'))
    expect(noNat.meta.result?.notes?.join(' ')).toContain('Routage NAT désactivé')
    expect(JSON.stringify(noNat.meta.result)).not.toContain('masquerade iptables')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, 'distro'),
      exec: async () => ({
        code: 0,
        stdout: 'ACTIVE=active\nWG=interface: wg0 public key: abc private key: (hidden) listening port: 51820 peer: xyz\nLISTEN=51820\nPEERS=1\nCONF=600\nKEY=600\nVERSION=wireguard-tools v1.0.20210914\n',
        stderr: ''
      })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('v1.0.20210914')
  })

  it('Cloudflare Tunnel : jeton en variable d’environnement uniquement, vérification de la connexion enregistrée', async () => {
    const installer = getInstaller('cloudflare-tunnel')
    const params = sampleParams('cloudflare-tunnel')
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    const deploy = plan.steps.find((s) => s.id === 'deploy')!.script
    expect(deploy).toContain('image: cloudflare/cloudflared:latest')
    expect(deploy).toContain('command: tunnel --no-autoupdate run')
    expect(deploy).toContain('network_mode: host')
    expect(deploy).toContain('TUNNEL_TOKEN: "${NX_TUNNEL_TOKEN}"')
    expect(deploy).toContain('NX_TUNNEL_TOKEN=$NX_TUNNEL_TOKEN')
    expect(deploy).not.toContain(params.tunnel_token)
    expect(() => installer.generatePlan(dummyCtx({ ...params, tunnel_token: 'court' }, 'latest'))).toThrow(/Jeton/)
    expect(() => installer.generatePlan(dummyCtx({ ...params, tunnel_token: 'jeton avec espaces !!!' }, 'latest'))).toThrow(/Jeton/)
    const ok = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nLOGS=INF Registered tunnel connection connIndex=0\nVERSION=2026.11.2\n', stderr: '' })
    })
    expect(ok.ok).toBe(true)
    expect(ok.version).toBe('2026.11.2')
    const refused = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nLOGS=ERR Provided tunnel token is not valid Unauthorized\nVERSION=2026.11.2\n', stderr: '' })
    })
    expect(refused.ok).toBe(false)
    expect(refused.checks.find((c) => c.label.includes('Tunnel'))?.detail).toMatch(/refusé/)
  })

  it('Silo : image S3 épinglée, santé de l’API, refus anonyme et console', async () => {
    const installer = getInstaller('silo')
    const params = sampleParams('silo')
    const plan = await installer.generatePlan(dummyCtx(params, 'RELEASE.2026-12-16T00-00-00Z'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('image: docker.io/pgsty/silo:RELEASE.2026-12-16T00-00-00Z')
    expect(script).toContain('MINIO_ROOT_USER: "${NX_ROOT_USER}"')
    expect(script).toContain('MINIO_ROOT_PASSWORD: "${NX_ROOT_PASSWORD}"')
    expect(script).toContain('/minio/health/live')
    expect(plan.meta.result?.url).toBe('http://203.0.113.10:9001')
    expect(() => installer.generatePlan(dummyCtx(params, 'RELEASE.2026-12-16T00-00-00Z; rm -rf /'))).toThrow(/Version Silo/)
    expect(() => installer.generatePlan(dummyCtx({ ...params, api_port: '9001' }, 'RELEASE.2026-12-16T00-00-00Z'))).toThrow(/différents/)
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, 'RELEASE.2026-12-16T00-00-00Z'),
      exec: async () => ({
        code: 0,
        stdout: 'RUNNING=1\nLIVE=200\nANON=403\nCONSOLE=200\nIMAGE=docker.io/pgsty/silo:RELEASE.2026-12-16T00-00-00Z\n',
        stderr: ''
      })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('RELEASE.2026-12-16T00-00-00Z')
  })

  it('Gitea : volume /data attribué à 1000:1000, ports web et SSH Git distincts du port 22', async () => {
    const installer = getInstaller('gitea')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('gitea'), 'latest'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('image: docker.gitea.com/gitea:latest')
    expect(script).toContain("chown -R 1000:1000 '/opt/gitea/data'")
    expect(script).toContain('USER_UID: "1000"')
    expect(script).toContain('"${NX_SSH_PORT}:22"')
    const ids = plan.steps.map((s) => s.id)
    expect(ids.indexOf('datadir')).toBeLessThan(ids.indexOf('deploy'))
    expect(plan.meta.result?.url).toBe('http://203.0.113.10:3000')
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('gitea'), ssh_port: '22' }, 'latest'))).toThrow(/port 22/)
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('gitea'), http_port: '2222' }, 'latest'))).toThrow(/différents/)
    const res = await installer.verifyInstallation!({
      ...dummyCtx(sampleParams('gitea'), 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nHCODE=200\nHTTP=200\nVER=gitea version 1.24.3 built with go1.24.0 : bindata, timetzdata, sqlite\nSSH=1\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('1.24.3')
  })

  it('GitLab CE : variables officielles GITLAB_ROOT_PASSWORD et external_url, ports 8929/2424, vérification de la page de connexion', async () => {
    const installer = getInstaller('gitlab')
    // Mode par défaut : accès direct par adresse IP et port HTTP (external_url avec IP:port, NGINX interne sur le port HTTP).
    const params = sampleParams('gitlab')
    expect(params.access_mode).toBe('ip')
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    expect(plan.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify'])
    const deploy = plan.steps.find((s) => s.id === 'deploy')!.script
    expect(deploy).toContain('image: gitlab/gitlab-ce:latest')
    expect(deploy).toContain('GITLAB_ROOT_PASSWORD: "${NX_ROOT_PASSWORD}"')
    expect(deploy).toContain("external_url '${NX_EXTERNAL_URL}'")
    expect(deploy).toContain("gitlab_rails['gitlab_shell_ssh_port'] = ${NX_SSH_PORT}")
    // NGINX inside the container listens on the external_url port: HTTP mapping is port:port (official docs).
    expect(deploy).toContain('"${NX_HTTP_PORT}:${NX_HTTP_PORT}"')
    expect(deploy).toContain('"${NX_SSH_PORT}:22"')
    expect(deploy).toContain('NX_EXTERNAL_URL=http://203.0.113.10:8929')
    expect(deploy).toContain('NX_HOSTNAME=203.0.113.10')
    expect(deploy).toContain('shm_size: "256m"')
    expect(deploy).not.toContain('RootPass_2026')
    expect(plan.meta.result?.url).toBe('http://203.0.113.10:8929')
    expect(plan.meta.result?.username).toBe('root')
    const verifyStep = plan.steps.find((s) => s.id === 'verify')!.script
    expect(verifyStep).toContain('/users/sign_in')
    expect(verifyStep).not.toContain('/-/health')
    expect(verifyStep).toContain('seq 1 180')
    expect(() => installer.generatePlan(dummyCtx({ ...params, ssh_port: '22' }, 'latest'))).toThrow(/port 22/)
    expect(() => installer.generatePlan(dummyCtx({ ...params, ssh_port: '8929' }, 'latest'))).toThrow(/différents/)
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({
        code: 0,
        stdout: 'RUNNING=1\nHTTP=200\nPAGE=3\nSSH=1\nMANIFEST=gitlab-ce 19.6.3\n',
        stderr: ''
      })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('19.6.3')

    // Mode sous-domaine : Nginx hôte + external_url sur le domaine + NGINX interne sur le port 80 (publié sur 127.0.0.1).
    const domainParams = { ...params, access_mode: 'domain' }
    const dom = await installer.generatePlan(dummyCtx(domainParams, 'latest'))
    expect(dom.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'proxy', 'ssl', 'web'])
    expect(dom.meta.units).toEqual(['docker', 'nginx'])
    expect(dom.meta.result?.url).toBe('https://panel.example.com')
    expect(dom.meta.result?.adminUrl).toBe('https://panel.example.com/users/sign_in')
    const domDeploy = dom.steps.find((s) => s.id === 'deploy')!.script
    expect(domDeploy).toContain("external_url '${NX_EXTERNAL_URL}'")
    expect(domDeploy).toContain("nginx['listen_port'] = 80")
    expect(domDeploy).toContain("nginx['listen_https'] = false")
    expect(domDeploy).toContain("letsencrypt['enable'] = false")
    expect(domDeploy).toContain("nginx['proxy_set_headers']")
    expect(domDeploy).toContain('"${NX_HTTP_BIND_IP}:${NX_HTTP_PORT}:80"')
    expect(domDeploy).toContain('"${NX_SSH_PORT}:22"')
    expect(domDeploy).toContain('NX_HTTP_BIND_IP=127.0.0.1')
    expect(domDeploy).toContain('NX_EXTERNAL_URL=https://panel.example.com')
    expect(domDeploy).toContain('NX_HOSTNAME=panel.example.com')
    const proxy = dom.steps.find((s) => s.id === 'proxy')!.script
    expect(proxy).toContain('/etc/nginx/sites-available/nx-gitlab.conf')
    expect(proxy).toContain('server_name ${NX_DOMAIN};')
    expect(proxy).toContain('proxy_pass http://127.0.0.1:$NX_HTTP_PORT;')
    expect(dom.steps.find((s) => s.id === 'ssl')!.script).toContain('certbot --nginx')
    const web = dom.steps.find((s) => s.id === 'web')!.script
    expect(web).toContain('--resolve "panel.example.com:443:127.0.0.1" "https://panel.example.com/users/sign_in"')

    // Domaine sans HTTPS : Nginx en HTTP, pas de Certbot, en-têtes proxy HTTPS absents.
    const domHttp = await installer.generatePlan(dummyCtx({ ...domainParams, ssl: 'false' }, 'latest'))
    expect(domHttp.steps.map((s) => s.id)).toEqual(['docker', 'deploy', 'verify', 'proxy', 'web'])
    expect(domHttp.meta.result?.url).toBe('http://panel.example.com')
    expect(domHttp.steps.find((s) => s.id === 'deploy')!.script).not.toContain("nginx['proxy_set_headers']")
    expect(domHttp.steps.find((s) => s.id === 'web')!.script).toContain('-H "Host: panel.example.com" "http://127.0.0.1/users/sign_in"')

    // Règles du mode sous-domaine : domaine requis et valide, e-mail requis si HTTPS.
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, domain: '' }, 'latest'))).toThrow(/domaine est requis/)
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, domain: 'pas un domaine' }, 'latest'))).toThrow(/Domaine/)
    expect(() => installer.generatePlan(dummyCtx({ ...domainParams, ssl_email: '' }, 'latest'))).toThrow(/E-mail Let’s Encrypt/)

    // Vérification finale en mode sous-domaine : sonde locale du domaine (WEB=200) en plus des contrôles internes.
    let domCmd = ''
    const domRes = await installer.verifyInstallation!({
      ...dummyCtx(domainParams, 'latest'),
      exec: async (cmd: string) => {
        domCmd = cmd
        return { code: 0, stdout: 'RUNNING=1\nHTTP=200\nPAGE=3\nSSH=1\nMANIFEST=gitlab-ce 19.6.3\nWEB=200\n', stderr: '' }
      }
    })
    expect(domRes.ok).toBe(true)
    expect(domRes.checks.map((c) => c.label)).toContain('Accès par le domaine (https://panel.example.com)')
    expect(domCmd).toContain('--resolve panel.example.com:443:127.0.0.1 https://panel.example.com/users/sign_in')

    // Désinstallation : configuration Nginx retirée uniquement en mode sous-domaine.
    const domUninstall = await installer.uninstall!(dummyCtx(domainParams, 'latest'))
    expect(domUninstall.map((s) => s.id)).toEqual(['uninstall', 'uninstall-nginx'])
    expect(domUninstall[1].script).toContain('/etc/nginx/sites-enabled/nx-gitlab.conf')
    const ipUninstall = await installer.uninstall!(dummyCtx(params, 'latest'))
    expect(ipUninstall.map((s) => s.id)).toEqual(['uninstall'])
  })
})

describe('Choix du mode d’accès (adresse IP ou sous-domaine)', () => {
  const webInstallers = ['adminer', 'phpmyadmin', 'pterodactyl', 'featherpanel', 'nextcloud', 'caddy', 'portainer', 'uptime-kuma', 'grafana', 'prometheus', 'netdata', 'beszel', 'silo', 'gitea', 'gitlab']
  const proxyInstallers = ['nextcloud', 'portainer', 'uptime-kuma', 'grafana', 'prometheus', 'netdata', 'beszel', 'silo', 'gitea', 'gitlab']

  it('les deux modes génèrent des plans et des désinstallations bash valides', async () => {
    for (const id of webInstallers) {
      const installer = getInstaller(id)
      expect(installer.fields.some((f) => f.key === 'access_mode'), `${id} propose le choix du mode d’accès`).toBe(true)
      for (const mode of ['ip', 'domain'] as const) {
        const params = { ...sampleParams(id), access_mode: mode }
        if (mode === 'ip') Object.assign(params, { ssl: 'false' })
        const plan = await installer.generatePlan(dummyCtx(params, SAMPLE_VERSION[id]))
        expect(plan.steps.length).toBeGreaterThan(0)
        for (const step of plan.steps) await bashSyntaxCheck(step.script, `${id}:${mode}:${step.id}`)
        if (installer.uninstall) {
          const steps = await installer.uninstall(dummyCtx(params, SAMPLE_VERSION[id]))
          for (const step of steps) await bashSyntaxCheck(step.script, `${id}:${mode}:uninstall:${step.id}`)
        }
      }
    }
  }, 120000)

  it('en mode IP : aucun domaine requis, URL par adresse IP et aucun proxy Nginx', async () => {
    for (const id of webInstallers) {
      const installer = getInstaller(id)
      const params = { ...sampleParams(id), access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '' }
      const plan = await installer.generatePlan(dummyCtx(params, SAMPLE_VERSION[id]))
      const ids = plan.steps.map((s) => s.id)
      expect(ids, id).not.toContain('web')
      expect(ids, id).not.toContain('ssl')
      expect(ids, id).not.toContain('proxy')
      expect(plan.meta.result?.url, id).toMatch(/^https?:\/\/203\.0\.113\.10(:\d+)?$/)
      const scripts = plan.steps.map((s) => s.script).join('\n')
      expect(scripts, id).not.toContain('panel.example.com')
      if (installer.uninstall) {
        const uninstall = await installer.uninstall(dummyCtx(params, SAMPLE_VERSION[id]))
        expect(uninstall.map((s) => s.id), id).not.toContain('uninstall-nginx')
      }
    }
  })

  it('en mode sous-domaine : proxy Nginx, HTTPS Let’s Encrypt et sonde du domaine sont planifiés', async () => {
    for (const id of webInstallers) {
      const installer = getInstaller(id)
      const params = { ...sampleParams(id), access_mode: 'domain' }
      const plan = await installer.generatePlan(dummyCtx(params, SAMPLE_VERSION[id]))
      expect(plan.meta.result?.url, id).toBe('https://panel.example.com')
      const ids = plan.steps.map((s) => s.id)
      const scripts = plan.steps.map((s) => s.script).join('\n')
      if (id === 'caddy') {
        // Caddy gère lui-même le certificat Let’s Encrypt (aucune étape Certbot séparée).
        expect(scripts, id).toContain('SITE_ADDR="$NX_DOMAIN"')
        expect(scripts, id).toContain('email %s')
        continue
      }
      expect(ids, id).toContain('ssl')
      expect(scripts, id).toMatch(/certbot (certonly )?--nginx/)
      if (proxyInstallers.includes(id)) {
        expect(ids, id).toEqual(expect.arrayContaining(['proxy', 'ssl', 'web']))
        expect(plan.meta.units, id).toEqual(['docker', 'nginx'])
        expect(scripts, id).toContain(`/etc/nginx/sites-enabled/nx-${id}.conf`)
        const uninstall = await installer.uninstall!(dummyCtx(params, SAMPLE_VERSION[id]))
        expect(uninstall.map((s) => s.id), id).toEqual(['uninstall', 'uninstall-nginx'])
        // Vérification finale : le domaine validé est interrogé localement.
        let cmd = ''
        await installer.verifyInstallation!({
          ...dummyCtx(params, SAMPLE_VERSION[id]),
          exec: async (c: string) => {
            cmd = c
            return { code: 0, stdout: 'WEB=200\n', stderr: '' }
          }
        })
        expect(cmd, id).toContain('--resolve panel.example.com:443:127.0.0.1')
        expect(cmd, id).toContain('https://panel.example.com')
      }
    }
  })

  it('un domaine absent ou invalide est refusé en mode sous-domaine, ignoré en mode IP', async () => {
    for (const id of webInstallers) {
      const installer = getInstaller(id)
      const base = { ...sampleParams(id), access_mode: 'domain' }
      expect(() => installer.generatePlan(dummyCtx({ ...base, domain: '' }, SAMPLE_VERSION[id])), id).toThrow(/domaine est requis/)
      expect(() => installer.generatePlan(dummyCtx({ ...base, domain: 'pas un domaine' }, SAMPLE_VERSION[id])), id).toThrow(/Domaine/)
      if (id === 'caddy') {
        // Caddy obtient automatiquement le certificat dès qu’un domaine est fourni : seul un e-mail invalide est refusé.
        expect(() => installer.generatePlan(dummyCtx({ ...base, ssl_email: 'pas-un-email' }, SAMPLE_VERSION[id])), id).toThrow(/e-mail/i)
      } else {
        expect(() => installer.generatePlan(dummyCtx({ ...base, ssl_email: '' }, SAMPLE_VERSION[id])), id).toThrow(/E-mail Let’s Encrypt/)
      }
      const ip = { ...sampleParams(id), access_mode: 'ip', domain: 'pas un domaine', ssl: 'true', ssl_email: '' }
      expect(() => installer.generatePlan(dummyCtx(ip, SAMPLE_VERSION[id])), id).not.toThrow()
    }
  })

  it('Nginx déjà en écoute : les ports 80/443 sont réutilisables (ss -p avec privilèges administrateur)', async () => {
    const factsOut = [
      '@@OSID@@', 'ubuntu|24.04|Ubuntu 24.04',
      '@@ARCH@@', 'x86_64',
      '@@MEM@@', '4194304',
      '@@DISK@@', '52428800',
      '@@INIT@@', 'systemd',
      '@@PORTS@@', '80 443 ',
      '@@LISTENERS@@',
      '0.0.0.0:80|users:(("nginx",pid=101,fd=6))',
      '[::]:443|users:(("nginx",pid=101,fd=7))',
      '@@END@@'
    ].join('\n')
    let capturedOpts: { sudo?: boolean } | undefined
    const ctx: InstallerContext = {
      ...dummyCtx({}, 'latest'),
      exec: async (_cmd: string, opts?: { sudo?: boolean }) => {
        capturedOpts = opts
        return { code: 0, stdout: factsOut, stderr: '' }
      }
    }
    const facts = await collectHost(ctx)
    expect(capturedOpts?.sudo).toBe(true)
    expect(facts.listeningPorts).toEqual([80, 443])
    expect(facts.listeners).toEqual([{ port: 80, process: 'nginx' }, { port: 443, process: 'nginx' }])
    const ok = evaluateHost(facts, { distros: ['ubuntu'], freePorts: [80, 443], reusableNginxPorts: [80, 443] })
    expect(ok.filter((c) => /^Port /.test(c.label)).map((c) => c.status)).toEqual(['ok', 'ok'])
    expect(ok.find((c) => c.label === 'Port 80')?.detail).toContain('virtual host')
    const conflict = evaluateHost(facts, { distros: ['ubuntu'], freePorts: [80] })
    expect(conflict.find((c) => c.label === 'Port 80')?.status).toBe('error')
    const other = evaluateHost({ ...facts, listeners: [{ port: 80, process: 'apache2' }] }, { distros: ['ubuntu'], freePorts: [80], reusableNginxPorts: [80] })
    expect(other.find((c) => c.label === 'Port 80')?.status).toBe('error')
  })

  it('phpMyAdmin en mode IP : le site Nginx par défaut est retiré et la sonde exige 401 (pas 200)', async () => {
    const installer = getInstaller('phpmyadmin')
    const params = { ...sampleParams('phpmyadmin'), access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '' }
    const plan = await installer.generatePlan(dummyCtx(params, '5.2.3'))
    const configure = plan.steps.find((s) => s.id === 'configure')!.script
    expect(configure).toContain('rm -f /etc/nginx/sites-enabled/default')
    expect(configure).toContain('server_name ${SERVER_NAME};')
    const verify = plan.steps.find((s) => s.id === 'verify')!.script
    expect(verify).toContain('401|403')
    expect(verify).not.toContain('pma.example.com')
    expect(plan.meta.result?.url).toBe('http://203.0.113.10')
    const res = await installer.verifyInstallation!({
      ...dummyCtx(params, '5.2.3'),
      exec: async () => ({ code: 0, stdout: 'NGINX=active\nFPM=active\nHTTP=401\nVER=ok\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    const defaultPage = await installer.verifyInstallation!({
      ...dummyCtx(params, '5.2.3'),
      exec: async () => ({ code: 0, stdout: 'NGINX=active\nFPM=active\nHTTP=200\nVER=ok\n', stderr: '' })
    })
    expect(defaultPage.ok).toBe(false)
  })

  it('Pterodactyl en mode IP : le site Nginx par défaut est retiré et la page du panel est contrôlée', async () => {
    const installer = getInstaller('pterodactyl')
    const params = { ...sampleParams('pterodactyl'), access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '' }
    const plan = await installer.generatePlan(dummyCtx(params, 'v1.15.3'))
    expect(plan.meta.uninstallable).toBe(true)
    expect(plan.steps.some((s) => s.id === 'ssl')).toBe(false)
    const nginxStep = plan.steps.find((s) => s.id === 'nginx_config')!
    expect(nginxStep.env?.NX_SERVER_NAME).toBe('_')
    expect(nginxStep.script).toContain('rm -f /etc/nginx/sites-enabled/default')
    expect(nginxStep.script).toContain('server_name ${NX_SERVER_NAME};')
    const verify = plan.steps.find((s) => s.id === 'verify')!.script
    expect(verify).toContain('http://127.0.0.1/')
    expect(verify).toContain("grep -qi 'pterodactyl'")
    expect(plan.meta.result?.url).toBe('http://203.0.113.10')
    // En mode sous-domaine, le port 80 occupé par Nginx est réutilisable ; en mode IP il doit être libre.
    const factsOut = [
      '@@OSID@@', 'ubuntu|24.04|Ubuntu 24.04', '@@ARCH@@', 'x86_64', '@@MEM@@', '8388608', '@@DISK@@', '52428800', '@@INIT@@', 'systemd',
      '@@PORTS@@', '80 ', '@@LISTENERS@@', '0.0.0.0:80|users:(("nginx",pid=101,fd=6))', '@@END@@'
    ].join('\n')
    const preflight = async (p: Record<string, string>) =>
      installer.validateRequirements({ ...dummyCtx(p, 'v1.15.3'), exec: async () => ({ code: 0, stdout: factsOut, stderr: '' }) })
    const ipPre = await preflight(params)
    expect(ipPre.checks.find((c) => c.label === 'Port 80')?.status).toBe('error')
    const domPre = await preflight({ ...sampleParams('pterodactyl'), access_mode: 'domain', ssl: 'false' })
    expect(domPre.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
    // Le détail d’un contrôle valide montre la valeur saisie, pas un message d’aide.
    const emailCheck = domPre.checks.find((c) => c.label === 'E-mail administrateur')
    expect(emailCheck?.status).toBe('ok')
    expect(emailCheck?.detail).toBe('admin@example.com')
    expect(domPre.checks.find((c) => c.label === 'Prénom administrateur')?.status).toBe('ok')
    expect(domPre.checks.find((c) => c.label === 'Nom administrateur')?.status).toBe('ok')
    const badEmail = await preflight({ ...sampleParams('pterodactyl'), access_mode: 'domain', ssl: 'false', admin_email: 'pas-un-email' })
    expect(badEmail.ok).toBe(false)
    expect(badEmail.checks.find((c) => c.label === 'E-mail administrateur')?.status).toBe('error')
    // Prénom et nom sont obligatoires et doivent contenir au moins une lettre.
    for (const [key, label] of [['admin_first_name', 'Prénom administrateur'], ['admin_last_name', 'Nom administrateur']] as const) {
      for (const bad of ['', '   ', 'Alex2', 'a'.repeat(51)]) {
        const res = await preflight({ ...sampleParams('pterodactyl'), access_mode: 'domain', ssl: 'false', [key]: bad })
        expect(res.ok, `${label} = ${JSON.stringify(bad)}`).toBe(false)
        expect(res.checks.find((c) => c.label === label)?.status).toBe('error')
      }
    }
  })

  it('Nextcloud en mode sous-domaine HTTPS : overwriteprotocol et overwrite.cli.url configurés ; Nginx gère apt et dnf', async () => {
    const installer = getInstaller('nextcloud')
    const params = { ...sampleParams('nextcloud'), access_mode: 'domain' }
    const plan = await installer.generatePlan(dummyCtx(params, 'latest'))
    const proxyConfig = plan.steps.find((s) => s.id === 'proxy_config')!.script
    expect(proxyConfig).toContain("overwriteprotocol --value='https'")
    expect(proxyConfig).toContain('overwrite.cli.url --value="https://$NX_DOMAIN"')
    // L’écriture HTTPS est conditionnée à NX_SSL (donc ignorée en HTTP).
    expect(proxyConfig).toContain('if [ "$NX_SSL" = "true" ]; then')
    expect(proxyConfig.indexOf('overwriteprotocol')).toBeGreaterThan(proxyConfig.indexOf('if [ "$NX_SSL" = "true" ]; then'))
    const proxy = plan.steps.find((s) => s.id === 'proxy')!.script
    expect(proxy).toContain('elif command -v dnf')
    expect(proxy).toContain('CONF=/etc/nginx/conf.d/nx-nextcloud.conf')
    expect(proxy).toContain('CONF=/etc/nginx/sites-available/nx-nextcloud.conf')
  })

  it('paramètres enregistrés sans access_mode : un domaine fourni reste en mode sous-domaine (reprise)', () => {
    const installer = getInstaller('nextcloud')
    expect(normalizeParams(installer, { domain: 'nc.example.com', ssl: 'true' }).access_mode).toBe('domain')
    expect(normalizeParams(installer, { domain: '', ssl: 'false' }).access_mode).toBe('ip')
    expect(normalizeParams(installer, { access_mode: 'ip', domain: 'nc.example.com' }).access_mode).toBe('ip')
    expect(normalizeParams(installer, {}).access_mode).toBe('ip')
  })

  it('helpers partagés : URL, sonde de domaine, ports et étapes proxy', () => {
    const ip = resolveAccess({ access_mode: 'ip', domain: '', ssl: 'false' }, 'ip')
    const dom = resolveAccess({ access_mode: 'domain', domain: 'panel.example.com', ssl: 'true', ssl_email: 'admin@example.com' })
    const domHttp = resolveAccess({ access_mode: 'domain', domain: 'panel.example.com', ssl: 'false' }, 'ip')
    expect(accessUrl(ip, { host: '203.0.113.10', port: 8080 })).toBe('http://203.0.113.10:8080')
    expect(accessUrl(ip, { host: '2001:db8::1', port: '9443', sslInIp: true })).toBe('https://[2001:db8::1]:9443')
    expect(accessUrl(ip, { host: '203.0.113.10' })).toBe('http://203.0.113.10')
    expect(accessUrl(dom, { host: '203.0.113.10', port: 8080 })).toBe('https://panel.example.com')
    expect(accessUrl(domHttp, { host: '203.0.113.10', port: 8080 })).toBe('http://panel.example.com')
    expect(accessUrl(dom, { host: '203.0.113.10', port: 3000, trailingSlash: true })).toBe('https://panel.example.com/')
    expect(accessUnits(ip, ['docker'])).toEqual(['docker'])
    expect(accessUnits(dom, ['docker'])).toEqual(['docker', 'nginx'])
    expect(domainProbeArgs(ip)).toBe('')
    expect(domainProbeCapture(ip)).toBe('')
    expect(domainProbeArgs(dom, '/users/sign_in')).toBe('--resolve panel.example.com:443:127.0.0.1 https://panel.example.com/users/sign_in')
    expect(domainProbeArgs(domHttp)).toBe("-H 'Host: panel.example.com' http://127.0.0.1/")
    expect(domainProbeArgs(dom, '/bad path;rm')).toBe('--resolve panel.example.com:443:127.0.0.1 https://panel.example.com/')
    expect(domainProbeCapture(dom, '/status.php')).toContain('WEB=$(curl')
    expect(domainAccessCheck(ip, '200')).toBeNull()
    expect(domainAccessCheck(dom, '200')).toEqual({ label: 'Accès par le domaine (https://panel.example.com)', status: 'ok', detail: 'HTTP 200' })
    expect(domainAccessCheck(dom, '404')?.status).toBe('error')
    expect(domainAccessCheck(domHttp, '200', '200')?.label).toBe('Accès par le domaine (http://panel.example.com)')
    expect(accessHostPorts(ip, [3000])).toEqual({ freePorts: [3000] })
    expect(accessHostPorts(dom, [3000])).toEqual({ freePorts: [3000, 80, 443], reusableNginxPorts: [80, 443] })
    expect(accessHostPorts(domHttp, [3000])).toEqual({ freePorts: [3000, 80], reusableNginxPorts: [80] })
    expect(accessHostPorts(dom, [80])).toEqual({ freePorts: [80, 443], reusableNginxPorts: [80, 443] })
    // Étapes proxy : vides en mode IP, complètes en mode sous-domaine.
    expect(domainProxySteps(ip, { slug: 'nx-test', upstream: 'http://127.0.0.1:$NX_PORT' })).toEqual([])
    expect(domainProxySteps(dom, { slug: 'nx-test', upstream: 'http://127.0.0.1:$NX_PORT' }).map((s) => s.id)).toEqual(['proxy', 'ssl', 'web'])
    expect(domainProxySteps(domHttp, { slug: 'nx-test', upstream: 'http://127.0.0.1:$NX_PORT' }).map((s) => s.id)).toEqual(['proxy', 'web'])
    expect(domainProxyUninstallSteps(ip, 'nx-test')).toEqual([])
    expect(domainProxyUninstallSteps(dom, 'nx-test').map((s) => s.id)).toEqual(['uninstall-nginx'])
  })

  it('règles partagées du module d’accès (access.ts)', () => {
    expect(accessMode({ access_mode: 'ip', domain: 'panel.example.com' }, 'domain')).toBe('ip')
    expect(accessMode({ access_mode: 'domain' }, 'ip')).toBe('domain')
    expect(accessMode({ domain: 'panel.example.com' }, 'ip')).toBe('domain')
    expect(accessMode({}, 'ip')).toBe('ip')
    const ok = resolveAccess({ access_mode: 'domain', domain: 'panel.example.com', ssl: 'true', ssl_email: 'admin@example.com' })
    expect(ok).toEqual({ mode: 'domain', domain: 'panel.example.com', ssl: true, errors: [] })
    const noMail = resolveAccess({ access_mode: 'domain', domain: 'panel.example.com', ssl: 'true', ssl_email: '' })
    expect(noMail.ssl).toBe(false)
    expect(noMail.errors.join(' ')).toMatch(/E-mail/)
    const noDomain = resolveAccess({ access_mode: 'domain', domain: '', ssl: 'true', ssl_email: '' })
    expect(noDomain.errors.join(' ')).toMatch(/domaine est requis/)
    expect(noDomain.ssl).toBe(false)
    expect(resolveAccess({ access_mode: 'ip', domain: 'panel.example.com', ssl: 'true' }).errors).toEqual([])
    const field = accessModeField('ip')
    expect(isFieldVisible(field, 'ip')).toBe(true)
    expect(isFieldVisible(field, 'domain')).toBe(true)
    for (const key of ACCESS_HIDDEN_IN_IP_MODE) {
      expect(isFieldVisible({ key, label: key, type: 'text' }, 'ip')).toBe(false)
      expect(isFieldVisible({ key, label: key, type: 'text' }, 'domain')).toBe(true)
    }
    const onlyIp = { key: 'port', label: 'Port', type: 'number' as const, accessOnly: 'ip' as const }
    expect(isFieldVisible(onlyIp, 'ip')).toBe(true)
    expect(isFieldVisible(onlyIp, 'domain')).toBe(false)
    // Vaultwarden : l’URL publique ne concerne que l’accès local (reverse proxy externe).
    const externalUrl = { key: 'public_url', label: 'URL publique', type: 'url' as const, accessOnly: 'ip' as const }
    expect(isFieldVisible(externalUrl, 'ip')).toBe(true)
    expect(isFieldVisible(externalUrl, 'domain')).toBe(false)
    expect(urlHost('203.0.113.10')).toBe('203.0.113.10')
    expect(urlHost('2001:db8::1')).toBe('[2001:db8::1]')
  })
})

describe('Analyse des sorties VPS', () => {
  it('détecte la distribution Linux depuis /etc/os-release', () => {
    const ubuntu = parseOsRelease('PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nID=ubuntu\nVERSION_ID="24.04"\nVERSION_CODENAME=noble\n')
    expect(ubuntu.ID).toBe('ubuntu')
    expect(ubuntu.VERSION_ID).toBe('24.04')
    expect(ubuntu.PRETTY_NAME).toBe('Ubuntu 24.04.1 LTS')
    const debian = parseOsRelease('ID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\n')
    expect(debian.ID).toBe('debian')
    expect(debian.VERSION_ID).toBe('12')
  })

  it('parse les ports ss -tulpnH et détecte les doublons', () => {
    const raw = [
      'tcp LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=812,fd=3))',
      'tcp LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=1234,fd=6))',
      'tcp LISTEN 0 511 [::]:80 [::]:* users:(("nginx",pid=1234,fd=7))',
      'udp UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:* users:(("systemd-resolve",pid=500,fd=13))',
      'tcp ESTAB 0 0 10.0.0.1:22 10.0.0.2:50000'
    ].join('\n')
    const ports = parsePorts(raw)
    expect(ports).toHaveLength(4)
    expect(ports[0]).toMatchObject({ port: 22, protocol: 'tcp', process: 'sshd', pid: 812 })
    expect(ports.filter((p) => p.port === 80)).toHaveLength(2)
    expect(ports.some((p) => p.port === 53 && p.protocol === 'udp')).toBe(true)
  })

  it('parse les métriques agrégées', () => {
    const m = parseMetrics('vps-1', 'NXMETRIC cpu=12 mem_total=8388608 mem_avail=6291456 disk_total=107374182400 disk_used=21474836480 uptime=86400 load=0.42')
    expect(m.cpuPercent).toBe(12)
    expect(m.ramPercent).toBe(25)
    expect(m.ramTotalMb).toBe(8192)
    expect(m.diskPercent).toBe(20)
    expect(m.uptimeSec).toBe(86400)
    expect(m.online).toBe(true)
  })

  it('la vérification HTTP réessaie avant d’échouer (services lents au démarrage)', async () => {
    const snippet = httpCodeSnippet('http://127.0.0.1:$NX_PORT/', '200|302')
    expect(snippet).toContain('_try=1')
    expect(snippet).toContain('while [ "$_try" -le 30 ]')
    expect(snippet).toContain('sleep 3')
    expect(snippet).toContain('après 90 s')
    expect(snippet).toContain('case "$CODE" in 200|302) break ;; esac')
    await bashSyntaxCheck(snippet, 'httpCodeSnippet')
    const custom = httpCodeSnippet('http://127.0.0.1/', '200', 5, 1)
    expect(custom).toContain('while [ "$_try" -le 5 ]')
    expect(custom).toContain('sleep 1')
    await bashSyntaxCheck(custom, 'httpCodeSnippet personnalisé')
  })
})

function hostFacts(overrides: Partial<HostFacts> = {}): HostFacts {
  return {
    osId: 'debian',
    versionId: '12',
    prettyName: 'Debian GNU/Linux 12 (bookworm)',
    idLike: [],
    versionCodename: 'bookworm',
    ubuntuCodename: '',
    debianCodename: '',
    arch: 'x86_64',
    memTotalMb: 8192,
    diskFreeMb: 50000,
    init: 'systemd',
    listeningPorts: [],
    listeners: [],
    ...overrides
  }
}

function distroCheck(facts: HostFacts, req: HostRequirements) {
  const check = evaluateHost(facts, req).find((c) => c.label === 'Distribution Linux')
  if (!check) throw new Error('Contrôle Distribution Linux absent')
  return check
}

/** Sortie simulée de HOST_FACTS_SCRIPT (7 champs dans @@OSID@@ : ID|VERSION_ID|PRETTY_NAME|ID_LIKE|VERSION_CODENAME|UBUNTU_CODENAME|DEBIAN_CODENAME). */
function hostFactsOutput(f: Pick<HostFacts, 'osId' | 'versionId' | 'prettyName'> & Partial<HostFacts>, ports = ''): string {
  const osLine = [
    f.osId,
    f.versionId,
    f.prettyName,
    (f.idLike ?? []).join(' '),
    f.versionCodename ?? '',
    f.ubuntuCodename ?? '',
    f.debianCodename ?? ''
  ].join('|')
  return [
    '@@OSID@@',
    osLine,
    '@@ARCH@@',
    f.arch ?? 'x86_64',
    '@@MEM@@',
    String((f.memTotalMb ?? 8192) * 1024),
    '@@DISK@@',
    String((f.diskFreeMb ?? 50000) * 1024),
    '@@INIT@@',
    f.init ?? 'systemd',
    '@@PORTS@@',
    ports,
    '@@LISTENERS@@',
    '',
    '@@END@@'
  ].join('\n')
}

async function preflightWithHost(installerId: string, version: string, params: Record<string, string>, facts: string) {
  const installer = getInstaller(installerId)
  const ctx: InstallerContext = { ...dummyCtx(params, version), exec: async () => ({ code: 0, stdout: facts, stderr: '' }) }
  return installer.validateRequirements(ctx)
}

describe('Compatibilité des distributions Linux', () => {
  it('reconnaît Debian, ses versions et les dérivés Ubuntu/Debian (Linux Mint, Pop!_OS, LMDE)', () => {
    const req: HostRequirements = { distros: ['ubuntu', 'debian'] }
    expect(distroCheck(hostFacts({ osId: 'ubuntu', versionId: '24.04', versionCodename: 'noble', prettyName: 'Ubuntu 24.04.1 LTS' }), req).status).toBe('ok')
    expect(distroCheck(hostFacts({ osId: 'debian', versionId: '13', versionCodename: 'trixie', prettyName: 'Debian GNU/Linux 13 (trixie)' }), req).status).toBe('ok')
    const mint = distroCheck(
      hostFacts({ osId: 'linuxmint', versionId: '22', versionCodename: 'wilma', ubuntuCodename: 'noble', idLike: ['ubuntu', 'debian'], prettyName: 'Linux Mint 22' }),
      req
    )
    expect(mint.status).toBe('ok')
    expect(mint.detail).toContain('dérivé Ubuntu 24.04')
    const pop = distroCheck(
      hostFacts({ osId: 'pop', versionId: '22.04', versionCodename: 'jammy', ubuntuCodename: 'jammy', idLike: ['ubuntu', 'debian'], prettyName: 'Pop!_OS 22.04 LTS' }),
      req
    )
    expect(pop.status).toBe('ok')
    // Vraie LMDE : ID=linuxmint, ID_LIKE=debian, DEBIAN_CODENAME=bookworm (comme Linux Mint a ID=linuxmint, ID_LIKE="ubuntu debian").
    const lmde = distroCheck(
      hostFacts({ osId: 'linuxmint', versionId: '6', versionCodename: 'faye', debianCodename: 'bookworm', idLike: ['debian'], prettyName: 'LMDE 6 (faye)' }),
      req
    )
    expect(lmde.status).toBe('ok')
    expect(lmde.detail).toContain('dérivé Debian 12')
    const lmde7 = distroCheck(
      hostFacts({ osId: 'linuxmint', versionId: '7', versionCodename: 'gigi', debianCodename: 'trixie', idLike: ['debian'], prettyName: 'LMDE 7 (gigi)' }),
      req
    )
    expect(lmde7.status).toBe('ok')
    expect(lmde7.detail).toContain('dérivé Debian 13')
    const lmdeSansCodename = distroCheck(hostFacts({ osId: 'linuxmint', versionId: '6', versionCodename: 'faye', idLike: ['debian'], prettyName: 'LMDE 6 (faye)' }), req)
    expect(lmdeSansCodename.status).toBe('ok')
    expect(lmdeSansCodename.detail).toContain('dérivé Debian 12')
    const elementary = distroCheck(
      hostFacts({ osId: 'elementary', versionId: '7.1', versionCodename: 'horus', ubuntuCodename: 'jammy', idLike: ['ubuntu', 'debian'], prettyName: 'elementary OS 7.1' }),
      req
    )
    expect(elementary.status).toBe('ok')
    expect(elementary.detail).toContain('dérivé Ubuntu 22.04')
    const zorin = distroCheck(
      hostFacts({ osId: 'zorin', versionId: '17', versionCodename: 'jammy', ubuntuCodename: 'jammy', idLike: ['ubuntu'], prettyName: 'Zorin OS 17' }),
      req
    )
    expect(zorin.status).toBe('ok')
    const neon = distroCheck(
      hostFacts({ osId: 'neon', versionId: '24.04', versionCodename: 'noble', ubuntuCodename: 'noble', idLike: ['ubuntu', 'debian'], prettyName: 'KDE neon 6.0' }),
      req
    )
    expect(neon.status).toBe('ok')
  })

  it('refuse les distributions sans APT ni DNF et cite les distributions acceptées', () => {
    const req: HostRequirements = { distros: ['ubuntu', 'debian'] }
    for (const [osId, prettyName, idLike] of [
      ['kali', 'Kali GNU/Linux Rolling', ['debian']],
      ['arch', 'Arch Linux', []],
      ['opensuse-leap', 'openSUSE Leap 15.6', ['suse']]
    ] as const) {
      const c = distroCheck(hostFacts({ osId, prettyName, versionId: 'rolling', idLike: [...idLike] }), req)
      expect(c.status, osId).toBe('error')
      expect(c.detail).toContain('n’est pas prise en charge par ce module')
      expect(c.detail).toContain('Ubuntu, Debian (et dérivés : Linux Mint, Pop!_OS, elementary OS, Zorin OS, LMDE)')
    }
  })

  it('accepte la famille RHEL étendue (RHEL, CentOS, Oracle Linux) pour les modules AlmaLinux/Rocky', () => {
    const req: HostRequirements = { distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'] }
    for (const [osId, prettyName, versionId] of [
      ['rhel', 'Red Hat Enterprise Linux 9.4 (Plow)', '9.4'],
      ['centos', 'CentOS Stream 9', '9'],
      ['ol', 'Oracle Linux Server 9.4', '9.4']
    ] as const) {
      const c = distroCheck(hostFacts({ osId, prettyName, versionId, versionCodename: '' }), req)
      expect(c.status, osId).toBe('ok')
    }
    const err = distroCheck(hostFacts({ osId: 'arch', prettyName: 'Arch Linux', versionId: '', versionCodename: '' }), req)
    expect(err.status).toBe('error')
    expect(err.detail).toContain('RHEL, CentOS, Oracle Linux')
  })

  it('minVersions accepte les versions futures et refuse les versions trop anciennes', () => {
    const req: HostRequirements = { distros: ['ubuntu', 'debian'], minVersions: { ubuntu: '20.04', debian: '11' } }
    expect(distroCheck(hostFacts({ osId: 'ubuntu', versionId: '26.04', versionCodename: 'resolute', prettyName: 'Ubuntu 26.04 LTS' }), req).status).toBe('ok')
    expect(distroCheck(hostFacts({ osId: 'debian', versionId: '14', versionCodename: 'forky', prettyName: 'Debian GNU/Linux 14 (forky)' }), req).status).toBe('ok')
    const old = distroCheck(hostFacts({ osId: 'ubuntu', versionId: '18.04', versionCodename: 'bionic', prettyName: 'Ubuntu 18.04.6 LTS' }), req)
    expect(old.status).toBe('error')
    expect(old.detail).toContain('Ubuntu 20.04 ou plus récent requis')
    expect(isVersionAtLeast('22.04', '22.04')).toBe(true)
    expect(isVersionAtLeast('22.10', '22.04')).toBe(true)
    expect(isVersionAtLeast('20.04', '22.04')).toBe(false)
  })

  it('les modules APT (Apache, Caddy, phpMyAdmin, Adminer, WireGuard, FeatherPanel) acceptent Debian 13 et Ubuntu 26.04', async () => {
    const debian13 = hostFactsOutput({ osId: 'debian', versionId: '13', prettyName: 'Debian GNU/Linux 13 (trixie)', versionCodename: 'trixie' })
    const ubuntu2604 = hostFactsOutput({ osId: 'ubuntu', versionId: '26.04', prettyName: 'Ubuntu 26.04 LTS', versionCodename: 'resolute', ubuntuCodename: 'resolute' })
    for (const id of ['apache', 'caddy', 'phpmyadmin', 'adminer', 'wireguard', 'featherpanel']) {
      for (const facts of [debian13, ubuntu2604]) {
        const pre = await preflightWithHost(id, SAMPLE_VERSION[id], sampleParams(id), facts)
        const distro = pre.checks.find((c) => c.label === 'Distribution Linux')
        expect(distro?.status, `${id}: ${distro?.detail}`).toBe('ok')
      }
    }
  })

  it('Pterodactyl : accepte Debian 12/13, Ubuntu 26.04 et Linux Mint 22 ; refuse Debian 11 en 2.x et Kali', async () => {
    const params = { ...sampleParams('pterodactyl'), access_mode: 'domain', domain: 'panel.example.com', ssl: 'false' }
    const debian12 = hostFactsOutput({ osId: 'debian', versionId: '12', prettyName: 'Debian GNU/Linux 12 (bookworm)', versionCodename: 'bookworm', debianCodename: 'bookworm' })
    const debian13 = hostFactsOutput({ osId: 'debian', versionId: '13', prettyName: 'Debian GNU/Linux 13 (trixie)', versionCodename: 'trixie', debianCodename: 'trixie' })
    const debian11 = hostFactsOutput({ osId: 'debian', versionId: '11', prettyName: 'Debian GNU/Linux 11 (bullseye)', versionCodename: 'bullseye', debianCodename: 'bullseye' })
    const ubuntu26 = hostFactsOutput({ osId: 'ubuntu', versionId: '26.04', prettyName: 'Ubuntu 26.04 LTS', versionCodename: 'resolute', ubuntuCodename: 'resolute' })
    const mint22 = hostFactsOutput({ osId: 'linuxmint', versionId: '22', prettyName: 'Linux Mint 22', idLike: ['ubuntu', 'debian'], versionCodename: 'wilma', ubuntuCodename: 'noble' })
    const lmde6 = hostFactsOutput({ osId: 'linuxmint', versionId: '6', prettyName: 'LMDE 6 (faye)', idLike: ['debian'], versionCodename: 'faye', debianCodename: 'bookworm' })
    const lmde7 = hostFactsOutput({ osId: 'linuxmint', versionId: '7', prettyName: 'LMDE 7 (gigi)', idLike: ['debian'], versionCodename: 'gigi', debianCodename: 'trixie' })
    const kali = hostFactsOutput({ osId: 'kali', versionId: '2025.2', prettyName: 'Kali GNU/Linux Rolling', idLike: ['debian'], versionCodename: 'kali-rolling' })

    const v2Debian12 = await preflightWithHost('pterodactyl', 'v2.0.0', params, debian12)
    expect(v2Debian12.ok, JSON.stringify(v2Debian12.checks)).toBe(true)
    expect(v2Debian12.checks.find((c) => c.label === 'Distribution Linux')?.status).toBe('ok')

    const v1Debian12 = await preflightWithHost('pterodactyl', 'v1.15.3', params, debian12)
    expect(v1Debian12.ok, JSON.stringify(v1Debian12.checks)).toBe(true)

    for (const version of ['v1.15.3', 'v2.0.0']) {
      const debian13Pre = await preflightWithHost('pterodactyl', version, params, debian13)
      expect(debian13Pre.ok, `${version}: ${JSON.stringify(debian13Pre.checks)}`).toBe(true)
      const d13 = debian13Pre.checks.find((c) => c.label === 'Distribution Linux')
      expect(d13?.status, `${version}: ${d13?.detail}`).toBe('ok')
      expect(d13?.detail, version).toContain('Debian GNU/Linux 13')
    }

    const v1Debian11 = await preflightWithHost('pterodactyl', 'v1.15.3', params, debian11)
    expect(v1Debian11.checks.find((c) => c.label === 'Distribution Linux')?.status).toBe('ok')

    const v2Debian11 = await preflightWithHost('pterodactyl', 'v2.0.0', params, debian11)
    const d11 = v2Debian11.checks.find((c) => c.label === 'Distribution Linux')
    expect(d11?.status).toBe('error')
    expect(d11?.detail).toContain('versions acceptées : 12, 13 pour Debian')

    for (const version of ['v1.15.3', 'v2.0.0']) {
      const u26 = await preflightWithHost('pterodactyl', version, params, ubuntu26)
      expect(u26.checks.find((c) => c.label === 'Distribution Linux')?.status, version).toBe('ok')
      const mint = await preflightWithHost('pterodactyl', version, params, mint22)
      const mintCheck = mint.checks.find((c) => c.label === 'Distribution Linux')
      expect(mintCheck?.status, `${version}: ${mintCheck?.detail}`).toBe('ok')
      expect(mintCheck?.detail).toContain('dérivé Ubuntu 24.04')
      const lmde = await preflightWithHost('pterodactyl', version, params, lmde6)
      const lmdeCheck = lmde.checks.find((c) => c.label === 'Distribution Linux')
      expect(lmdeCheck?.status, `${version}: ${lmdeCheck?.detail}`).toBe('ok')
      expect(lmdeCheck?.detail).toContain('dérivé Debian 12')
      const lmde7Pre = await preflightWithHost('pterodactyl', version, params, lmde7)
      const lmde7Check = lmde7Pre.checks.find((c) => c.label === 'Distribution Linux')
      expect(lmde7Check?.status, `${version}: ${lmde7Check?.detail}`).toBe('ok')
      expect(lmde7Check?.detail).toContain('dérivé Debian 13')
    }

    const kaliPre = await preflightWithHost('pterodactyl', 'v2.0.0', params, kali)
    const kaliCheck = kaliPre.checks.find((c) => c.label === 'Distribution Linux')
    expect(kaliCheck?.status).toBe('error')
    expect(kaliCheck?.detail).toContain('Distributions acceptées : Ubuntu, Debian')
  })

  it('Certbot sur dnf : EPEL adapté à la famille EL (RHEL, CentOS Stream, Oracle, Alma/Rocky), Fedora sans EPEL', async () => {
    const step = certbotStep('ssl', 'Certificat SSL')
    expect(step.script).toContain('epel-next-release')
    expect(step.script).toContain('oracle-epel-release-el')
    expect(step.script).toContain('epel-release-latest-')
    expect(step.script).toContain('codeready-builder-for-rhel-')
    expect(step.script).toContain('ol${EL_VER}_developer_EPEL')
    expect(step.script).toContain('dnf install -y certbot python3-certbot-nginx')
    await bashSyntaxCheck(step.script, 'certbotStep')
  })

  it('MySQL : accepte Debian 12 et Debian 13, refuse Kali et Ubuntu 20.04', async () => {
    const cases = [
      [hostFactsOutput({ osId: 'debian', versionId: '12', prettyName: 'Debian GNU/Linux 12 (bookworm)', versionCodename: 'bookworm' }), 'ok'],
      [hostFactsOutput({ osId: 'debian', versionId: '13', prettyName: 'Debian GNU/Linux 13 (trixie)', versionCodename: 'trixie' }), 'ok'],
      [hostFactsOutput({ osId: 'linuxmint', versionId: '6', prettyName: 'LMDE 6 (faye)', idLike: ['debian'], versionCodename: 'faye', debianCodename: 'bookworm' }), 'ok'],
      [hostFactsOutput({ osId: 'kali', versionId: '2025.2', prettyName: 'Kali GNU/Linux Rolling', idLike: ['debian'] }), 'error'],
      [hostFactsOutput({ osId: 'ubuntu', versionId: '20.04', prettyName: 'Ubuntu 20.04.6 LTS', versionCodename: 'focal' }), 'error']
    ] as const
    for (const [facts, expected] of cases) {
      const pre = await preflightWithHost('mysql', 'distro', {}, facts)
      expect(pre.checks.find((c) => c.label === 'Distribution Linux')?.status).toBe(expected)
    }
    const ok = await preflightWithHost('mysql', 'distro', {}, cases[0][0])
    expect(ok.ok, JSON.stringify(ok.checks)).toBe(true)
  })

  it('collectHost lit ID_LIKE et les noms de code (dérivés Ubuntu/Debian)', async () => {
    const out = hostFactsOutput({ osId: 'linuxmint', versionId: '22', prettyName: 'Linux Mint 22', idLike: ['ubuntu', 'debian'], versionCodename: 'wilma', ubuntuCodename: 'noble' })
    const facts = await collectHost({ ...dummyCtx({}, 'v1.15.3'), exec: async () => ({ code: 0, stdout: out, stderr: '' }) })
    expect(facts.osId).toBe('linuxmint')
    expect(facts.idLike).toEqual(['ubuntu', 'debian'])
    expect(facts.versionCodename).toBe('wilma')
    expect(facts.ubuntuCodename).toBe('noble')
    const legacy = await collectHost({
      ...dummyCtx({}, 'v1.15.3'),
      exec: async () => ({ code: 0, stdout: '@@OSID@@\nubuntu|24.04|Ubuntu 24.04\n@@END@@', stderr: '' })
    })
    expect(legacy.idLike).toEqual([])
    expect(legacy.osId).toBe('ubuntu')
  })
})
