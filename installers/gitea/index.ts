import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/gitea'

const fields: ParamField[] = [
  {
    key: 'http_port',
    label: 'Port web de Gitea',
    type: 'number',
    default: '3000',
    min: 1,
    max: 65535,
    group: 'general'
  },
  {
    key: 'ssh_port',
    label: 'Port SSH pour Git',
    type: 'number',
    default: '2222',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Port de l’hôte redirigé vers le serveur SSH intégré de Gitea. Doit être différent de 22 (SSH d’administration du VPS) et du port web.'
  }
]

// Official Gitea Docker Compose example (docs.gitea.com — docker.gitea.com/gitea, volume /data, USER_UID/GID 1000).
const COMPOSE = `services:
  gitea:
    image: docker.gitea.com/gitea:latest
    container_name: nx-gitea
    restart: unless-stopped
    environment:
      USER_UID: "1000"
      USER_GID: "1000"
    ports:
      - "\${NX_HTTP_PORT}:3000"
      - "\${NX_SSH_PORT}:22"
    volumes:
      - ./data:/data`

export const giteaInstaller: InstallerModule = {
  id: 'gitea',
  softwareId: 'gitea',
  name: 'Gitea',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image officielle docker.gitea.com/gitea:latest',
        detail: 'Dernière version stable publiée par Gitea'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const httpPort = Number(p.http_port || '3000')
    const sshPort = Number(p.ssh_port || '2222')
    const errs = [validatePort(httpPort), validatePort(sshPort)].filter(Boolean) as string[]
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      recRamMb: 1024,
      minDiskGb: 2,
      systemd: true,
      freePorts: errs.length ? [] : [httpPort, sshPort]
    })
    if (errs.length) checks.push(check('Ports', false, errs[0]))
    else if (httpPort === sshPort) checks.push(check('Ports', false, 'Les ports web et SSH Git doivent être différents.'))
    else if (sshPort === 22) checks.push(check('Port SSH Git', false, 'Le port 22 est réservé au SSH d’administration du VPS : choisissez un autre port (exemple : 2222).'))
    else checks.push(check('Ports choisis', true, `Web ${httpPort}, SSH Git ${sshPort}`))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const httpPort = Number(p.http_port || '3000')
    const sshPort = Number(p.ssh_port || '2222')
    const e1 = validatePort(httpPort) ?? validatePort(sshPort)
    if (e1) throw new Error(e1)
    if (httpPort === sshPort) throw new Error('Les ports web et SSH Git doivent être différents.')
    if (sshPort === 22) throw new Error('Le port 22 est réservé au SSH d’administration du VPS : choisissez un autre port SSH Git (exemple : 2222).')

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'datadir',
        title: 'Préparation du répertoire de données Gitea',
        description: 'Le volume /data doit appartenir à l’UID/GID 1000 utilisé par l’image officielle (USER_UID / USER_GID)',
        script: `mkdir -p '${DIR}/data'
chown -R 1000:1000 '${DIR}/data'
`,
        verify: `[ -d '${DIR}/data' ] && stat -c 'propriétaire %u:%g' '${DIR}/data'`
      },
      {
        id: 'deploy',
        title: 'Déploiement de Gitea (Docker Compose)',
        description: 'Image officielle docker.gitea.com/gitea:latest, base SQLite dans ./data',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: ['NX_HTTP_PORT=$NX_HTTP_PORT', 'NX_SSH_PORT=$NX_SSH_PORT']
        }),
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur, de l’API de santé et du port SSH Git',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
OK=0
CODE=000
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_HTTP_PORT/api/healthz" || true)
  if [ "$CODE" = "200" ]; then OK=1; break; fi
  sleep 3
done
if [ "$OK" != "1" ]; then echo "Gitea ne répond pas après 120 secondes (code $CODE)." >&2; exit 1; fi
if ! ss -ltnH 2>/dev/null | awk '{print $4}' | grep ":$NX_SSH_PORT$" >/dev/null; then
  echo "Le port SSH Git $NX_SSH_PORT n’est pas en écoute." >&2; exit 1
fi
echo "Gitea opérationnel (web $NX_HTTP_PORT, SSH Git $NX_SSH_PORT)."
`,
        verify: 'echo "Gitea opérationnel"'
      }
    ]

    return {
      steps,
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${httpPort}`,
          adminUrl: `http://${ctx.vps.host}:${httpPort}`,
          version: 'latest',
          notes: [
            `Ouvrez http://${ctx.vps.host}:${httpPort} et cliquez sur « Installer Gitea » : la base SQLite (base de données intégrée) et le fichier app.ini sont créés dans ${DIR}/data. Choisissez ensuite le compte administrateur.`,
            `SSH Git : port ${sshPort} (le port 22 du VPS reste réservé à l’administration SSH).`,
            'Pour HTTPS : placez un reverse proxy (Caddy, Traefik, Nginx Proxy Manager) devant http://127.0.0.1:' + httpPort + '.',
            `Données persistantes : ${DIR}/data (dépôts, configuration, base SQLite).`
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
    const httpPort = safePort(ctx.params.http_port, 3000)
    const sshPort = safePort(ctx.params.ssh_port, 2222)
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HCODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${httpPort}/api/healthz || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${httpPort}/ || true)"; echo "VER=$(docker exec nx-gitea gitea --version 2>/dev/null | head -n1 || true)"; echo "SSH=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ":${sshPort}$" || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    // Before the first web installation Gitea shows its install page and /api/v1/version returns 404:
    // the binary itself is the reliable version source (it works before and after installation).
    const version = (vals.VER ?? '').match(/gitea version\s+(\d+\.\d+\.\d+)/i)?.[1]
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API de santé (/api/healthz)', status: vals.HCODE === '200' ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HCODE}` },
      { label: `Interface web (port ${httpPort})`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` },
      { label: `Port SSH Git ${sshPort} en écoute`, status: Number(vals.SSH) > 0 ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const httpPort = ctx.params.http_port || '3000'
    const sshPort = ctx.params.ssh_port || '2222'
    return {
      url: `http://${ctx.vps.host}:${httpPort}`,
      adminUrl: `http://${ctx.vps.host}:${httpPort}`,
      version: verify?.version ?? 'latest',
      notes: [
        `Ouvrez http://${ctx.vps.host}:${httpPort} puis cliquez sur « Installer Gitea » pour créer la base SQLite et votre compte administrateur.`,
        `SSH Git : port ${sshPort}.`
      ]
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}
