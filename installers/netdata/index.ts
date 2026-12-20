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

const DIR = '/opt/netdata'

const fields: ParamField[] = [
  {
    key: 'port',
    label: 'Port web de Netdata',
    type: 'number',
    default: '19999',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Netdata utilise le réseau de l’hôte (network_mode: host) : le port est occupé directement sur le VPS.'
  }
]

// Official Netdata Docker Compose example (packaging/docker/README.md, netdata/netdata).
const COMPOSE = `services:
  netdata:
    image: netdata/netdata:stable
    container_name: nx-netdata
    hostname: nx-netdata
    restart: unless-stopped
    pid: host
    network_mode: host
    cap_add:
      - SYS_PTRACE
      - SYS_ADMIN
    security_opt:
      - apparmor:unconfined
    environment:
      NETDATA_LISTENER_PORT: "\${NX_PORT}"
    volumes:
      - netdataconfig:/etc/netdata
      - netdatalib:/var/lib/netdata
      - netdatacache:/var/cache/netdata
      - /:/host/root:ro,rslave
      - /etc/passwd:/host/etc/passwd:ro
      - /etc/group:/host/etc/group:ro
      - /etc/localtime:/etc/localtime:ro
      - /proc:/host/proc:ro
      - /sys:/host/sys:ro
      - /etc/os-release:/host/etc/os-release:ro
      - /var/log:/host/var/log:ro
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - /run/dbus:/run/dbus:ro
volumes:
  netdataconfig:
  netdatalib:
  netdatacache:`

export const netdataInstaller: InstallerModule = {
  id: 'netdata',
  softwareId: 'netdata',
  name: 'Netdata',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'stable',
        label: 'Image officielle netdata/netdata:stable',
        detail: 'Dernière version stable publiée sur Docker Hub par Netdata'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const port = Number(ctx.params.port || '19999')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    checks.push({
      label: 'Privilèges du conteneur',
      status: 'warn',
      detail: 'Netdata lit les métriques de l’hôte : SYS_PTRACE, SYS_ADMIN, pid: host, network_mode: host et socket Docker en lecture seule.'
    })
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const port = Number(ctx.params.port || '19999')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Netdata (Docker Compose)',
        description: 'Exemple Docker Compose officiel netdata/netdata:stable (réseau hôte, volumes persistants)',
        script: composeDeployScript({ dir: DIR, composeYaml: COMPOSE, envLines: ['NX_PORT=$NX_PORT'] }),
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’API Netdata',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
INFO=""
for i in $(seq 1 40); do
  INFO=$(curl -fsS --max-time 10 "http://127.0.0.1:$NX_PORT/api/v1/info" 2>/dev/null || true)
  if printf '%s' "$INFO" | grep -q '"version"'; then break; fi
  if [ "$i" = "40" ]; then echo "Netdata ne répond pas après 120 secondes (réponse : \${INFO:-aucune})." >&2; exit 1; fi
  sleep 3
done
echo "Netdata opérationnel sur le port $NX_PORT."
`,
        verify: 'echo "Netdata opérationnel"'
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
          url: `http://${ctx.vps.host}:${port}`,
          adminUrl: `http://${ctx.vps.host}:${port}`,
          version: 'stable',
          notes: [
            `Tableau de bord Netdata : http://${ctx.vps.host}:${port} (aucune authentification par défaut : limitez l’accès par pare-feu ou placez un reverse proxy).`,
            'Le conteneur utilise le réseau de l’hôte et les volumes nommés netdataconfig, netdatalib, netdatacache.',
            'Pour centraliser plusieurs serveurs, connectez le nœud à Netdata Cloud depuis l’interface (facultatif).',
            'Le pare-feu du VPS n’a pas été modifié : ouvrez le port si vous devez y accéder depuis Internet.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '19999')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 19999
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "INFO=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/api/v1/info 2>/dev/null | tr -d '\\n\\r' || true)"; echo "LISTEN=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ':${port}$' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const info = vals.INFO ?? ''
    const version = info.match(/"version"\s*:\s*"([^"]+)"/)?.[1]?.replace(/^v/, '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API Netdata (/api/v1/info)', status: version ? ('ok' as const) : ('error' as const), detail: version ? `Netdata ${version}` : 'Aucune réponse exploitable' },
      { label: `Port ${port} en écoute`, status: Number(vals.LISTEN) > 0 ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.port || '19999'
    return {
      url: `http://${ctx.vps.host}:${port}`,
      adminUrl: `http://${ctx.vps.host}:${port}`,
      version: verify?.version ?? 'stable',
      notes: ['Aucune authentification par défaut : restreignez l’accès au port par pare-feu ou reverse proxy.']
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}
