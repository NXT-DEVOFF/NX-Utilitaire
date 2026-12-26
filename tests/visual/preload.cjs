// Fake window.nx API for the visual test. No real network, SSH, database or filesystem access:
// every promise resolves with realistic sample data so each page renders its normal state.
const { contextBridge } = require('electron')

const now = Date.now()
const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString()
const HOUR = 3600_000
const DAY = 86_400_000

let settings = {
  language: 'fr',
  theme: 'dark',
  notifications: true,
  simulationMode: false,
  maxConcurrentSsh: 3,
  backupsDir: 'C:\\Users\\Administrator\\AppData\\Roaming\\nx-utilitaire\\backups',
  logsDir: 'C:\\Users\\Administrator\\AppData\\Roaming\\nx-utilitaire\\logs',
  sshTimeoutSec: 20,
  defaultSsl: true,
  monitoringEnabled: true,
  monitoringIntervalMin: 5,
  certExpiryDays: 14
}

const vps = [
  {
    id: 'vps-1',
    name: 'VPS Alpha',
    host: '203.0.113.10',
    port: 22,
    username: 'root',
    authType: 'key',
    domain: 'alpha.example.com',
    description: 'Primary game server',
    hostFingerprint: 'SHA256:demo-fingerprint-alpha',
    status: 'online',
    lastError: '',
    hasPassword: false,
    hasPrivateKey: true,
    hasPassphrase: true,
    hasSudoPassword: false,
    createdAt: iso(-30 * DAY),
    updatedAt: iso(-HOUR),
    info: {
      osId: 'ubuntu',
      osName: 'Ubuntu',
      osVersion: '24.04',
      prettyName: 'Ubuntu 24.04.1 LTS',
      kernel: '6.8.0-45-generic',
      arch: 'x86_64',
      cpuModel: 'AMD EPYC 7763',
      cpuCores: 4,
      ramTotalMb: 8192,
      diskTotalGb: 80,
      diskFreeGb: 52,
      publicIp: '203.0.113.10',
      sudo: 'root',
      docker: true,
      dockerVersion: '27.1.1',
      ports: [
        { port: 22, protocol: 'tcp', address: '0.0.0.0', process: 'sshd', pid: 812 },
        { port: 80, protocol: 'tcp', address: '0.0.0.0', process: 'nginx', pid: 1204 },
        { port: 443, protocol: 'tcp', address: '0.0.0.0', process: 'nginx', pid: 1204 }
      ],
      collectedAt: iso(-5 * 60_000)
    }
  },
  {
    id: 'vps-2',
    name: 'VPS Beta',
    host: '198.51.100.24',
    port: 22,
    username: 'admin',
    authType: 'password',
    domain: '',
    description: '',
    hostFingerprint: '',
    status: 'offline',
    lastError: 'Connection refused',
    hasPassword: true,
    hasPrivateKey: false,
    hasPassphrase: false,
    hasSudoPassword: true,
    createdAt: iso(-12 * DAY),
    updatedAt: iso(-2 * HOUR),
    info: null
  }
]

// Real backend activities and notifications are stored in French: the renderer must localize them.
const activities = [
  { id: 1, ts: iso(-20 * 60_000), type: 'service', level: 'info', message: 'Démarrage du service Pterodactyl Panel sur « VPS Alpha »', vpsId: 'vps-1', vpsName: 'VPS Alpha' },
  { id: 2, ts: iso(-3 * HOUR), type: 'backup', level: 'success', message: 'Sauvegarde « Before update » créée sur « VPS Alpha »', vpsId: 'vps-1', vpsName: 'VPS Alpha' },
  { id: 3, ts: iso(-DAY), type: 'installation', level: 'warn', message: 'Installation de Vaultwarden interrompue sur « VPS Alpha »', vpsId: 'vps-1', vpsName: 'VPS Alpha' },
  { id: 4, ts: iso(-2 * DAY), type: 'monitoring', level: 'warn', message: 'Certificat proche de l’expiration : Le certificat de panel.example.com expire dans 12 jour(s) (seuil d’alerte : 14 jours).', vpsId: 'vps-1', vpsName: 'VPS Alpha' }
]

const notifications = [
  {
    id: 'notif-1',
    ts: iso(-15 * 60_000),
    kind: 'certificate',
    level: 'warn',
    title: 'Certificat proche de l’expiration',
    message: 'Le certificat de panel.example.com expire dans 12 jour(s) (seuil d’alerte : 14 jours).',
    targetKey: 'certificate:panel.example.com',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    readAt: ''
  }
]

