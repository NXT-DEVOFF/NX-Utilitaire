import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  accessHostPorts,
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  domainProxySteps,
  domainProxyUninstallSteps,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validateComposeSecret, validateHost, validatePort } from '../../src/shared/validators'

const DIR = '/opt/gitlab'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port HTTP, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('gitlab.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers GitLab (127.0.0.1:port HTTP) et l’URL externe de GitLab utilise ce domaine.'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'http_port',
    label: 'Port HTTP de GitLab',
    type: 'number',
    default: '8929',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Port HTTP de l’hôte. En mode IP, le serveur web interne de GitLab écoute sur le même port. En mode sous-domaine, ce port n’est publié que sur 127.0.0.1 pour Nginx (GitLab écoute sur le port 80 interne).'
  },
  {
    key: 'ssh_port',
    label: 'Port SSH pour Git',
    type: 'number',
    default: '2424',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Port de l’hôte redirigé vers le serveur SSH Git interne (22). Doit être différent de 22 (SSH d’administration du VPS) et du port HTTP.'
  },
  {
    key: 'root_password',
    label: 'Mot de passe initial du compte root',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères). Transmis par la variable officielle GITLAB_ROOT_PASSWORD, jamais journalisé ; à changer après la première connexion.'
  }
]

// Official GitLab CE Docker Compose setup (docs.gitlab.com/install/docker, « Expose GitLab on different ports »):
// config/logs/data volumes, shm_size 256m, GITLAB_OMNIBUS_CONFIG with external_url and gitlab_shell_ssh_port.
// Direct IP mode: Omnibus NGINX listens inside the container on the port of external_url (e.g. 8929:8929), SSH stays port:22.
// Domain mode: Omnibus NGINX listens on 80/http inside the container (listen_https false, Let's Encrypt disabled),
// the port is published on 127.0.0.1 only and the host Nginx terminates HTTP/HTTPS for the domain.
const COMPOSE_IP = `services:
  gitlab:
    image: gitlab/gitlab-ce:latest
    container_name: nx-gitlab
    restart: unless-stopped
    hostname: "\${NX_HOSTNAME}"
    shm_size: "256m"
    environment:
      GITLAB_OMNIBUS_CONFIG: |
        external_url '\${NX_EXTERNAL_URL}'
        gitlab_rails['gitlab_shell_ssh_port'] = \${NX_SSH_PORT}
        puma['worker_processes'] = 2
        prometheus_monitoring['enable'] = false
      GITLAB_ROOT_PASSWORD: "\${NX_ROOT_PASSWORD}"
    ports:
      - "\${NX_HTTP_PORT}:\${NX_HTTP_PORT}"
      - "\${NX_SSH_PORT}:22"
    volumes:
      - ./config:/etc/gitlab
      - ./logs:/var/log/gitlab
      - ./data:/var/opt/gitlab`

function composeDomain(ssl: boolean): string {
  const headers = ssl
    ? `        nginx['proxy_set_headers'] = { "X-Forwarded-Proto" => "https", "X-Forwarded-Ssl" => "on" }\n`
    : ''
  return `services:
  gitlab:
    image: gitlab/gitlab-ce:latest
    container_name: nx-gitlab
    restart: unless-stopped
    hostname: "\${NX_HOSTNAME}"
    shm_size: "256m"
    environment:
      GITLAB_OMNIBUS_CONFIG: |
        external_url '\${NX_EXTERNAL_URL}'
        gitlab_rails['gitlab_shell_ssh_port'] = \${NX_SSH_PORT}
        nginx['listen_port'] = 80
        nginx['listen_https'] = false
        letsencrypt['enable'] = false
${headers}        puma['worker_processes'] = 2
        prometheus_monitoring['enable'] = false
      GITLAB_ROOT_PASSWORD: "\${NX_ROOT_PASSWORD}"
    ports:
      - "\${NX_HTTP_BIND_IP}:\${NX_HTTP_PORT}:80"
      - "\${NX_SSH_PORT}:22"
    volumes:
      - ./config:/etc/gitlab
      - ./logs:/var/log/gitlab
      - ./data:/var/opt/gitlab`
}

