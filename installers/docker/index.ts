import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { DOCKER_INSTALL_SNIPPET, collectHost, dockerInstallStep, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'

const versions: VersionOption[] = [
  { value: 'official', label: 'Dépôt officiel Docker (dernière version stable)', detail: 'download.docker.com' }
]

export const dockerInstaller: InstallerModule = {
  id: 'docker',
  softwareId: 'docker',
  name: 'Docker Engine',
  fields: [],

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    return makePreflight(
      evaluateHost(facts, {
        distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
        archs: ['x86_64', 'aarch64'],
        minRamMb: 512,
        minDiskGb: 2,
        systemd: true
      })
    )
  },

  generatePlan(_ctx: InstallerContext): PlanResult {
    return {
      steps: [dockerInstallStep()],
      meta: { units: ['docker'], supportsUpdate: false, uninstallable: false }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec(
      `echo "DOCKER=$(docker --version 2>/dev/null || echo absent)"; echo "COMPOSE=$(docker compose version 2>/dev/null || echo absent)"; echo "ACTIVE=$(systemctl is-active docker 2>/dev/null || true)"; echo "INFO=$(docker info >/dev/null 2>&1 && echo ok || echo ko)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Docker Engine', status: vals.DOCKER && vals.DOCKER !== 'absent' ? ('ok' as const) : ('error' as const), detail: vals.DOCKER },
      { label: 'Plugin Docker Compose', status: vals.COMPOSE && vals.COMPOSE !== 'absent' ? ('ok' as const) : ('error' as const), detail: vals.COMPOSE },
      { label: 'Service docker actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Démon Docker accessible', status: vals.INFO === 'ok' ? ('ok' as const) : ('error' as const) }
    ]
    const version = (vals.DOCKER ?? '').replace(/^Docker version\s*/i, '').split(',')[0] || undefined
    return { ok: checks.every((c) => c.status === 'ok'), checks, version }
  },

  getResultSummary() {
    return {
      notes: ['Docker Engine et le plugin Docker Compose sont installés et actifs.', 'Le pare-feu du VPS n’a pas été modifié.']
    }
  }
}

export const dockerComposeInstaller: InstallerModule = {
  id: 'docker-compose',
  softwareId: 'docker-compose',
  name: 'Docker Compose',
  fields: [],

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [{ value: 'official', label: 'Plugin officiel Docker Compose v2', detail: 'Inclus dans le dépôt Docker' }]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    return makePreflight(
      evaluateHost(facts, {
        distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
        archs: ['x86_64', 'aarch64'],
        minRamMb: 512,
        minDiskGb: 2,
        systemd: true
      })
    )
  },

  generatePlan(_ctx: InstallerContext): PlanResult {
    return {
      steps: [
        {
          id: 'compose',
          title: 'Installation du plugin Docker Compose',
          description: DOCKER_INSTALL_SNIPPET.includes('docker-compose-plugin') ? 'Docker Engine et le plugin Compose sont installés depuis le dépôt officiel' : '',
          script: `if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  echo "Docker Compose déjà disponible."
else
${DOCKER_INSTALL_SNIPPET}
fi
docker compose version
`,
          verify: 'docker compose version'
        }
      ],
      meta: { units: ['docker'], supportsUpdate: false, uninstallable: false }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec('docker compose version 2>&1 || true')
    const line = res.stdout.trim().split('\n')[0] ?? ''
    const ok = /Docker Compose version/.test(line)
    return {
      ok,
      checks: [{ label: 'Plugin Docker Compose', status: ok ? 'ok' : 'error', detail: line }],
      version: ok ? line.replace(/^Docker Compose version\s*/i, '').trim() : undefined
    }
  },

  getResultSummary() {
    return { notes: ['La commande « docker compose » est disponible.'] }
  }
}