const catalog = [
  {
    id: 'pterodactyl-panel',
    name: 'Pterodactyl Panel',
    category: 'panels',
    description: 'Game server control panel to deploy and manage game servers.',
    compatibility: 'Ubuntu 22.04 / 24.04 · Debian 12',
    prerequisites: ['4 GB RAM minimum', 'Docker and systemd'],
    docsUrl: 'https://pterodactyl.io',
    status: 'available',
    installerId: 'pterodactyl-panel',
    icon: 'gamepad',
    tag: 'Game hosting',
    fields: [
      { key: 'timezone', label: 'Fuseau horaire', type: 'text', required: true, default: 'Europe/Paris', group: 'general' },
      { key: 'domain', label: 'Nom de domaine', type: 'domain', required: true, group: 'domain' },
      { key: 'ssl_email', label: 'E-mail Let’s Encrypt', type: 'email', group: 'domain' }
    ]
  },
  {
    id: 'vaultwarden',
    name: 'Vaultwarden',
    category: 'services',
    description: 'Lightweight Bitwarden-compatible password manager.',
    compatibility: 'Ubuntu 22.04 / 24.04 · Debian 12',
    prerequisites: ['Docker Compose', '1 GB RAM minimum'],
    docsUrl: 'https://github.com/dani-garcia/vaultwarden',
    status: 'available',
    installerId: 'vaultwarden',
    icon: 'shield',
    tag: 'Password manager',
    fields: [{ key: 'domain', label: 'Nom de domaine', type: 'domain', required: true, group: 'domain' }]
  },
  {
    id: 'dockge',
    name: 'Dockge',
    category: 'docker',
    description: 'Gestionnaire de piles Docker Compose avec interface web. Déploiement Docker Compose officiel louislam/dockge:1 (port 5001), piles stockées dans /opt/stacks. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx. Le socket Docker de l’hôte est monté dans le conteneur : le compte administrateur de Dockge dispose de droits équivalents à root sur le VPS.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['256 Mo de RAM libre', '2 Go d’espace disque libre', 'Port 5001 libre (ou port personnalisé)', 'Docker sera installé si absent', 'Le socket Docker est monté dans le conteneur (droits équivalents à root sur le VPS)'],
    docsUrl: 'https://github.com/louislam/dockge',
    status: 'available',
    installerId: 'dockge',
    icon: 'boxes',
    tag: 'Docker',
    fields: []
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    category: 'services',
    description: 'Serveur multimédia open source. Déploiement Docker Compose officiel jellyfin/jellyfin:latest (port 8096) avec configuration, cache et médiathèque persistants dans /opt/jellyfin. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM (1 Go recommandé)', '2 Go d’espace disque libre (davantage pour les médias)', 'Port 8096 libre (ou port personnalisé)', 'Docker sera installé si absent'],
    docsUrl: 'https://jellyfin.org/docs/',
    status: 'available',
    installerId: 'jellyfin',
    icon: 'play',
    tag: 'Média',
    fields: []
  },
  {
    id: 'n8n',
    name: 'n8n',
    category: 'services',
    description: 'Automatisation de workflows et d’intégrations. Déploiement Docker Compose officiel docker.n8n.io/n8nio/n8n:latest (port 5678), données persistantes dans /opt/n8n/n8n_data. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM (1 Go recommandé)', '2 Go d’espace disque libre', 'Port 5678 libre (ou port personnalisé)', 'Docker sera installé si absent'],
    docsUrl: 'https://docs.n8n.io/hosting/installation/docker/',
    status: 'available',
    installerId: 'n8n',
    icon: 'zap',
    tag: 'Automatisation',
    fields: []
  },
  {
    id: 'minecraft-java',
    name: 'Minecraft Java',
    category: 'panels',
    description: 'Minecraft Java Edition server with automatic backups.',
    compatibility: 'Ubuntu 24.04 · Debian 12',
    prerequisites: ['4 GB RAM minimum', 'Java 21'],
    docsUrl: 'https://www.minecraft.net',
    status: 'coming_soon',
    icon: 'box',
    tag: 'Sandbox game',
    fields: []
  }
]