export const gitlabInstaller: InstallerModule = {
  id: 'gitlab',
  softwareId: 'gitlab',
  name: 'GitLab',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image officielle gitlab/gitlab-ce:latest (GitLab Community Edition)',
        detail: 'Dernière version publiée sur Docker Hub — démarrage initial long (plusieurs minutes)'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const httpPort = Number(p.http_port || '8929')
    const sshPort = Number(p.ssh_port || '2424')
    const errs = [validatePort(httpPort), validatePort(sshPort)].filter(Boolean) as string[]
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, errs.length ? [] : [httpPort, sshPort])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 4096,
      recRamMb: 8192,
      minDiskGb: 10,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (errs.length) checks.push(check('Ports', false, errs[0]))
    else if (httpPort === sshPort) checks.push(check('Ports', false, 'Les ports HTTP et SSH Git doivent être différents.'))
    else if (sshPort === 22) checks.push(check('Port SSH Git', false, 'Le port 22 est réservé au SSH d’administration du VPS : choisissez un autre port (exemple : 2424).'))
    else checks.push(check('Ports choisis', true, `HTTP ${httpPort}, SSH Git ${sshPort}`))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine', false, e))
    const ep = validateComposeSecret(p.root_password ?? '')
    checks.push(check('Mot de passe root', !ep, ep ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const httpPort = Number(p.http_port || '8929')
    const sshPort = Number(p.ssh_port || '2424')
    const e1 = validatePort(httpPort) ?? validatePort(sshPort)
    if (e1) throw new Error(e1)
    if (httpPort === sshPort) throw new Error('Les ports HTTP et SSH Git doivent être différents.')
    if (sshPort === 22) throw new Error('Le port 22 est réservé au SSH d’administration du VPS : choisissez un autre port SSH Git (exemple : 2424).')
    const ep = validateComposeSecret(p.root_password ?? '')
    if (ep) throw new Error(ep)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const domain = access.mode === 'domain' ? access.domain : ''

    const rawHost = ctx.vps.host.trim()
    const safeHost = !validateHost(rawHost) ? rawHost : 'localhost'
    const hostname = domain || (safeHost.includes(':') ? 'gitlab' : safeHost)
    const externalUrl = accessUrl(access, { host: safeHost, port: httpPort })
    const url = externalUrl

    const envLines = [
      'NX_HTTP_PORT=$NX_HTTP_PORT',
      'NX_SSH_PORT=$NX_SSH_PORT',
      'NX_ROOT_PASSWORD=$NX_ROOT_PASSWORD',
      `NX_HOSTNAME=${hostname}`,
      `NX_EXTERNAL_URL=${externalUrl}`
    ]
    if (domain) envLines.push('NX_HTTP_BIND_IP=127.0.0.1')

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de GitLab CE (Docker Compose)',
        description: 'Image officielle gitlab/gitlab-ce:latest, volumes ./config, ./logs et ./data (image d’environ 5 Go à télécharger)',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: domain ? composeDomain(access.ssl) : COMPOSE_IP,
          envLines
        }),
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de la page de connexion GitLab',
        description: 'Le premier démarrage configure et démarre tous les composants GitLab : jusqu’à 15 minutes',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
OK=0
CODE=000
for i in $(seq 1 180); do
  CODE=$(curl -s -o /tmp/nx-gitlab-signin.html -w '%{http_code}' --max-time 20 "http://127.0.0.1:$NX_HTTP_PORT/users/sign_in" || true)
  if [ "$CODE" = "200" ] && grep -qi 'gitlab' /tmp/nx-gitlab-signin.html 2>/dev/null; then OK=1; break; fi
  if [ "$i" = "180" ]; then echo "GitLab n’est pas prêt après 900 secondes (dernier code HTTP : $CODE)." >&2; rm -f /tmp/nx-gitlab-signin.html; exit 1; fi
  sleep 5
