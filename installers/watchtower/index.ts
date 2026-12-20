import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, composeDeployScript, composeUninstallStep, dockerInstallStep, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'

const DIR = '/opt/watchtower'
const SCHEDULE_RE = /^(@(hourly|daily|weekly|monthly)|@every\s+[0-9]{1,4}[smh]|([0-9*,/-]+\s+){4,5}[0-9*,/-]+)$/

function scheduleError(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Planification requise.'
  if (!SCHEDULE_RE.test(v)) return 'Planification invalide (cron 5 ou 6 champs, @daily, @hourly, @weekly, @monthly ou @every 6h).'
  return null
}

const fields: ParamField[] = [
  {
    key: 'schedule',
    label: 'Planification des vérifications',
    type: 'text',
    default: '0 0 4 * * *',
    required: true,
    group: 'general',
    help: 'Expression cron (5 ou 6 champs, secondes en premier) ou prédéfini : @daily, @hourly, @every 6h. Exemple : 0 0 4 * * * = chaque jour à 04:00 (UTC).'
  }
]

const COMPOSE = `services:
  watchtower:
    image: nickfedor/watchtower:latest
    container_name: nx-watchtower
    restart: unless-stopped
    environment:
      WATCHTOWER_LABEL_ENABLE: "true"
      WATCHTOWER_CLEANUP: "true"
      WATCHTOWER_ROLLING_RESTART: "true"
      WATCHTOWER_SCHEDULE: "\${NX_SCHEDULE}"
      TZ: "Etc/UTC"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock`

export const watchtowerInstaller: InstallerModule = {
  id: 'watchtower',
  softwareId: 'watchtower',
  name: 'Watchtower',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image nickfedor/watchtower:latest',
        detail: 'Fork communautaire maintenu de Watchtower (le dépôt containrrr d’origine est archivé depuis décembre 2025)'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true
    })
    const e = scheduleError(ctx.params.schedule ?? '')
    checks.push(check('Planification', !e, e ?? ctx.params.schedule))
    checks.push({
      label: 'Accès au démon Docker',
      status: 'warn',
      detail: 'Watchtower reçoit le socket Docker pour mettre à jour les conteneurs : il peut remplacer n’importe quel conteneur labellisé.'
    })
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const schedule = (ctx.params.schedule ?? '').trim()
    const e = scheduleError(schedule)
    if (e) throw new Error(e)
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Watchtower (mode opt-in par étiquette)',
        description: 'Seuls les conteneurs portant l’étiquette com.centurylinklabs.watchtower.enable=true sont mis à jour',
        script: composeDeployScript({ dir: DIR, composeYaml: COMPOSE, envLines: ['NX_SCHEDULE=$NX_SCHEDULE'] }),
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de la planification',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
OK=0
LOGS=""
for i in $(seq 1 45); do
  LOGS=$(docker logs nx-watchtower 2>&1 || true)
  if printf '%s' "$LOGS" | grep -Eq 'Session done|Next scheduled run'; then OK=1; break; fi
  sleep 2
done
if [ "$OK" != "1" ]; then echo "Watchtower n’a pas démarré correctement (ni cycle immédiat, ni planification) après 90 secondes." >&2; exit 1; fi
echo "Watchtower actif : mode opt-in (étiquette watchtower.enable=true), planification enregistrée et nettoyage des anciennes images."
`,
        verify: 'echo "Watchtower opérationnel"'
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
          version: 'latest',
          notes: [
            `Planification : ${schedule} (heure UTC).`,
            'Mode opt-in : seuls les conteneurs portant l’étiquette com.centurylinklabs.watchtower.enable=true sont mis à jour. Ajoutez cette étiquette aux services à maintenir automatiquement.',
            'Les anciennes images sont supprimées après mise à jour (WATCHTOWER_CLEANUP=true) et les conteneurs redémarrent un par un (WATCHTOWER_ROLLING_RESTART=true).',
            'Image nickfedor/watchtower : fork maintenu de Watchtower, compatible avec Docker 29 (le projet containrrr d’origine est archivé depuis décembre 2025).',
            'Évitez de marquer les bases de données et services avec migrations : réservez le mode automatique aux services sans état.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "VERSION=$(docker logs nx-watchtower 2>&1 | grep -aoE 'Watchtower [0-9]+\\.[0-9]+\\.[0-9]+' | head -n1 | awk '{print $2}' || true)"; echo "LABEL=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-watchtower 2>/dev/null | grep -c '^WATCHTOWER_LABEL_ENABLE=true' || true)"; echo "CLEANUP=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-watchtower 2>/dev/null | grep -c '^WATCHTOWER_CLEANUP=true' || true)"; echo "SCHEDULE=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-watchtower 2>/dev/null | grep '^WATCHTOWER_SCHEDULE=' | head -n1 || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const versionOk = /^\d+\.\d+/.test(vals.VERSION ?? '')
    const schedule = (vals.SCHEDULE ?? '').replace(/^WATCHTOWER_SCHEDULE=/, '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      {
        label: 'Mode opt-in par étiquette',
        status: vals.LABEL === '1' ? ('ok' as const) : ('error' as const),
        detail: vals.LABEL === '1' ? 'WATCHTOWER_LABEL_ENABLE=true' : 'Option absente du conteneur'
      },
      {
        label: 'Nettoyage des anciennes images',
        status: vals.CLEANUP === '1' ? ('ok' as const) : ('error' as const),
        detail: vals.CLEANUP === '1' ? 'WATCHTOWER_CLEANUP=true' : 'Option absente du conteneur'
      },
      {
        label: 'Planification configurée',
        status: schedule && !scheduleError(schedule) ? ('ok' as const) : ('error' as const),
        detail: schedule || 'Absente'
      }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: versionOk ? vals.VERSION : ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const schedule = (ctx.params.schedule ?? '').trim() || '0 0 4 * * *'
    return {
      version: verify?.version ?? 'latest',
      notes: [
        `Planification : ${schedule} (UTC). Seuls les conteneurs avec l’étiquette com.centurylinklabs.watchtower.enable=true sont mis à jour.`,
        'Aucune interface web : consultez les journaux du service depuis l’onglet Services.'
      ]
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}