const domains = [
  {
    id: 'dom-1',
    name: 'panel.example.com',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    vpsHost: '203.0.113.10',
    type: 'sub',
    createdAt: iso(-10 * DAY)
  }
]

const backups = [
  {
    id: 'backup-1',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    label: 'Before update',
    remotePath: '/root/nx-backups/before-update-2026-12-24.tar.gz',
    localPath: 'C:\\Users\\Administrator\\AppData\\Roaming\\nx-utilitaire\\backups\\before-update-2026-12-24.tar.gz',
    sizeBytes: 104_857_600,
    sha256: '9f2c4a7d1e6b8c3f5a0d2e4b6c8d1f3a5b7c9d1e3f5a7b9c1d3e5f7a9b1c3d5e',
    includes: ['etc', 'opt', 'databases'],
    status: 'verified',
    note: 'Manual backup before upgrading the panel.',
    createdAt: iso(-3 * HOUR)
  }
]

const schedules = [
  {
    id: 'sched-1',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    label: 'Nightly backup',
    includes: ['etc', 'opt', 'databases'],
    frequency: 'daily',
    timeOfDay: '03:00',
    intervalHours: 24,
    enabled: true,
    nextRunAt: iso(14 * HOUR),
    lastRunAt: iso(-10 * HOUR),
    lastStatus: 'success',
    lastError: '',
    lastBackupId: 'backup-1',
    createdAt: iso(-8 * DAY),
    updatedAt: iso(-10 * HOUR)
  }
]

const installations = [
  {
    id: 'dep-1',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    softwareId: 'pterodactyl-panel',
    softwareName: 'Pterodactyl Panel',
    installerId: 'pterodactyl-panel',
    version: 'v1.11.10',
    status: 'success',
    currentStep: 4,
    totalSteps: 4,
    stepTitle: 'Vérification des services et de l’accès au panel',
    params: {},
    meta: { units: ['pterodactyl.service'], result: { url: 'https://panel.example.com', notes: [] } },
    result: { url: 'https://panel.example.com', username: 'admin', email: 'admin@example.com', version: 'v1.11.10', notes: [] },
    error: '',
    simulation: false,
    createdAt: iso(-2 * DAY),
    startedAt: iso(-2 * DAY + 5000),
    finishedAt: iso(-2 * DAY + 180_000)
  },
  {
    id: 'dep-2',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    softwareId: 'vaultwarden',
    softwareName: 'Vaultwarden',
    installerId: 'vaultwarden',
    version: 'latest',
    status: 'running',
    currentStep: 2,
    totalSteps: 5,
    stepTitle: 'Installation du binaire Wings officiel et du service systemd',
    params: {},
    meta: {},
    result: {},
    error: '',
    simulation: false,
    createdAt: iso(-6 * 60_000),
    startedAt: iso(-5 * 60_000),
    finishedAt: null
  }
]

const deploymentLogs = [
  { id: 1, installationId: 'dep-1', ts: iso(-2 * DAY + 6000), level: 'info', stepId: 'prepare', stepTitle: 'Préparation du serveur', message: 'Checking the Linux distribution…' },
  { id: 2, installationId: 'dep-1', ts: iso(-2 * DAY + 8000), level: 'cmd', stepId: 'packages', stepTitle: 'Installation des paquets', message: 'apt-get install -y docker.io' },
  { id: 3, installationId: 'dep-1', ts: iso(-2 * DAY + 9000), level: 'out', stepId: 'packages', stepTitle: 'Installation des paquets', message: 'Docker installed successfully.' },
  { id: 4, installationId: 'dep-1', ts: iso(-2 * DAY + 120_000), level: 'success', stepId: 'done', stepTitle: 'Installation terminée', message: 'Panel available at https://panel.example.com' }
]

const services = [
  {
    installationId: 'dep-1',
    softwareId: 'pterodactyl-panel',
    softwareName: 'Pterodactyl Panel',
    vpsId: 'vps-1',
    vpsName: 'VPS Alpha',
    version: 'v1.11.10',
    domain: 'panel.example.com',
    adminUrl: 'https://panel.example.com',
    status: 'running',
    detail: 'systemd: active',
    installedAt: iso(-2 * DAY),
    type: 'systemd',
    uninstallable: true,
    updatable: true,
    updateKind: 'version',
    updatedAt: iso(-2 * DAY + 180_000),
    installedVersion: 'v1.11.10',
    latestVersion: 'v1.11.11',
    updateAvailable: true
  },
  {
    installationId: 'dep-0',
    softwareId: 'vaultwarden',
    softwareName: 'Vaultwarden',
    vpsId: 'vps-2',
    vpsName: 'VPS Beta',
    version: '1.32.0',
    domain: '',
    adminUrl: '',
    status: 'stopped',
    detail: 'systemd: inactive',
    installedAt: iso(-20 * DAY),
    type: 'systemd',
    uninstallable: true,
    updatable: false,
    updateKind: 'none'
  }
]

