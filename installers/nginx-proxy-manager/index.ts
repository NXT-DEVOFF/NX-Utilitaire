import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  httpCodeSnippet,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { validateComposeSecret, validateEmail, validatePath, validatePort } from '../../src/shared/validators'

const fields: ParamField[] = [
  { key: 'http_port', label: 'Port HTTP public', type: 'number', default: '80', min: 1, max: 65535, group: 'general' },
  { key: 'https_port', label: 'Port HTTPS public', type: 'number', default: '443', min: 1, max: 65535, group: 'general' },
  { key: 'admin_port', label: 'Port de l’interface d’administration', type: 'number', default: '81', min: 1, max: 65535, group: 'general', help: 'L’image officielle récente n’a plus de compte par défaut : le compte administrateur est créé au démarrage avec l’e-mail et le mot de passe saisis ci-dessous (variables officielles INITIAL_ADMIN_EMAIL et INITIAL_ADMIN_PASSWORD).' },
  { key: 'admin_email', label: 'E-mail administrateur', type: 'email', required: true, group: 'access', placeholder: 'admin@mondomaine.fr', help: 'Sert d’identifiant pour la connexion à l’interface d’administration.' },
  { key: 'admin_password', label: 'Mot de passe administrateur', type: 'password', secret: true, required: true, group: 'access', validate: 'compose_secret', help: 'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Créé à la première initialisation ; jamais enregistré dans les journaux de NX-UTILITAIRE.' },
  { key: 'data_dir', label: 'Répertoire des données persistantes', type: 'text', default: '/opt/nginx-proxy-manager', group: 'advanced', validate: 'path', help: 'Contient data/ (base SQLite, configuration) et letsencrypt/ (certificats).' }
]

const versions: VersionOption[] = [
  { value: 'latest', label: 'Image officielle jc21/nginx-proxy-manager:latest', detail: 'Dernière image publiée sur Docker Hub' }
]

const HTTP_OK = '200|301|302|303|307|308|401|403'

