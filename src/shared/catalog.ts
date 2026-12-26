import type { Software } from './types'

// Single source of truth for the catalog. A software is "available" only when a real
// installer module exists for it and is registered in the main process.
export const CATALOG: Software[] = [
  // ---------- A. GAME SERVER PANELS ----------
  {
    id: 'pterodactyl',
    name: 'Pterodactyl Panel',
    category: 'panels',
    description:
      'Panel de gestion de serveurs de jeux open source. Installe PHP 8.3, MariaDB, Redis, Nginx, les files d’attente et le cron. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS Let’s Encrypt.',
    compatibility: 'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 à 13 (12+ pour Pterodactyl 2.x) et dérivés compatibles — x86_64 ou arm64',
    prerequisites: ['2 Go de RAM minimum (4 Go recommandés)', '8 Go d’espace disque libre', 'Adresse IP du VPS ou domaine pointé vers le VPS', 'Port 80 libre (et 443 avec HTTPS)'],
    docsUrl: 'https://pterodactyl.io/',
    status: 'available',
    installerId: 'pterodactyl',
    icon: 'gamepad',
    tag: 'Panel'
  },
  {
    id: 'wings',
    name: 'Pterodactyl Wings',
    category: 'panels',
    description:
      'Démon de nœud Pterodactyl. Installe Docker, Wings, le service systemd et configure le nœud avec une clé Application API du panel.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['Panel Pterodactyl fonctionnel', 'Nœud créé dans le panel (ID et clé Application API)', 'Docker sera installé si absent'],
    docsUrl: 'https://pterodactyl.io/',
    status: 'available',
    installerId: 'wings',
    icon: 'gamepad',
    tag: 'Panel'
  },
  {
    id: 'featherpanel',
    name: 'FeatherPanel',
    category: 'panels',
    description:
      'Panel de serveurs de jeux open source (AGPL-3.0). Déploie le fichier Docker Compose officiel (MariaDB, Redis, backend, frontend, worker asynchrone). Accès au choix par adresse IP du VPS ou par sous-domaine : Nginx (modèle officiel) et HTTPS Let’s Encrypt.',
    compatibility: 'Ubuntu 22.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Docker (installé si absent)', 'Environ 5 minutes pour le premier démarrage', 'Port 4831 libre (ou port choisi)', 'Adresse IP du VPS ou domaine pointé vers le VPS pour HTTPS'],
    docsUrl: 'https://featherpanel.com/docs/',
    status: 'available',
    installerId: 'featherpanel',
    icon: 'feather',
    tag: 'Panel'
  },

  // ---------- B. DATABASES ----------
  {
    id: 'mariadb',
    name: 'MariaDB',
    category: 'databases',
    description: 'Serveur de bases de données relationnelles. Installe MariaDB depuis les dépôts officiels de la distribution et crée une base et un utilisateur si demandé.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora',
    prerequisites: ['1 Go de RAM recommandé', '2 Go d’espace disque libre'],
    docsUrl: 'https://mariadb.org/documentation/',
    status: 'available',
    installerId: 'mariadb',
    icon: 'database',
    tag: 'Base de données'
  },
  {
    id: 'mysql',
    name: 'MySQL',
    category: 'databases',
    description: 'Serveur MySQL 8.x. Installe le paquet mysql-server des dépôts officiels Ubuntu ou, sur Debian, le dépôt officiel Oracle MySQL (8.4 LTS), puis crée une base et un utilisateur si demandé.',
    compatibility: 'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 / 12 / 13 et dérivés compatibles — x86_64 ou arm64',
    prerequisites: ['1 Go de RAM recommandé', '2 Go d’espace disque libre', 'Port 3306 libre'],
    docsUrl: 'https://dev.mysql.com/doc/',
    status: 'available',
    installerId: 'mysql',
    icon: 'database',
    tag: 'Base de données'
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    category: 'databases',
    description: 'Base de données relationnelle avancée. Installe PostgreSQL depuis les dépôts de la distribution, crée un rôle et une base, avec écoute locale par défaut ou distante (scram-sha-256, port personnalisable).',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM (1 Go recommandé)', '2 Go d’espace disque libre', 'Port 5432 libre (ou port personnalisé)'],
    docsUrl: 'https://www.postgresql.org/docs/',
    status: 'available',
    installerId: 'postgresql',
    icon: 'database',
    tag: 'Base de données'
  },
  {
    id: 'redis',
    name: 'Redis',
    category: 'databases',
    description: 'Stockage clé-valeur en mémoire. Installe Redis, active le service et permet de définir un mot de passe.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora',
    prerequisites: ['256 Mo de RAM libres'],
    docsUrl: 'https://redis.io/docs/latest/',
    status: 'available',
    installerId: 'redis',
    icon: 'zap',
    tag: 'Cache'
  },
  {
    id: 'phpmyadmin',
    name: 'phpMyAdmin',
    category: 'databases',
    description:       'Interface web de gestion MySQL/MariaDB derrière Nginx, protégée par authentification HTTP et restriction IP facultative. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS.',
    compatibility: 'Ubuntu 22.04+, Debian 12+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Adresse IP du VPS ou domaine pointé vers le VPS', 'Serveur MariaDB/MySQL local ou distant', 'Port 80 libre (et 443 avec HTTPS)'],
    docsUrl: 'https://www.phpmyadmin.net/docs/',
    status: 'available',
    installerId: 'phpmyadmin',
    icon: 'table',
    tag: 'Outil web'
  },
  {
    id: 'adminer',
    name: 'Adminer',
    category: 'databases',
    description:       'Gestionnaire de bases de données léger en un seul fichier PHP (MySQL/MariaDB, PostgreSQL, SQLite). Déployé derrière Nginx et PHP-FPM avec authentification HTTP. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS Let’s Encrypt facultatif.',
    compatibility: 'Ubuntu 22.04+, Debian 12+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Nginx et PHP-FPM (installés si absents)', 'Port libre (80 par défaut, ou port personnalisé en mode IP)', 'Adresse IP du VPS ou domaine pointé vers le VPS pour HTTPS'],
    docsUrl: 'https://www.adminer.org/',
    status: 'available',
    installerId: 'adminer',
    icon: 'table',
    tag: 'Outil web'
  },

  // ---------- C. WEB SERVERS & PROXY ----------
  {
    id: 'nginx',
    name: 'Nginx',
    category: 'web',
    description: 'Serveur web et reverse proxy. Installe Nginx depuis les dépôts officiels et active le service.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora',
    prerequisites: ['Ports 80 et 443 libres'],
    docsUrl: 'https://nginx.org/en/docs/',
    status: 'available',
    installerId: 'nginx',
    icon: 'globe',
    tag: 'Web'
  },
  {
    id: 'nginx-proxy-manager',
    name: 'Nginx Proxy Manager',
    category: 'web',
    description: 'Reverse proxy avec interface web et certificats Let’s Encrypt. Déploiement Docker Compose officiel avec volumes persistants.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['1 Go de RAM libre', 'Ports 80, 443 et 81 libres (ou ports personnalisés)', 'E-mail et mot de passe du compte administrateur', 'Docker sera installé si absent'],
    docsUrl: 'https://nginxproxymanager.com/guide/',
    status: 'available',
    installerId: 'nginx-proxy-manager',
    icon: 'route',
    tag: 'Proxy'
  },
  {
    id: 'traefik',
    name: 'Traefik',
    category: 'web',
    description: 'Proxy inverse et équilibreur de charge. Déploiement Docker Compose officiel (Traefik v3.8) : provider Docker, ports 80/443, tableau de bord et API protégés par HTTP Basic.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['256 Mo de RAM libre', 'Ports 80, 443 et 8080 libres (ou ports personnalisés)', 'Docker sera installé si absent'],
    docsUrl: 'https://doc.traefik.io/traefik/',
    status: 'available',
    installerId: 'traefik',
    icon: 'route',
    tag: 'Proxy'
  },
  {
    id: 'caddy',
    name: 'Caddy',
    category: 'web',
    description:       'Serveur web avec HTTPS automatique. Installe Caddy depuis le dépôt APT officiel : site statique ou proxy inverse. Accès au choix par adresse IP du VPS (HTTP sur le port choisi) ou par sous-domaine (certificat Let’s Encrypt automatique).',
    compatibility: 'Ubuntu 20.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Dépôt APT officiel Caddy (Cloudsmith)', 'Mode adresse IP : port HTTP libre ; mode sous-domaine : ports 80 et 443 libres', 'Domaine pointé vers le VPS pour le mode sous-domaine'],
    docsUrl: 'https://caddyserver.com/docs/',
    status: 'available',
    installerId: 'caddy',
    icon: 'globe',
    tag: 'Web'
  },
  {
    id: 'apache',
    name: 'Apache',
    category: 'web',
    description: 'Serveur HTTP Apache 2.4. Installe le paquet apache2 des dépôts officiels Ubuntu / Debian et active le service, sur le port 80 ou un port personnalisé.',
    compatibility: 'Ubuntu 20.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Port 80 libre (ou port personnalisé)', '2 Go de RAM recommandé'],
    docsUrl: 'https://httpd.apache.org/docs/',
    status: 'available',
    installerId: 'apache',
    icon: 'globe',
    tag: 'Web'
  },

  // ---------- D. DOCKER & CONTAINERS ----------
  {
    id: 'docker',
    name: 'Docker Engine',
    category: 'docker',
    description: 'Moteur de conteneurs Docker avec le plugin Docker Compose, depuis le dépôt officiel download.docker.com.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['1 Go de RAM libre', '2 Go d’espace disque libre', 'Système avec systemd'],
    docsUrl: 'https://docs.docker.com/engine/install/',
    status: 'available',
    installerId: 'docker',
    icon: 'container',
    tag: 'Conteneurs'
  },
  {
    id: 'docker-compose',
    name: 'Docker Compose',
    category: 'docker',
    description: 'Plugin Docker Compose v2. Installe Docker Engine si nécessaire, puis vérifie la disponibilité de « docker compose ».',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['Docker sera installé si absent'],
    docsUrl: 'https://docs.docker.com/compose/',
    status: 'available',
    installerId: 'docker-compose',
    icon: 'layers',
    tag: 'Conteneurs'
  },
  {
    id: 'portainer',
    name: 'Portainer CE',
    category: 'docker',
    description:       'Interface web de gestion Docker. Déploiement Docker Compose officiel sur le port 9443 (HTTPS). Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['1 Go de RAM libre', 'Port 9443 libre (ou accès par sous-domaine)', 'Docker sera installé si absent'],
    docsUrl: 'https://docs.portainer.io/',
    status: 'available',
    installerId: 'portainer',
    icon: 'box',
    tag: 'Docker'
  },
  {
    id: 'watchtower',
    name: 'Watchtower',
    category: 'docker',
    description: 'Mises à jour automatiques des conteneurs Docker. Déploiement Docker Compose avec l’image du fork maintenu nickfedor/watchtower : mode opt-in par étiquette, nettoyage des anciennes images et planification cron.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['Docker (installé si absent)', '256 Mo de RAM libre', 'Étiquette com.centurylinklabs.watchtower.enable=true sur les conteneurs à mettre à jour'],
    docsUrl: 'https://watchtower.nickfedor.com/',
    status: 'available',
    installerId: 'watchtower',
    icon: 'refresh',
    tag: 'Docker'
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
    tag: 'Docker'
  },

  // ---------- E. MONITORING ----------
  {
    id: 'uptime-kuma',
    name: 'Uptime Kuma',
    category: 'monitoring',
    description:       'Surveillance de disponibilité avec interface web. Déploiement Docker Compose officiel sur le port 3001. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM libre', 'Port 3001 libre (ou accès par sous-domaine)', 'Docker sera installé si absent'],
    docsUrl: 'https://github.com/louislam/uptime-kuma/wiki',
    status: 'available',
    installerId: 'uptime-kuma',
    icon: 'activity',
    tag: 'Supervision'
  },
  {
    id: 'grafana',
    name: 'Grafana',
    category: 'monitoring',
    description:       'Tableaux de bord et visualisation de métriques. Déploiement Docker Compose officiel avec compte administrateur initial. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM libre', 'Port 3000 libre (ou accès par sous-domaine)', 'Docker sera installé si absent'],
    docsUrl: 'https://grafana.com/docs/grafana/latest/',
    status: 'available',
    installerId: 'grafana',
    icon: 'bar-chart',
    tag: 'Supervision'
  },
  {
    id: 'prometheus',
    name: 'Prometheus',
    category: 'monitoring',
    description:       'Collecte et stockage de métriques. Déploiement Docker Compose officiel sur le port 9090 avec configuration de base. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM libre', 'Port 9090 libre (ou accès par sous-domaine)', 'Docker sera installé si absent'],
    docsUrl: 'https://prometheus.io/docs/',
    status: 'available',
    installerId: 'prometheus',
    icon: 'flame',
    tag: 'Supervision'
  },
  {
    id: 'netdata',
    name: 'Netdata',
    category: 'monitoring',
    description:       'Supervision temps réel du serveur. Déploiement Docker Compose officiel netdata/netdata:stable (réseau hôte, métriques système et conteneurs, port 19999). Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM libre', 'Port 19999 libre (ou port personnalisé)', 'Docker sera installé si absent'],
    docsUrl: 'https://learn.netdata.cloud/docs/netdata-agent/installation/docker',
    status: 'available',
    installerId: 'netdata',
    icon: 'gauge',
    tag: 'Supervision'
  },
  {
    id: 'beszel',
    name: 'Beszel',
    category: 'monitoring',
    description:       'Supervision légère de serveurs. Déploiement Docker Compose officiel du hub henrygd/beszel (port 8090) ; ajoutez ensuite les systèmes et agents depuis l’interface. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['256 Mo de RAM libre', 'Port 8090 libre (ou port personnalisé)', 'Docker sera installé si absent'],
    docsUrl: 'https://www.beszel.dev/guide',
    status: 'available',
    installerId: 'beszel',
    icon: 'gauge',
    tag: 'Supervision'
  },

  // ---------- F. OTHER SERVICES ----------
  {
    id: 'nextcloud',
    name: 'Nextcloud',
    category: 'services',
    description:       'Plateforme de stockage et de collaboration. Pile Docker Compose officielle : nextcloud:apache, mariadb:lts, redis:alpine et conteneur cron, compte administrateur créé au premier démarrage. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['1 Go de RAM minimum (2 Go recommandés)', '4 Go d’espace disque libre', 'Port 8080 libre (ou port personnalisé)', 'Docker sera installé si absent'],
    docsUrl: 'https://docs.nextcloud.com/server/latest/admin_manual/',
    status: 'available',
    installerId: 'nextcloud',
    icon: 'cloud',
    tag: 'Service'
  },
  {
    id: 'vaultwarden',
    name: 'Vaultwarden',
    category: 'services',
    description: 'Gestionnaire de mots de passe compatible Bitwarden. Déploiement Docker Compose officiel (vaultwarden/server), avec accès par sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif) ou écoute locale 127.0.0.1 pour un reverse proxy HTTPS externe.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['256 Mo de RAM libre', 'Port local 8000 libre (ou port personnalisé)', 'Pour l’accès par sous-domaine : domaine pointé vers le VPS et ports 80/443 libres', 'Docker sera installé si absent'],
    docsUrl: 'https://github.com/dani-garcia/vaultwarden/wiki',
    status: 'available',
    installerId: 'vaultwarden',
    icon: 'shield',
    tag: 'Service'
  },
  {
    id: 'wireguard',
    name: 'WireGuard',
    category: 'services',
    description: 'Réseau privé virtuel WireGuard. Installe wireguard-tools, génère les clés du serveur, configure l’interface wg0 (wg-quick) et le routage NAT avec la clé publique de votre client.',
    compatibility: 'Ubuntu 20.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64',
    prerequisites: ['Module noyau WireGuard (intégré aux noyaux récents)', 'Port UDP 51820 libre (ou port personnalisé)', 'Clé publique du client (wg genkey | wg pubkey)'],
    docsUrl: 'https://www.wireguard.com/quickstart/',
    status: 'available',
    installerId: 'wireguard',
    icon: 'shield',
    tag: 'Réseau'
  },
  {
    id: 'cloudflare-tunnel',
    name: 'Cloudflare Tunnel',
    category: 'services',
    description: 'Exposition sécurisée de services via Cloudflare, sans port entrant. Déploiement Docker Compose officiel cloudflare/cloudflared avec votre jeton de tunnel (réseau hôte, connexion sortante).',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['Compte Cloudflare et tunnel créé (jeton de tunnel)', '256 Mo de RAM libre', 'Docker sera installé si absent'],
    docsUrl: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/',
    status: 'available',
    installerId: 'cloudflare-tunnel',
    icon: 'cloud',
    tag: 'Réseau'
  },
  {
    id: 'silo',
    name: 'Silo (stockage S3)',
    category: 'services',
    description:       'Stockage objet compatible S3. Déploie Silo (docker.io/pgsty/silo), fork communautaire maintenu de MinIO avec API S3, console web et variables MINIO_* — le MinIO Community d’origine n’est plus distribué (images retirées, dépôt archivé). Console accessible au choix par adresse IP ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM libre', '2 Go d’espace disque libre', 'Ports 9000 (API S3) et 9001 (console) libres', 'Docker sera installé si absent'],
    docsUrl: 'https://silo.pgsty.com/',
    status: 'available',
    installerId: 'silo',
    icon: 'hard-drive',
    tag: 'Stockage'
  },
  {
    id: 'gitea',
    name: 'Gitea',
    category: 'services',
    description:       'Forge Git légère. Déploiement Docker Compose officiel (docker.gitea.com/gitea:latest) : base SQLite, ports web 3000 et SSH Git 2222. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['512 Mo de RAM (1 Go recommandé)', '2 Go d’espace disque libre', 'Ports 3000 et 2222 libres (ou ports personnalisés)', 'Docker sera installé si absent'],
    docsUrl: 'https://docs.gitea.com/',
    status: 'available',
    installerId: 'gitea',
    icon: 'git-branch',
    tag: 'Développement'
  },
  {
    id: 'gitlab',
    name: 'GitLab',
    category: 'services',
    description:       'Forge DevOps complète (GitLab Community Edition). Déploiement Docker Compose officiel gitlab/gitlab-ce:latest avec compte root initial, ports HTTP 8929 et SSH Git 2424. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.',
    compatibility: 'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64',
    prerequisites: ['4 Go de RAM minimum (8 Go recommandés)', '10 Go d’espace disque libre', 'Ports 8929 et 2424 libres (ou ports personnalisés)', 'Docker sera installé si absent'],
    docsUrl: 'https://docs.gitlab.com/install/docker/installation/',
    status: 'available',
    installerId: 'gitlab',
    icon: 'git-branch',
    tag: 'Développement'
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
    tag: 'Média'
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
    tag: 'Automatisation'
  }
]

export const SOFTWARE_BY_ID: Record<string, Software> = Object.fromEntries(CATALOG.map((s) => [s.id, s]))

export const PANEL_IDS = ['pterodactyl', 'wings', 'featherpanel']