const monitoringStatus = {
  enabled: true,
  intervalMinutes: 5,
  certExpiryDays: 14,
  running: false,
  lastRunAt: iso(-4 * 60_000),
  nextRunAt: iso(3 * 60_000),
  targets: [
    {
      key: 'service:dep-1',
      kind: 'service',
      name: 'Pterodactyl Panel',
      vpsId: 'vps-1',
      vpsName: 'VPS Alpha',
      status: 'ok',
      code: 'service_up',
      level: '',
      message: 'Le service Pterodactyl Panel est actif sur « VPS Alpha ».',
      detail: 'systemd: active',
      since: iso(-2 * DAY),
      updatedAt: iso(-4 * 60_000)
    },
    {
      key: 'site:panel.example.com',
      kind: 'site',
      name: 'panel.example.com',
      vpsId: 'vps-1',
      vpsName: 'VPS Alpha',
      status: 'ok',
      code: 'http_200',
      level: '',
      message: 'Le site panel.example.com est disponible (HTTP 200).',
      detail: 'HTTP 200',
      since: iso(-2 * DAY),
      updatedAt: iso(-4 * 60_000)
    },
    {
      key: 'certificate:panel.example.com',
      kind: 'certificate',
      name: 'panel.example.com',
      vpsId: 'vps-1',
      vpsName: 'VPS Alpha',
      status: 'alert',
      code: 'cert_expiring',
      level: 'warn',
      message: 'Le certificat de panel.example.com expire dans 12 jour(s) (seuil d’alerte : 14 jours).',
      detail: 'Expire le 05 Jan 2027',
      daysLeft: 12,
      since: iso(-15 * 60_000),
      updatedAt: iso(-4 * 60_000)
    },
    {
      key: 'backup:sched-1',
      kind: 'backup',
      name: 'Nightly backup',
      vpsId: 'vps-1',
      vpsName: 'VPS Alpha',
      status: 'ok',
      code: 'backup_ok',
      level: '',
      message: 'La dernière sauvegarde planifiée « Nightly backup » a réussi sur « VPS Alpha ».',
      detail: `Dernière exécution : ${iso(-10 * HOUR)}`,
      since: iso(-8 * DAY),
      updatedAt: iso(-4 * 60_000)
    }
  ],
  notifications,
  unreadCount: 1
}

const ok = (value = null) => Promise.resolve(value)
const eventListeners = new Set()
let appUpdateStatus = {
  state: 'downloaded',
  mode: 'installed',
  currentVersion: '1.2.0',
  latestVersion: '1.3.0',
  percent: 100,
  transferred: 104857600,
  total: 104857600,
  bytesPerSecond: 0,
  error: '',
  lastCheckedAt: iso(-4 * 60_000),
  autoCheck: true,
  canCheck: true,
  canInstall: true,
  installOnQuit: true
}