export const nginxProxyManagerInstaller: InstallerModule = {
  id: 'nginx-proxy-manager',
  softwareId: 'nginx-proxy-manager',
  name: 'Nginx Proxy Manager',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const ports = [Number(p.http_port || '80'), Number(p.https_port || '443'), Number(p.admin_port || '81')]
    const portErrors = ports.map((x) => validatePort(x)).filter(Boolean) as string[]
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      minDiskGb: 4,
      systemd: true,
      freePorts: portErrors.length ? [] : ports
    })
    if (portErrors.length) checks.push(check('Ports', false, portErrors[0]))
    else if (new Set(ports).size !== ports.length) checks.push(check('Ports', false, 'Les trois ports doivent être différents.'))
    else checks.push(check('Ports choisis', true, `HTTP ${ports[0]}, HTTPS ${ports[1]}, Admin ${ports[2]}`))
    const dirErr = validatePath(p.data_dir || '/opt/nginx-proxy-manager')
    checks.push(check('Répertoire de stockage', !dirErr, dirErr ?? p.data_dir))
    const emailErr = validateEmail(p.admin_email ?? '')
    checks.push(check('E-mail administrateur', !emailErr, emailErr ?? p.admin_email))
    const passErr = validateComposeSecret(p.admin_password ?? '')
    checks.push(check('Mot de passe administrateur', !passErr, passErr ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const dir = p.data_dir || '/opt/nginx-proxy-manager'
    const dirErr = validatePath(dir)
    if (dirErr) throw new Error(dirErr)
    const ports = [Number(p.http_port || '80'), Number(p.https_port || '443'), Number(p.admin_port || '81')]
    for (const port of ports) {
      const e = validatePort(port)
      if (e) throw new Error(e)
    }
    if (new Set(ports).size !== ports.length) throw new Error('Les ports HTTP, HTTPS et administration doivent être différents.')
    const emailErr = validateEmail(p.admin_email ?? '')
    if (emailErr) throw new Error(emailErr)
    const passErr = validateComposeSecret(p.admin_password ?? '')
    if (passErr) throw new Error(passErr)
    const steps = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Nginx Proxy Manager (Docker Compose)',
        description: 'Architecture officielle jc21 : SQLite dans ./data, certificats dans ./letsencrypt',
        script: `DIR='${dir}'
mkdir -p "$DIR/data" "$DIR/letsencrypt"
cat > "$DIR/docker-compose.yml" <<'NXCOMPOSE'
services:
  app:
    image: jc21/nginx-proxy-manager:latest
    container_name: nx-nginx-proxy-manager
    restart: unless-stopped
    ports:
      - "\${NX_HTTP_PORT}:80"
      - "\${NX_HTTPS_PORT}:443"
      - "\${NX_ADMIN_PORT}:81"
    environment:
      INITIAL_ADMIN_EMAIL: "\${NX_ADMIN_EMAIL}"
      INITIAL_ADMIN_PASSWORD: "\${NX_ADMIN_PASSWORD}"
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
NXCOMPOSE
cat > "$DIR/.env" <<NXENV
NX_HTTP_PORT=$NX_HTTP_PORT
NX_HTTPS_PORT=$NX_HTTPS_PORT
NX_ADMIN_PORT=$NX_ADMIN_PORT
NX_ADMIN_EMAIL=$NX_ADMIN_EMAIL
NX_ADMIN_PASSWORD=$NX_ADMIN_PASSWORD
NXENV
chmod 600 "$DIR/.env"
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" pull
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" up -d --remove-orphans
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" ps
`,
        verify: `test -f '${dir}/docker-compose.yml' && test -s '${dir}/.env' && chmod 600 '${dir}/.env' && echo "Pile Docker Compose créée"`
      },
      {
        id: 'verify',
        title: 'Vérification des conteneurs, des ports et de l’accès web',
        script: `DIR='${dir}'
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
${httpCodeSnippet('http://127.0.0.1:$NX_ADMIN_PORT/', HTTP_OK)}API=""
for i in $(seq 1 30); do
  API=$(curl -fsS --max-time 10 "http://127.0.0.1:$NX_ADMIN_PORT/api/" 2>/dev/null || true)
  if printf '%s' "$API" | grep -Eq '"setup"[[:space:]]*:[[:space:]]*true'; then break; fi
  if [ "$i" = "30" ]; then echo "Le compte administrateur n’est pas créé après 60 secondes (API : \${API:-aucune})." >&2; exit 1; fi
  sleep 2
done
echo "Compte administrateur actif (API setup=true)."
echo "Interface d'administration accessible sur le port $NX_ADMIN_PORT."
`,
        verify: 'echo "Nginx Proxy Manager opérationnel"'
      }
    ]
    return {
      steps,
      meta: {
        units: ['docker'],
        composeDir: dir,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${ports[2]}`,
          adminUrl: `http://${ctx.vps.host}:${ports[2]}`,
          username: p.admin_email,
          version: 'latest',
          notes: [
            `Compte administrateur : ${p.admin_email}. Il est créé au premier démarrage par l’image officielle (variables officielles INITIAL_ADMIN_EMAIL et INITIAL_ADMIN_PASSWORD) ; le mot de passe est celui saisi dans le formulaire et n’est jamais enregistré dans les journaux de NX-UTILITAIRE.`,
            `Ports : HTTP ${ports[0]}, HTTPS ${ports[1]}, administration ${ports[2]}.`,
            `Données persistantes : ${dir}/data et ${dir}/letsencrypt.`,
            'Vous pouvez maintenant créer des proxys pour plusieurs domaines et sous-domaines, avec certificats Let’s Encrypt.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const dir = p.data_dir || '/opt/nginx-proxy-manager'
    const port = Number(p.admin_port || '81')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${dir}' -f '${dir}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ || true)"; echo "LISTEN=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ':${port}$' || true)"; echo "API=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/api/ 2>/dev/null | tr -d '\\n\\r' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|303|307|308|401|403)$/.test(vals.HTTP ?? '')
    const api = vals.API ?? ''
    // "setup": true means an administrator exists. With "setup": false, the public admin port serves the open first-user screen.
    const setupOk = /"setup"\s*:\s*true/.test(api)
    const ver = api.match(/"version"\s*:\s*\{\s*"major"\s*:\s*(\d+)\s*,\s*"minor"\s*:\s*(\d+)\s*,\s*"revision"\s*:\s*(\d+)/)
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: `Port d’administration ${port}`, status: Number(vals.LISTEN) > 0 ? ('ok' as const) : ('error' as const) },
      { label: 'Interface web joignable', status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` },
      {
        label: 'Compte administrateur créé',
        status: setupOk ? ('ok' as const) : ('error' as const),
        detail: setupOk ? 'Compte initial actif (aucune page de création ouverte)' : 'Compte administrateur absent : la page de création du premier compte serait ouverte sur le port public.'
      }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ver ? `${ver[1]}.${ver[2]}.${ver[3]}` : ctx.version }
  },

  getResultSummary(ctx: InstallerContext) {
    const port = ctx.params.admin_port || '81'
    return {
      url: `http://${ctx.vps.host}:${port}`,
      adminUrl: `http://${ctx.vps.host}:${port}`,
      username: ctx.params.admin_email || undefined,
      version: 'latest',
      notes: ['Le compte administrateur utilise l’e-mail et le mot de passe saisis lors de l’installation (jamais enregistrés dans les journaux de NX-UTILITAIRE).']
    }
  },

  async uninstall(ctx: InstallerContext) {
    return [composeUninstallStep(ctx.params.data_dir || '/opt/nginx-proxy-manager')]
  }
}