done
rm -f /tmp/nx-gitlab-signin.html

echo "GitLab opérationnel sur le port $NX_HTTP_PORT."
`,
        verify: 'echo "GitLab opérationnel"'
      }
    ]
    steps.push(
      ...domainProxySteps(access, {
        slug: 'nx-gitlab',
        upstream: 'http://127.0.0.1:$NX_HTTP_PORT',
        clientMaxBodySize: '1024m',
        allowed: '200',
        path: '/users/sign_in'
      })
    )

    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url,
          adminUrl: `${url}/users/sign_in`,
          username: 'root',
          version: 'latest',
          notes: [
            'Compte initial : root, avec le mot de passe saisi à l’installation (variable officielle GITLAB_ROOT_PASSWORD, jamais journalisé). Changez-le après la première connexion.',
            domain
              ? `URL externe (external_url) : ${externalUrl} — Nginx relaie ${url} vers 127.0.0.1:${httpPort}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} Le port HTTP ${httpPort} n’est plus publié que sur 127.0.0.1.`
              : `URL externe (external_url) : ${externalUrl}.`,
            `SSH Git : port ${sshPort}. Ports : HTTP ${httpPort}, SSH Git ${sshPort}.`,
            'Premier démarrage : jusqu’à 15 minutes selon le VPS (environ 10 minutes sur 2 cœurs, configuration Omnibus complète). Ressources : 4 Go de RAM minimum, 8 Go recommandés, 10 Go de disque libre.',
            `Données persistantes : ${DIR}/config, ${DIR}/logs et ${DIR}/data (supprimées à la désinstallation).`
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const safePort = (raw: string | undefined, fallback: number): number => {
      const n = Number(raw || fallback)
      return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback
    }
    const httpPort = safePort(ctx.params.http_port, 8929)
    const sshPort = safePort(ctx.params.ssh_port, 2424)
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/users/sign_in')
    // /-/health and /-/readiness are monitoring endpoints restricted by GitLab’s IP allowlist
    // (localhost only by default): behind Docker NAT the request comes from the bridge gateway
    // and gets a 404. The public sign-in page is an end-to-end check that needs no allowlist change.
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${httpPort}/users/sign_in || true)"; echo "PAGE=$(curl -s --max-time 15 http://127.0.0.1:${httpPort}/users/sign_in 2>/dev/null | grep -ci 'gitlab' || true)"; echo "SSH=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ":${sshPort}$" || true)"; echo "MANIFEST=$(docker exec nx-gitlab head -n 1 /opt/gitlab/version-manifest.txt 2>/dev/null || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = vals.HTTP === '200'
    const pageOk = Number(vals.PAGE) > 0
    const version = (vals.MANIFEST ?? '').match(/(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)/i)?.[1]
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'Page de connexion (/users/sign_in)', status: httpOk && pageOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}${pageOk ? '' : ' — contenu GitLab absent'}` },
      { label: `Port SSH Git ${sshPort} en écoute`, status: Number(vals.SSH) > 0 ? ('ok' as const) : ('error' as const) }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, '200')
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const httpPort = ctx.params.http_port || '8929'
    const sshPort = ctx.params.ssh_port || '2424'
    const access = resolveAccess(ctx.params, 'ip')
    const rawHost = ctx.vps.host.trim()
    const safeHost = !validateHost(rawHost) ? rawHost : 'localhost'
    const url = accessUrl(access, { host: safeHost, port: httpPort })
    return {
      url,
      adminUrl: `${url}/users/sign_in`,
      username: 'root',
      version: verify?.version ?? 'latest',
      notes: [
        'Le mot de passe root est celui saisi lors de l’installation (jamais journalisé).',
        `SSH Git : port ${sshPort}.`
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-gitlab')]
  }
}