const api = {
  app: {
    getInfo: () =>
      ok({
        name: 'NX-UTILITAIRE',
        publisher: 'NX',
        slogan: 'All your VPS deployments, one tool.',
        version: '1.2.0',
        electron: '36.9.5',
        chrome: '136.0.0.0',
        node: '22.14.0',
        platform: 'win32',
        arch: 'x64',
        dataDir: 'C:\\Users\\Administrator\\AppData\\Roaming\\nx-utilitaire',
        encryptionAvailable: true
      }),
    overview: () =>
      ok({
        vps,
        activities,
        failedInstallations: 0,
        runningInstallations: 1,
        offlineInstallations: 0,
        notifications,
        unreadNotifications: 1
      })
  },
  updates: {
    status: () => ok({ ...appUpdateStatus }),
    check: () => ok({ ...appUpdateStatus }),
    install: () => ok(),
    openReleasePage: () => ok()
  },
  settings: {
    get: () => ok({ ...settings }),
    update: (patch) => {
      settings = { ...settings, ...patch }
      if (settings.language !== 'fr' && settings.language !== 'en') settings.language = 'fr'
      if (settings.theme !== 'dark' && settings.theme !== 'light') settings.theme = 'dark'
      return ok({ ...settings })
    },
    pickDirectory: () => ok(null),
    openDirectory: () => ok('')
  },
  vps: {
    list: () => ok(vps),
    create: (input) => ok({ ...vps[0], id: 'vps-new', name: input.name, host: input.host, status: 'unknown' }),
    update: (id, input) => ok({ ...(vps.find((v) => v.id === id) || vps[0]), ...input }),
    remove: () => ok(),
    test: () => ok({ ok: true, message: 'Connection successful.' }),
    refresh: (id) => ok(vps.find((v) => v.id === id) || vps[0]),
    disconnect: (id) => ok({ ...(vps.find((v) => v.id === id) || vps[0]), status: 'offline', lastError: '' }),
    connect: (id) => ok({ ...(vps.find((v) => v.id === id) || vps[0]), status: 'online', lastError: '' }),
    resetHostKey: (id) => ok({ ...(vps.find((v) => v.id === id) || vps[0]), hostFingerprint: '' })
  },
  catalog: {
    list: () => ok(catalog),
    versions: () =>
      ok([
        { value: 'v1.11.10', label: 'v1.11.10', detail: 'Latest stable release' },
        { value: 'v1.11.9', label: 'v1.11.9', detail: 'Previous stable release' }
      ]),
    preflight: () =>
      ok({
        ok: true,
        checks: [
          { label: 'Linux distribution', status: 'ok', detail: 'Ubuntu 24.04' },
          { label: 'Architecture', status: 'ok', detail: 'x86_64' },
          { label: 'Memory', status: 'ok', detail: '8 GB' }
        ]
      })
  },
  deployments: {
    start: () => ok([installations[1]]),
    list: () => ok(installations),
    get: (id) =>
      ok({
        installation: installations.find((d) => d.id === id) || installations[0],
        logs: deploymentLogs.filter((l) => l.installationId === id).length ? deploymentLogs : deploymentLogs.map((l) => ({ ...l, installationId: id }))
      }),
    cancel: () => ok(),
    resume: () => ok(),
    saveLogs: () => ok(null),
    remove: () => ok()
  },
  dashboard: {
    get: () =>
      ok({
        stats: {
          totalVps: 2,
          onlineVps: 1,
          offlineVps: 1,
          panelsInstalled: 1,
          servicesInstalled: 2,
          runningInstallations: 1,
          failedInstallations: 0,
          cpuPercent: 34,
          ramPercent: 48,
          diskPercent: 35,
          ramUsedGb: 3.8,
          ramTotalGb: 8,
          diskUsedGb: 28,
          diskTotalGb: 80,
          metricsVpsCount: 1
        },
        vps,
        activities,
        metrics: [
          { vpsId: 'vps-1', ts: now - 60_000, online: true, cpuPercent: 28, ramPercent: 44, ramUsedMb: 3604, ramTotalMb: 8192, diskPercent: 34, diskUsedGb: 27.2, diskTotalGb: 80, uptimeSec: 345_600, load1: 0.38 },
          { vpsId: 'vps-1', ts: now, online: true, cpuPercent: 34, ramPercent: 48, ramUsedMb: 3932, ramTotalMb: 8192, diskPercent: 35, diskUsedGb: 28, diskTotalGb: 80, uptimeSec: 345_660, load1: 0.42 }
        ],
        installedBySoftware: [
          { softwareId: 'pterodactyl-panel', name: 'Pterodactyl Panel', count: 1 },
          { softwareId: 'vaultwarden', name: 'Vaultwarden', count: 1 }
        ]
      }),
    metrics: () =>
      ok([
        { vpsId: 'vps-1', ts: now, online: true, cpuPercent: 34, ramPercent: 48, ramUsedMb: 3932, ramTotalMb: 8192, diskPercent: 35, diskUsedGb: 28, diskTotalGb: 80, uptimeSec: 345_660, load1: 0.42 }
      ])
  },
  domains: {
    list: () => ok(domains),
    create: (input) => ok({ ...domains[0], id: 'dom-new', ...input }),
    remove: () => ok(),
    checkDns: () => ok({ name: 'panel.example.com', expectedIp: '203.0.113.10', resolvedIps: ['203.0.113.10'], cname: [], ok: true, message: 'The domain points to the expected VPS.' }),
    checkPorts: () => ok([{ port: 80, open: true, message: 'Open' }, { port: 443, open: true, message: 'Open' }]),
    checkCert: () => ok({ name: 'panel.example.com', reachable: true, valid: true, issuer: "Let's Encrypt", subject: 'panel.example.com', validFrom: iso(-80 * DAY), validTo: iso(12 * DAY), daysLeft: 12, message: 'Certificate valid for 12 more day(s).' }),
    configureProxy: () => ok({ domainId: 'dom-1', domain: 'panel.example.com', upstreamPort: 8080, ssl: true, configFile: '/etc/nginx/conf.d/panel.conf', url: 'https://panel.example.com', message: 'Proxy configured.' }),
    renewCert: () => ok({ domainId: 'dom-1', domain: 'panel.example.com', expiresAt: iso(90 * DAY), message: 'Certificate renewed.' })
  },
  cloudflare: {
    status: () => ok({ configured: false, verified: false, verifiedAt: '', message: 'No Cloudflare API token saved.' }),
    saveToken: () => ok({ configured: true, verified: true, verifiedAt: iso(), message: 'Cloudflare token saved.' }),
    removeToken: () => ok({ configured: false, verified: false, verifiedAt: '', message: 'Cloudflare token removed.' }),
    applyDns: () => ok({ domainId: 'dom-1', domain: 'panel.example.com', zoneName: 'example.com', action: 'created', content: '203.0.113.10', message: 'DNS record created.' })
  },
  pterodactyl: {
    createNode: () =>
      ok({
        panelUrl: 'https://panel.example.com',
        nodeId: 1,
        uuid: 'demo-uuid',
        tokenId: 'demo-token-id',
        token: 'demo-token',
        fqdn: 'node.example.com',
        scheme: 'http',
        daemonListen: 8080,
        daemonSftp: 2022,
        remote: '203.0.113.10',
        location: { id: 1, short: 'default', long: 'Default', created: true },
        allocations: [{ id: 1, ip: '203.0.113.10', port: 25565, alias: '', assigned: false }],
        configYaml: 'debug: false\nuuid: demo-uuid\ntoken_id: demo-token-id\n',
        warnings: []
      })
  },
  backups: {
    list: () => ok(backups),
    create: () => ok(backups[0]),
    download: () => ok(backups[0]),
    verify: () => ok(backups[0]),
    remove: () => ok(),
    schedules: () => ok(schedules),
    saveSchedule: (input) => {
      const saved = { ...schedules[0], ...input, id: input.id || 'sched-new', updatedAt: iso(), nextRunAt: iso(12 * HOUR) }
      if (!schedules.some((s) => s.id === saved.id)) schedules.push(saved)
      return ok(saved)
    },
    removeSchedule: () => ok(),
    runScheduleNow: (id) => ok({ ...(schedules.find((s) => s.id === id) || schedules[0]), lastRunAt: iso(), lastStatus: 'success' })
  },
  services: {
    list: () => ok(services),
    status: (id) => ok(services.find((s) => s.installationId === id) || services[0]),
    action: (id) => ok(services.find((s) => s.installationId === id) || services[0]),
    logs: () => ok('● pterodactyl.service - Pterodactyl Panel\n   Active: active (running)\n   Listening on 0.0.0.0:80'),
    uninstall: () => ok(),
    update: (id) => ok(services.find((s) => s.installationId === id) || services[0]),
    checkUpdates: () => ok(services)
  },
  monitoring: {
    status: () => ok(monitoringStatus),
    runNow: () => ok(monitoringStatus),
    markRead: () => {
      monitoringStatus.notifications = monitoringStatus.notifications.map((n) => ({ ...n, readAt: iso() }))
      monitoringStatus.unreadCount = 0
      return ok(monitoringStatus)
    }
  },
  events: {
    on: (callback) => {
      eventListeners.add(callback)
      return () => eventListeners.delete(callback)
    }
  }
}

contextBridge.exposeInMainWorld('nx', api)
// Test-only helper used by the visual test to exercise every update status.
contextBridge.exposeInMainWorld('__nxVisual', {
  setUpdateStatus: (patch) => {
    appUpdateStatus = { ...appUpdateStatus, ...patch }
    for (const callback of eventListeners) callback({ type: 'app-update', update: { ...appUpdateStatus } })
  }
})
