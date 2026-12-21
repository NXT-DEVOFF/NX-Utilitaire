import { describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { CATALOG, SOFTWARE_BY_ID } from '../src/shared/catalog'
import { listInstallers, getInstaller } from '../src/main/deployment/registry'
import { normalizeParams } from '../src/main/deployment/engine'
import { accessHostPorts, collectHost, domainProxySteps, domainProxyUninstallSteps, evaluateHost, httpCodeSnippet } from '../src/main/deployment/installerKit'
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
  netdata: 'stable',
  beszel: 'latest',
  nextcloud: 'latest',
  vaultwarden: 'latest',
  wireguard: 'distro',
  'cloudflare-tunnel': 'latest',
  silo: 'RELEASE.2026-12-16T00-00-00Z',
  gitea: 'latest',
  gitlab: 'latest'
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
  node_token: 'node-token-abcdef123456',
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

function dummyCtx(params: Record<string, string>, version: string): InstallerContext {
  return {
    vps: { id: 'vps-1', name: 'VPS Test', host: '203.0.113.10', port: 22, username: 'root', domain: params.domain ?? '' },
    params,
    version,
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

function bashSyntaxCheck(script: string, label: string): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-test-'))
  const file = path.join(dir, 'script.sh')
  fs.writeFileSync(file, `#!/usr/bin/env bash\nset -euo pipefail\n${script}\n`, 'utf8')
  const res = spawnSync('bash', ['-n', file], { encoding: 'utf8' })
  fs.rmSync(dir, { recursive: true, force: true })
  if (res.error) throw res.error
  expect(res.status, `Syntaxe bash invalide pour ${label} : ${res.stderr}`).toBe(0)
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
        bashSyntaxCheck(step.script, `${installer.id}:${step.id}`)
        if (step.verify) bashSyntaxCheck(step.verify, `${installer.id}:${step.id}:verify`)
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
  })

  it('Pterodactyl : sans SSL, aucune étape certbot', async () => {
    const installer = getInstaller('pterodactyl')
    const params = sampleParams('pterodactyl')
    params.ssl = 'false'
    const plan = await installer.generatePlan(dummyCtx(params, 'v2.0.0'))
    expect(plan.steps.some((s) => s.id === 'ssl')).toBe(false)
    expect(plan.steps.map((s) => s.script).join('\n')).not.toContain('certbot --nginx')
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
    bashSyntaxCheck(withDomain[1].script, 'featherpanel:uninstall-nginx')
    const direct = await installer.uninstall!(dummyCtx({ ...sampleParams('featherpanel'), domain: '', ssl: 'false' }, 'stable'))
    expect(direct.map((s) => s.id)).toEqual(['uninstall'])
  })

  it('Wings : utilise la commande officielle « wings configure » et ne fabrique aucun jeton', async () => {
    const installer = getInstaller('wings')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('wings'), 'v1.13.6'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('wings configure --panel-url "$NX_PANEL_URL" --token "$NX_NODE_TOKEN" --node "$NX_NODE_ID"')
    expect(script).toContain('https://github.com/pterodactyl/wings/releases/download/${NX_VERSION}/wings_linux_${WARCH}')
    expect(() => installer.generatePlan(dummyCtx({ ...sampleParams('wings'), node_token: '' }, 'v1.13.6'))).toThrow()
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

  it('MySQL : paquet Ubuntu officiel, service mysql, base créée via variables NX_*', async () => {
    const installer = getInstaller('mysql')
    const plan = await installer.generatePlan(dummyCtx(sampleParams('mysql'), 'distro'))
    const script = plan.steps.map((s) => s.script).join('\n')
    expect(script).toContain('apt-get install -y mysql-server mysql-client')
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
      'netdata',
      'beszel',
      'nextcloud',
      'vaultwarden',
      'cloudflare-tunnel',
      'silo',
      'gitea',
      'gitlab'
    ]) {
      const installer = getInstaller(id)
      expect(typeof installer.uninstall).toBe('function')
      const steps = await installer.uninstall!(dummyCtx(sampleParams(id), SAMPLE_VERSION[id]))
      expect(steps.length).toBeGreaterThan(0)
      expect(steps[0].script).toContain('down -v --remove-orphans')
      expect(steps[0].script).toContain('rm -rf')
      for (const step of steps) {
        bashSyntaxCheck(step.script, `${id}:uninstall:${step.id}`)
      }
    }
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

  it('Vaultwarden : écoute locale uniquement, DOMAIN officiel et validation de l’URL publique', async () => {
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
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nWEB=200\nBIND=1\nVERSION=1.37.5\n', stderr: '' })
    })
    expect(res.ok).toBe(true)
    expect(res.version).toBe('1.37.5')
    const exposed = await installer.verifyInstallation!({
      ...dummyCtx(params, 'latest'),
      exec: async () => ({ code: 0, stdout: 'RUNNING=1\nALIVE=200\nWEB=200\nBIND=0\nVERSION=1.37.5\n', stderr: '' })
    })
    expect(exposed.ok).toBe(false)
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
    expect(plan.meta.uninstallable).toBe(false)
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
        for (const step of plan.steps) bashSyntaxCheck(step.script, `${id}:${mode}:${step.id}`)
        if (installer.uninstall) {
          const steps = await installer.uninstall(dummyCtx(params, SAMPLE_VERSION[id]))
          for (const step of steps) bashSyntaxCheck(step.script, `${id}:${mode}:uninstall:${step.id}`)
        }
      }
    }
  })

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

  it('la vérification HTTP réessaie avant d’échouer (services lents au démarrage)', () => {
    const snippet = httpCodeSnippet('http://127.0.0.1:$NX_PORT/', '200|302')
    expect(snippet).toContain('_try=1')
    expect(snippet).toContain('while [ "$_try" -le 30 ]')
    expect(snippet).toContain('sleep 3')
    expect(snippet).toContain('après 90 s')
    expect(snippet).toContain('case "$CODE" in 200|302) break ;; esac')
    bashSyntaxCheck(snippet, 'httpCodeSnippet')
    const custom = httpCodeSnippet('http://127.0.0.1/', '200', 5, 1)
    expect(custom).toContain('while [ "$_try" -le 5 ]')
    expect(custom).toContain('sleep 1')
    bashSyntaxCheck(custom, 'httpCodeSnippet personnalisé')
  })
})
