// Translations for software catalog data (descriptions, compatibility, prerequisites, tags)
// and installer parameter fields (labels, help texts, placeholders, options).
const fieldLabels: Record<string, string> = {
  // Shared access fields
  'Sous-domaine ou domaine': 'Subdomain or domain',
  'Activer HTTPS (Let’s Encrypt)': 'Enable HTTPS (Let’s Encrypt)',
  'E-mail Let’s Encrypt': 'Let’s Encrypt email',

  // Adminer
  'Port HTTP d’Adminer (mode adresse IP)': 'Adminer HTTP port (IP address mode)',
  'Utilisateur de l’authentification HTTP': 'HTTP authentication user',
  'Mot de passe de l’authentification HTTP': 'HTTP authentication password',

  // Apache / Caddy / Nginx Proxy Manager / Traefik / Portainer / Prometheus / Netdata / Grafana
  'Port HTTP d’Apache': 'Apache HTTP port',
  'Port web du hub Beszel': 'Beszel hub web port',
  'Type de site': 'Site type',
  'Cible du proxy inverse (hôte:port)': 'Reverse proxy target (host:port)',
  'Port HTTP (mode adresse IP)': 'HTTP port (IP address mode)',
  'Jeton du tunnel Cloudflare (Tunnel token)': 'Cloudflare tunnel token',
  'Port publié du panneau': 'Published panel port',
  'Mot de passe MariaDB (utilisateur « featherpanel »)': 'MariaDB password (user “featherpanel”)',
  'Mot de passe Redis': 'Redis password',
  'Port web de Gitea': 'Gitea web port',
  'Port SSH pour Git': 'SSH port for Git',
  'Port HTTP de GitLab': 'GitLab HTTP port',
  'Mot de passe initial du compte root': 'Initial root account password',
  'Port web de Grafana': 'Grafana web port',
  'Utilisateur administrateur': 'Administrator user',
  'Mot de passe administrateur': 'Administrator password',
  'Nom de la base à créer': 'Database name to create',
  'Utilisateur SQL à créer': 'SQL user to create',
  'Mot de passe de l’utilisateur SQL': 'SQL user password',
  'Port web de Netdata': 'Netdata web port',
  'Port web de Nextcloud': 'Nextcloud web port',
  'Utilisateur administrateur Nextcloud': 'Nextcloud administrator user',
  'Mot de passe administrateur Nextcloud': 'Nextcloud administrator password',
  'Mot de passe de la base MariaDB': 'MariaDB database password',
  'Port HTTP public': 'Public HTTP port',
  'Port HTTPS public': 'Public HTTPS port',
  'Port de l’interface d’administration': 'Administration interface port',
  'E-mail administrateur': 'Administrator email',
  'Répertoire des données persistantes': 'Persistent data directory',
  'Serveur de base de données': 'Database server',
  'Adresse du serveur SQL externe': 'External SQL server address',
  'Port SQL': 'SQL port',
  'Restriction IP (facultatif)': 'IP restriction (optional)',
  'Port HTTPS de Portainer': 'Portainer HTTPS port',
  'Port PostgreSQL': 'PostgreSQL port',
  'Autoriser les connexions distantes': 'Allow remote connections',
  'Port web de Prometheus': 'Prometheus web port',
  'E-mail de l’administrateur': 'Administrator email',
  'Nom d’utilisateur administrateur': 'Administrator username',
  'Prénom administrateur': 'Administrator first name',
  'Nom administrateur': 'Administrator last name',
  'Mot de passe de l’utilisateur MariaDB « pterodactyl »': 'MariaDB user password “pterodactyl”',
  'Mot de passe Redis (facultatif)': 'Redis password (optional)',
  'Port de l’API S3': 'S3 API port',
  'Port de la console web': 'Web console port',
  'Compte administrateur (racine S3)': 'Administrator account (S3 root)',
  'Mot de passe administrateur (racine S3)': 'Administrator password (S3 root)',
  'Port du tableau de bord et de l’API': 'Dashboard and API port',
  'Utilisateur du tableau de bord': 'Dashboard user',
  'Mot de passe du tableau de bord': 'Dashboard password',
  'Port web d’Uptime Kuma': 'Uptime Kuma web port',
  'Port web de Dockge': 'Dockge web port',
  'Port web de Jellyfin': 'Jellyfin web port',
  'Port web de n8n': 'n8n web port',
  'Port local de Vaultwarden': 'Vaultwarden local port',
  'URL publique HTTPS (reverse proxy externe, facultatif)': 'Public HTTPS URL (external reverse proxy, optional)',
  'Autoriser les inscriptions': 'Allow signups',
  'Planification des vérifications': 'Check schedule',
  'Adresse du Panel Pterodactyl': 'Pterodactyl Panel address',
  'ID du nœud': 'Node ID',
  'Clé Application API pour Wings': 'Application API key for Wings',
  'Réseau Docker supplémentaire (facultatif)': 'Additional Docker network (optional)',
  'Port UDP d’écoute': 'Listening UDP port',
  'Adresse du tunnel côté serveur (CIDR)': 'Server-side tunnel address (CIDR)',
  'Clé publique du client': 'Client public key',
  'Adresse(s) autorisée(s) pour le client (CIDR)': 'Allowed address(es) for the client (CIDR)',
  'Interface réseau de sortie (facultatif)': 'Outbound network interface (optional)',
  'Routage NAT (IP forwarding + masquerade)': 'NAT routing (IP forwarding + masquerade)'
}

const catalogData: Record<string, string> = {
  // ---------- Catalog: names ----------
  'Silo (stockage S3)': 'Silo (S3 storage)',

  // ---------- Catalog: tags ----------
  Panel: 'Panel',
  'Base de données': 'Database',
  Cache: 'Cache',
  'Outil web': 'Web tool',
  Web: 'Web',
  Proxy: 'Proxy',
  Conteneurs: 'Containers',
  Docker: 'Docker',
  Supervision: 'Monitoring',
  Service: 'Service',
  'Réseau': 'Network',
  Stockage: 'Storage',
  'Développement': 'Development',

  // ---------- Catalog: compatibility ----------
  'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 à 13 (12+ pour Pterodactyl 2.x) et dérivés compatibles — x86_64 ou arm64':
    'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 to 13 (12+ for Pterodactyl 2.x) and compatible derivatives — x86_64 or arm64',
  'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 ou arm64':
    'Ubuntu, Debian (and derivatives), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora — x86_64 or arm64',
  'Ubuntu 22.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64':
    'Ubuntu 22.04+, Debian 11+ and derivatives (Linux Mint, Pop!_OS, LMDE…) — x86_64 or arm64',
  'Ubuntu, Debian (et dérivés), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora':
    'Ubuntu, Debian (and derivatives), AlmaLinux, Rocky, RHEL, CentOS, Oracle Linux, Fedora',
  'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 / 12 / 13 et dérivés compatibles — x86_64 ou arm64':
    'Ubuntu 22.04 / 24.04 / 26.04, Debian 11 / 12 / 13 and compatible derivatives — x86_64 or arm64',
  'Ubuntu 22.04+, Debian 12+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64':
    'Ubuntu 22.04+, Debian 12+ and derivatives (Linux Mint, Pop!_OS, LMDE…) — x86_64 or arm64',
  'Ubuntu 20.04+, Debian 11+ et dérivés (Linux Mint, Pop!_OS, LMDE…) — x86_64 ou arm64':
    'Ubuntu 20.04+, Debian 11+ and derivatives (Linux Mint, Pop!_OS, LMDE…) — x86_64 or arm64',

  // ---------- Catalog: describing texts ----------
  'Panel de gestion de serveurs de jeux open source. Installe PHP 8.3, MariaDB, Redis, Nginx, les files d’attente et le cron. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS Let’s Encrypt.':
    'Open-source game server management panel. Installs PHP 8.3, MariaDB, Redis, Nginx, queues and cron. Choose access by VPS IP address or by subdomain with Let’s Encrypt HTTPS.',
  'Démon de nœud Pterodactyl. Installe Docker, Wings, le service systemd et configure le nœud avec une clé Application API du panel.':
    'Pterodactyl node daemon. Installs Docker, Wings, the systemd service and configures the node with a panel Application API key.',
  'Panel de serveurs de jeux open source (AGPL-3.0). Déploie le fichier Docker Compose officiel (MariaDB, Redis, backend, frontend, worker asynchrone). Accès au choix par adresse IP du VPS ou par sous-domaine : Nginx (modèle officiel) et HTTPS Let’s Encrypt.':
    'Open-source game server panel (AGPL-3.0). Deploys the official Docker Compose file (MariaDB, Redis, backend, frontend, async worker). Choose access by VPS IP address or by subdomain: Nginx (official template) and Let’s Encrypt HTTPS.',
  'Serveur de bases de données relationnelles. Installe MariaDB depuis les dépôts officiels de la distribution et crée une base et un utilisateur si demandé.':
    'Relational database server. Installs MariaDB from the distribution’s official repositories and creates a database and user if requested.',
  'Serveur MySQL 8.x. Installe le paquet mysql-server des dépôts officiels Ubuntu ou, sur Debian, le dépôt officiel Oracle MySQL (8.4 LTS), puis crée une base et un utilisateur si demandé.':
    'MySQL 8.x server. Installs the mysql-server package from the official Ubuntu repositories or, on Debian, the official Oracle MySQL repository (8.4 LTS), then creates a database and user if requested.',
  'Base de données relationnelle avancée. Installe PostgreSQL depuis les dépôts de la distribution, crée un rôle et une base, avec écoute locale par défaut ou distante (scram-sha-256, port personnalisable).':
    'Advanced relational database. Installs PostgreSQL from the distribution repositories, creates a role and database, with local or remote listening by default (scram-sha-256, custom port).',
  'Stockage clé-valeur en mémoire. Installe Redis, active le service et permet de définir un mot de passe.':
    'In-memory key-value store. Installs Redis, enables the service and lets you set a password.',
  'Interface web de gestion MySQL/MariaDB derrière Nginx, protégée par authentification HTTP et restriction IP facultative. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS.':
    'Web interface for managing MySQL/MariaDB behind Nginx, protected by HTTP authentication and optional IP restriction. Choose access by VPS IP address or by subdomain with HTTPS.',
  'Gestionnaire de bases de données léger en un seul fichier PHP (MySQL/MariaDB, PostgreSQL, SQLite). Déployé derrière Nginx et PHP-FPM avec authentification HTTP. Accès au choix par adresse IP du VPS ou par sous-domaine avec HTTPS Let’s Encrypt facultatif.':
    'Lightweight single-file PHP database manager (MySQL/MariaDB, PostgreSQL, SQLite). Deployed behind Nginx and PHP-FPM with HTTP authentication. Choose access by VPS IP address or by subdomain with optional Let’s Encrypt HTTPS.',
  'Serveur web et reverse proxy. Installe Nginx depuis les dépôts officiels et active le service.':
    'Web server and reverse proxy. Installs Nginx from the official repositories and enables the service.',
  'Reverse proxy avec interface web et certificats Let’s Encrypt. Déploiement Docker Compose officiel avec volumes persistants.':
    'Reverse proxy with a web interface and Let’s Encrypt certificates. Official Docker Compose deployment with persistent volumes.',
  'Proxy inverse et équilibreur de charge. Déploiement Docker Compose officiel (Traefik v3.8) : provider Docker, ports 80/443, tableau de bord et API protégés par HTTP Basic.':
    'Reverse proxy and load balancer. Official Docker Compose deployment (Traefik v3.8): Docker provider, ports 80/443, dashboard and API protected by HTTP Basic.',
  'Serveur web avec HTTPS automatique. Installe Caddy depuis le dépôt APT officiel : site statique ou proxy inverse. Accès au choix par adresse IP du VPS (HTTP sur le port choisi) ou par sous-domaine (certificat Let’s Encrypt automatique).':
    'Web server with automatic HTTPS. Installs Caddy from the official APT repository: static site or reverse proxy. Choose access by VPS IP address (HTTP on the chosen port) or by subdomain (automatic Let’s Encrypt certificate).',
  'Serveur HTTP Apache 2.4. Installe le paquet apache2 des dépôts officiels Ubuntu / Debian et active le service, sur le port 80 ou un port personnalisé.':
    'Apache 2.4 HTTP server. Installs the apache2 package from the official Ubuntu / Debian repositories and enables the service, on port 80 or a custom port.',
  'Moteur de conteneurs Docker avec le plugin Docker Compose, depuis le dépôt officiel download.docker.com.':
    'Docker container engine with the Docker Compose plugin, from the official download.docker.com repository.',
  'Plugin Docker Compose v2. Installe Docker Engine si nécessaire, puis vérifie la disponibilité de « docker compose ».':
    'Docker Compose v2 plugin. Installs Docker Engine if needed, then checks that “docker compose” is available.',
  'Interface web de gestion Docker. Déploiement Docker Compose officiel sur le port 9443 (HTTPS). Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Docker management web interface. Official Docker Compose deployment on port 9443 (HTTPS). Choose access by VPS IP address or by subdomain behind Nginx.',
  'Mises à jour automatiques des conteneurs Docker. Déploiement Docker Compose avec l’image du fork maintenu nickfedor/watchtower : mode opt-in par étiquette, nettoyage des anciennes images et planification cron.':
    'Automatic Docker container updates. Docker Compose deployment with the maintained nickfedor/watchtower fork image: opt-in by label, old image cleanup and cron scheduling.',
  'Surveillance de disponibilité avec interface web. Déploiement Docker Compose officiel sur le port 3001. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Uptime monitoring with a web interface. Official Docker Compose deployment on port 3001. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Tableaux de bord et visualisation de métriques. Déploiement Docker Compose officiel avec compte administrateur initial. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Metric dashboards and visualization. Official Docker Compose deployment with an initial administrator account. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Collecte et stockage de métriques. Déploiement Docker Compose officiel sur le port 9090 avec configuration de base. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Metric collection and storage. Official Docker Compose deployment on port 9090 with a base configuration. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Supervision temps réel du serveur. Déploiement Docker Compose officiel netdata/netdata:stable (réseau hôte, métriques système et conteneurs, port 19999). Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Real-time server monitoring. Official netdata/netdata:stable Docker Compose deployment (host network, system and container metrics, port 19999). Choose access by VPS IP address or by subdomain behind Nginx.',
  'Supervision légère de serveurs. Déploiement Docker Compose officiel du hub henrygd/beszel (port 8090) ; ajoutez ensuite les systèmes et agents depuis l’interface. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Lightweight server monitoring. Official Docker Compose deployment of the henrygd/beszel hub (port 8090); then add systems and agents from the interface. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Plateforme de stockage et de collaboration. Pile Docker Compose officielle : nextcloud:apache, mariadb:lts, redis:alpine et conteneur cron, compte administrateur créé au premier démarrage. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Storage and collaboration platform. Official Docker Compose stack: nextcloud:apache, mariadb:lts, redis:alpine and cron container, administrator account created on first start. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Gestionnaire de mots de passe compatible Bitwarden. Déploiement Docker Compose officiel (vaultwarden/server), avec accès par sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif) ou écoute locale 127.0.0.1 pour un reverse proxy HTTPS externe.':
    'Bitwarden-compatible password manager. Official Docker Compose deployment (vaultwarden/server), with access by subdomain behind Nginx (optional Let’s Encrypt HTTPS) or local 127.0.0.1 listening for an external HTTPS reverse proxy.',
  'Réseau privé virtuel WireGuard. Installe wireguard-tools, génère les clés du serveur, configure l’interface wg0 (wg-quick) et le routage NAT avec la clé publique de votre client.':
    'WireGuard virtual private network. Installs wireguard-tools, generates the server keys, configures the wg0 interface (wg-quick) and NAT routing with your client’s public key.',
  'Exposition sécurisée de services via Cloudflare, sans port entrant. Déploiement Docker Compose officiel cloudflare/cloudflared avec votre jeton de tunnel (réseau hôte, connexion sortante).':
    'Secure exposure of services via Cloudflare, with no inbound port. Official cloudflare/cloudflared Docker Compose deployment with your tunnel token (host network, outbound connection).',
  'Stockage objet compatible S3. Déploie Silo (docker.io/pgsty/silo), fork communautaire maintenu de MinIO avec API S3, console web et variables MINIO_* — le MinIO Community d’origine n’est plus distribué (images retirées, dépôt archivé). Console accessible au choix par adresse IP ou par sous-domaine derrière Nginx.':
    'S3-compatible object storage. Deploys Silo (docker.io/pgsty/silo), a maintained community fork of MinIO with S3 API, web console and MINIO_* variables — the original MinIO Community is no longer distributed (images removed, repository archived). Console accessible by IP address or by subdomain behind Nginx.',
  'Forge Git légère. Déploiement Docker Compose officiel (docker.gitea.com/gitea:latest) : base SQLite, ports web 3000 et SSH Git 2222. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Lightweight Git forge. Official Docker Compose deployment (docker.gitea.com/gitea:latest): SQLite database, web port 3000 and Git SSH port 2222. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Forge DevOps complète (GitLab Community Edition). Déploiement Docker Compose officiel gitlab/gitlab-ce:latest avec compte root initial, ports HTTP 8929 et SSH Git 2424. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Complete DevOps forge (GitLab Community Edition). Official Docker Compose deployment gitlab/gitlab-ce:latest with initial root account, HTTP port 8929 and Git SSH port 2424. Choose access by VPS IP address or by subdomain behind Nginx.',

  // ---------- Catalog: prerequisites ----------
  '2 Go de RAM minimum (4 Go recommandés)': '2 GB RAM minimum (4 GB recommended)',
  '8 Go d’espace disque libre': '8 GB free disk space',
  'Adresse IP du VPS ou domaine pointé vers le VPS': 'VPS IP address or domain pointing to the VPS',
  'Port 80 libre (et 443 avec HTTPS)': 'Port 80 free (and 443 with HTTPS)',
  'Panel Pterodactyl fonctionnel': 'Working Pterodactyl panel',
  'Nœud créé dans le panel (ID et clé Application API)': 'Node created in the panel (ID and Application API key)',
  'Docker sera installé si absent': 'Docker will be installed if missing',
  'Docker (installé si absent)': 'Docker (installed if missing)',
  'Environ 5 minutes pour le premier démarrage': 'About 5 minutes for the first start',
  'Port 4831 libre (ou port choisi)': 'Port 4831 free (or chosen port)',
  'Adresse IP du VPS ou domaine pointé vers le VPS pour HTTPS': 'VPS IP address or domain pointing to the VPS for HTTPS',
  '1 Go de RAM recommandé': '1 GB RAM recommended',
  '2 Go d’espace disque libre': '2 GB free disk space',
  'Port 3306 libre': 'Port 3306 free',
  '512 Mo de RAM (1 Go recommandé)': '512 MB RAM (1 GB recommended)',
  'Port 5432 libre (ou port personnalisé)': 'Port 5432 free (or custom port)',
  '256 Mo de RAM libres': '256 MB free RAM',
  'Serveur MariaDB/MySQL local ou distant': 'Local or remote MariaDB/MySQL server',
  'Nginx et PHP-FPM (installés si absents)': 'Nginx and PHP-FPM (installed if missing)',
  'Port libre (80 par défaut, ou port personnalisé en mode IP)': 'Free port (80 by default, or custom port in IP mode)',
  'Ports 80 et 443 libres': 'Ports 80 and 443 free',
  '1 Go de RAM libre': '1 GB free RAM',
  'Ports 80, 443 et 81 libres (ou ports personnalisés)': 'Ports 80, 443 and 81 free (or custom ports)',
  'E-mail et mot de passe du compte administrateur': 'Administrator account email and password',
  '256 Mo de RAM libre': '256 MB free RAM',
  'Ports 80, 443 et 8080 libres (ou ports personnalisés)': 'Ports 80, 443 and 8080 free (or custom ports)',
  'Dépôt APT officiel Caddy (Cloudsmith)': 'Official Caddy APT repository (Cloudsmith)',
  'Mode adresse IP : port HTTP libre ; mode sous-domaine : ports 80 et 443 libres':
    'IP address mode: free HTTP port; subdomain mode: ports 80 and 443 free',
  'Domaine pointé vers le VPS pour le mode sous-domaine': 'Domain pointing to the VPS for subdomain mode',
  'Port 80 libre (ou port personnalisé)': 'Port 80 free (or custom port)',
  '2 Go de RAM recommandé': '2 GB RAM recommended',
  'Système avec systemd': 'System with systemd',
  'Port 9443 libre (ou accès par sous-domaine)': 'Port 9443 free (or subdomain access)',
  'Étiquette com.centurylinklabs.watchtower.enable=true sur les conteneurs à mettre à jour':
    'Label com.centurylinklabs.watchtower.enable=true on containers to update',
  'Port 3001 libre (ou accès par sous-domaine)': 'Port 3001 free (or subdomain access)',
  'Port 3000 libre (ou accès par sous-domaine)': 'Port 3000 free (or subdomain access)',
  'Port 9090 libre (ou accès par sous-domaine)': 'Port 9090 free (or subdomain access)',
  'Port 19999 libre (ou port personnalisé)': 'Port 19999 free (or custom port)',
  'Port 8090 libre (ou port personnalisé)': 'Port 8090 free (or custom port)',
  '1 Go de RAM minimum (2 Go recommandés)': '1 GB RAM minimum (2 GB recommended)',
  '4 Go d’espace disque libre': '4 GB free disk space',
  'Port 8080 libre (ou port personnalisé)': 'Port 8080 free (or custom port)',
  'Port local 8000 libre (ou port personnalisé)': 'Local port 8000 free (or custom port)',
  'Pour l’accès par sous-domaine : domaine pointé vers le VPS et ports 80/443 libres':
    'For subdomain access: domain pointing to the VPS and ports 80/443 free',
  'Module noyau WireGuard (intégré aux noyaux récents)': 'WireGuard kernel module (built into recent kernels)',
  'Port UDP 51820 libre (ou port personnalisé)': 'UDP port 51820 free (or custom port)',
  'Clé publique du client (wg genkey | wg pubkey)': 'Client public key (wg genkey | wg pubkey)',
  'Compte Cloudflare et tunnel créé (jeton de tunnel)': 'Cloudflare account and created tunnel (tunnel token)',
  'Ports 9000 (API S3) et 9001 (console) libres': 'Ports 9000 (S3 API) and 9001 (console) free',
  'Ports 3000 et 2222 libres (ou ports personnalisés)': 'Ports 3000 and 2222 free (or custom ports)',
  '4 Go de RAM minimum (8 Go recommandés)': '4 GB RAM minimum (8 GB recommended)',
  '10 Go d’espace disque libre': '10 GB free disk space',
  'Ports 8929 et 2424 libres (ou ports personnalisés)': 'Ports 8929 and 2424 free (or custom ports)',

  // ---------- Installer fields: help texts ----------
  'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).':
    'Direct access by IP and port, or through a subdomain behind Nginx (optional Let’s Encrypt HTTPS).',
  'Accès direct par IP et port, ou par un sous-domaine : Nginx (modèle officiel) est alors installé devant FeatherPanel, avec HTTPS facultatif.':
    'Direct access by IP and port, or through a subdomain: Nginx (official template) is then installed in front of FeatherPanel, with optional HTTPS.',
  'Accès direct par IP et port web, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).':
    'Direct access by IP and web port, or through a subdomain behind Nginx (optional Let’s Encrypt HTTPS).',
  'Accès direct par IP et port HTTP, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).':
    'Direct access by IP and HTTP port, or through a subdomain behind Nginx (optional Let’s Encrypt HTTPS).',
  'Accès direct par IP sur le port HTTPS 9443 (certificat auto-signé), ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).':
    'Direct access by IP on HTTPS port 9443 (self-signed certificate), or through a subdomain behind Nginx (optional Let’s Encrypt HTTPS).',
  'Accès direct par IP et port pour la console web, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif). L’API S3 reste joignable sur l’adresse IP du VPS.':
    'Direct access by IP and port for the web console, or through a subdomain behind Nginx (optional Let’s Encrypt HTTPS). The S3 API remains reachable on the VPS IP address.',
  'Accès par sous-domaine/domaine derrière Nginx, ou accès direct par l’adresse IP du VPS sur le port 80.':
    'Access by subdomain/domain behind Nginx, or direct access by VPS IP address on port 80.',
  'Sans domaine, Caddy sert le site en HTTP sur le port choisi. Avec un sous-domaine pointé vers le VPS, Caddy obtient et renouvelle automatiquement le certificat HTTPS (ports 80 et 443 requis).':
    'Without a domain, Caddy serves the site over HTTP on the chosen port. With a subdomain pointing to the VPS, Caddy obtains and renews the HTTPS certificate automatically (ports 80 and 443 required).',
  'Requis en mode sous-domaine : Nginx sert Adminer sur le port 80 (et 443 avec HTTPS).':
    'Required in subdomain mode: Nginx serves Adminer on port 80 (and 443 with HTTPS).',
  'Requis en mode sous-domaine : Nginx sert phpMyAdmin sur le port 80 (et 443 avec HTTPS).':
    'Required in subdomain mode: Nginx serves phpMyAdmin on port 80 (and 443 with HTTPS).',
  'Requis en mode sous-domaine : Nginx sert le panel sur le port 80 (et 443 avec HTTPS).':
    'Required in subdomain mode: Nginx serves the panel on port 80 (and 443 with HTTPS).',
  'Requis en mode sous-domaine : Nginx (modèle officiel) relaie le domaine vers 127.0.0.1:port.':
    'Required in subdomain mode: Nginx (official template) proxies the domain to 127.0.0.1:port.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers le hub Beszel (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to the Beszel hub (127.0.0.1:port).',
  'Requis en mode sous-domaine : Caddy sert le site pour ce domaine avec HTTPS automatique (Let’s Encrypt).':
    'Required in subdomain mode: Caddy serves the site for this domain with automatic HTTPS (Let’s Encrypt).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Gitea (127.0.0.1:port web) ; l’URL racine de Gitea est configurée pour ce domaine.':
    'Required in subdomain mode: Nginx proxies the domain to Gitea (127.0.0.1:web port); Gitea’s root URL is configured for this domain.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers GitLab (127.0.0.1:port HTTP) et l’URL externe de GitLab utilise ce domaine.':
    'Required in subdomain mode: Nginx proxies the domain to GitLab (127.0.0.1:HTTP port) and GitLab’s external URL uses this domain.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Grafana (127.0.0.1:port) ; l’URL racine de Grafana est configurée pour ce domaine.':
    'Required in subdomain mode: Nginx proxies the domain to Grafana (127.0.0.1:port); Grafana’s root URL is configured for this domain.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Netdata (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Netdata (127.0.0.1:port).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Nextcloud (127.0.0.1:port) et le domaine est ajouté aux domaines de confiance.':
    'Required in subdomain mode: Nginx proxies the domain to Nextcloud (127.0.0.1:port) and the domain is added to trusted domains.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Portainer (https://127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Portainer (https://127.0.0.1:port).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Prometheus (127.0.0.1:port) ; l’URL externe de Prometheus est configurée pour ce domaine.':
    'Required in subdomain mode: Nginx proxies the domain to Prometheus (127.0.0.1:port); Prometheus’s external URL is configured for this domain.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers la console web Silo (127.0.0.1:port console). L’API S3 garde son adresse IP et son port.':
    'Required in subdomain mode: Nginx proxies the domain to the Silo web console (127.0.0.1:console port). The S3 API keeps its IP address and port.',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Uptime Kuma (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Uptime Kuma (127.0.0.1:port).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Vaultwarden (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Vaultwarden (127.0.0.1:port).',
  'Requiert un domaine pointé vers le VPS et le port 80 (défi HTTP-01 de Certbot).':
    'Requires a domain pointing to the VPS and port 80 (Certbot HTTP-01 challenge).',
  'Nécessite un domaine pointé vers ce VPS. Certificat Let’s Encrypt installé par Certbot (modèle Nginx SSL officiel).':
    'Requires a domain pointing to this VPS. Let’s Encrypt certificate installed by Certbot (official Nginx SSL template).',
  'Certificat gratuit Let’s Encrypt pour le domaine Vaultwarden. Requiert que le domaine pointe vers le VPS et que les ports 80 et 443 soient libres.':
    'Free Let’s Encrypt certificate for the Vaultwarden domain. Requires the domain to point to the VPS and ports 80 and 443 to be free.',
  'Facultatif, recommandé avec un domaine (avis d’expiration du certificat).':
    'Optional, recommended with a domain (certificate expiry notices).',
  'Le port doit être libre : si Nginx occupe déjà le port 80 (autre site), choisissez un autre port. Utilisé uniquement en mode adresse IP.':
    'The port must be free: if Nginx already uses port 80 (another site), choose another port. Used only in IP address mode.',
  'Le port 80 doit être libre (Nginx ou un autre serveur ne doit pas déjà l’utiliser).':
    'Port 80 must be free (Nginx or another server must not already use it).',
  'Créez le compte administrateur à la première connexion à l’interface.':
    'Create the administrator account on first login to the interface.',
  'Requis en mode proxy inverse. Exemple : 127.0.0.1:3000 pour une application locale.':
    'Required in reverse proxy mode. Example: 127.0.0.1:3000 for a local application.',
  'Utilisé uniquement lorsque le mode d’accès est « Adresse IP » (exemple : 8080).':
    'Used only when the access mode is “IP address” (example: 8080).',
  'Tableau de bord Cloudflare : Networks → Tunnels → Create a tunnel → choisir Docker → copier la valeur après --token. Le jeton est un secret : il n’est jamais journalisé et le fichier .env est en 0600.':
    'Cloudflare dashboard: Networks → Tunnels → Create a tunnel → choose Docker → copy the value after --token. The token is a secret: it is never logged and the .env file is set to 0600.',
  'Port HTTP du panneau (4831 par défaut dans la documentation officielle). Avec Nginx, le proxy relaie vers 127.0.0.1:ce port.':
    'Panel HTTP port (4831 by default in the official documentation). With Nginx, the proxy forwards to 127.0.0.1:this port.',
  'Lettres, chiffres et . _ - (8 à 64 caractères). Utilisé uniquement à l’initialisation d’un volume vide.':
    'Letters, digits and . _ - (8 to 64 characters). Used only when initializing an empty volume.',
  'Lettres, chiffres et . _ - (8 à 64 caractères).': 'Letters, digits and . _ - (8 to 64 characters).',
  'En mode sous-domaine, le port web n’est publié que sur 127.0.0.1 pour Nginx.':
    'In subdomain mode, the web port is published only on 127.0.0.1 for Nginx.',
  'Port de l’hôte redirigé vers le serveur SSH intégré de Gitea. Doit être différent de 22 (SSH d’administration du VPS) et du port web.':
    'Host port redirected to Gitea’s built-in SSH server. Must differ from 22 (VPS administration SSH) and from the web port.',
  'Port HTTP de l’hôte. En mode IP, le serveur web interne de GitLab écoute sur le même port. En mode sous-domaine, ce port n’est publié que sur 127.0.0.1 pour Nginx (GitLab écoute sur le port 80 interne).':
    'Host HTTP port. In IP mode, GitLab’s internal web server listens on the same port. In subdomain mode, this port is published only on 127.0.0.1 for Nginx (GitLab listens on internal port 80).',
  'Port de l’hôte redirigé vers le serveur SSH Git interne (22). Doit être différent de 22 (SSH d’administration du VPS) et du port HTTP.':
    'Host port redirected to the internal Git SSH server (22). Must differ from 22 (VPS administration SSH) and from the HTTP port.',
  'Lettres, chiffres et . _ - (8 à 64 caractères). Transmis par la variable officielle GITLAB_ROOT_PASSWORD, jamais journalisé ; à changer après la première connexion.':
    'Letters, digits and . _ - (8 to 64 characters). Passed through the official GITLAB_ROOT_PASSWORD variable, never logged; change it after first login.',
  'Lettres, chiffres et . _ - uniquement (40 caractères max).': 'Letters, digits and . _ - only (40 characters max).',
  'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Appliqué à la première initialisation.':
    'Letters, digits and . _ - (8 to 64 characters, no $ or spaces). Applied on first initialization.',
  'Facultatif. Si renseigné, un utilisateur et un mot de passe sont requis. Minuscules, chiffres et _ uniquement (sans commencer par un chiffre).':
    'Optional. If set, a user and password are required. Lowercase letters, digits and _ only (must not start with a digit).',
  'Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).':
    'Letters, digits and . _ @ # % + = : , - (8 characters minimum).',
  'Netdata utilise le réseau de l’hôte (network_mode: host) : le port est occupé directement sur le VPS.':
    'Netdata uses the host network (network_mode: host): the port is bound directly on the VPS.',
  'Créé automatiquement au premier démarrage (minuscules, chiffres, _ et -).':
    'Created automatically on first start (lowercase letters, digits, _ and -).',
  'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Jamais journalisé.':
    'Letters, digits and . _ - (8 to 64 characters, no $ or spaces). Never logged.',
  'Utilisé pour le compte root MariaDB et le compte « nextcloud » (base interne au réseau Docker, non exposée).':
    'Used for the MariaDB root account and the “nextcloud” account (internal Docker network database, not exposed).',
  'L’image officielle récente n’a plus de compte par défaut : le compte administrateur est créé au démarrage avec l’e-mail et le mot de passe saisis ci-dessous (variables officielles INITIAL_ADMIN_EMAIL et INITIAL_ADMIN_PASSWORD).':
    'The recent official image no longer has a default account: the administrator account is created on startup with the email and password entered below (official INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD variables).',
  'Sert d’identifiant pour la connexion à l’interface d’administration.':
    'Used as the login for the administration interface.',
  'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Créé à la première initialisation ; jamais enregistré dans les journaux de NX-UTILITAIRE.':
    'Letters, digits and . _ - (8 to 64 characters, no $ or spaces). Created on first initialization; never recorded in NX-UTILITAIRE logs.',
  'Contient data/ (base SQLite, configuration) et letsencrypt/ (certificats).':
    'Contains data/ (SQLite database, configuration) and letsencrypt/ (certificates).',
  'Utilisé uniquement en mode externe.': 'Used only in external mode.',
  'Protège l’accès à Adminer avant la page de connexion SQL.': 'Protects access to Adminer before the SQL login page.',
  'Protège l’accès à phpMyAdmin avant la page de connexion SQL.': 'Protects access to phpMyAdmin before the SQL login page.',
  'Laissez vide pour aucun filtrage. Sinon, seules ces adresses IP/CIDR pourront accéder à phpMyAdmin.':
    'Leave empty for no filtering. Otherwise, only these IP/CIDR addresses can access phpMyAdmin.',
  'L’interface officielle Portainer CE utilise HTTPS sur 9443. En mode sous-domaine, le port n’est publié que sur 127.0.0.1 pour Nginx. Le compte administrateur se crée à la première connexion (dans les 5 minutes suivant le démarrage).':
    'The official Portainer CE interface uses HTTPS on 9443. In subdomain mode, the port is published only on 127.0.0.1 for Nginx. The administrator account is created on first login (within 5 minutes after startup).',
  'Minuscules, chiffres et _ uniquement (32 caractères max, sans commencer par un chiffre).':
    'Lowercase letters, digits and _ only (32 characters max, must not start with a digit).',
  'Écoute sur 127.0.0.1 par défaut.': 'Listens on 127.0.0.1 by default.',
  'Décoché : PostgreSQL n’écoute que sur 127.0.0.1. Coché : listen_addresses = « * » et authentification scram-sha-256 depuis toutes les adresses. Ouvrez ensuite le port dans votre pare-feu.':
    'Unchecked: PostgreSQL listens only on 127.0.0.1. Checked: listen_addresses = “*” and scram-sha-256 authentication from all addresses. Then open the port in your firewall.',
  'Configuration de base : Prometheus se surveille lui-même. Ajoutez vos cibles dans prometheus.yml.':
    'Base configuration: Prometheus monitors itself. Add your targets in prometheus.yml.',
  '10 caractères minimum, sans espace.': '10 characters minimum, no spaces.',
  'Si renseigné, Redis exige ce mot de passe (requirepass). Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).':
    'If set, Redis requires this password (requirepass). Letters, digits and . _ @ # % + = : , - (8 characters minimum).',
  'Lettres, chiffres et . _ - (3 à 32 caractères). Variable officielle MINIO_ROOT_USER.':
    'Letters, digits and . _ - (3 to 32 characters). Official MINIO_ROOT_USER variable.',
  'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Variable officielle MINIO_ROOT_PASSWORD, jamais journalisé.':
    'Letters, digits and . _ - (8 to 64 characters, no $ or spaces). Official MINIO_ROOT_PASSWORD variable, never logged.',
  'Protégé par HTTP Basic (utilisateur et mot de passe ci-dessous).':
    'Protected by HTTP Basic (user and password below).',
  'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Stocké sous forme de hachage apr1 dans la configuration Traefik, jamais journalisé.':
    'Letters, digits and . _ - (8 to 64 characters, no $ or spaces). Stored as an apr1 hash in the Traefik configuration, never logged.',
  'Vaultwarden n’écoute que sur 127.0.0.1. Utilisez votre propre reverse proxy HTTPS (Caddy, Traefik, Nginx Proxy Manager) et renseignez éventuellement l’URL publique.':
    'Vaultwarden listens only on 127.0.0.1. Use your own HTTPS reverse proxy (Caddy, Traefik, Nginx Proxy Manager) and optionally enter the public URL.',
  'Accès par un nom de domaine pointé vers le VPS. NX-UTILITAIRE installe Nginx et, si activé, le certificat Let’s Encrypt.':
    'Access through a domain name pointing to the VPS. NX-UTILITAIRE installs Nginx and, if enabled, the Let’s Encrypt certificate.',
  'Accès local : Vaultwarden écoute uniquement sur 127.0.0.1 et vous utilisez votre propre reverse proxy HTTPS. Sous-domaine : NX-UTILITAIRE installe Nginx et, si activé, le certificat Let’s Encrypt.':
    'Local access: Vaultwarden listens only on 127.0.0.1 and you use your own HTTPS reverse proxy. Subdomain: NX-UTILITAIRE installs Nginx and, if enabled, the Let’s Encrypt certificate.',
  'Accès local : Vaultwarden n’est publié que sur 127.0.0.1 (port local configuré). Utilisez un reverse proxy HTTPS existant et renseignez éventuellement l’URL publique. Pour un accès par sous-domaine, choisissez « Sous-domaine avec Nginx ».':
    'Local access: Vaultwarden is published only on 127.0.0.1 (configured local port). Use an existing HTTPS reverse proxy and optionally enter the public URL. For subdomain access, choose “Subdomain with Nginx”.',
  'Vaultwarden n’écoute que sur 127.0.0.1. En mode sous-domaine, Nginx relaie le domaine vers 127.0.0.1:port ; le port n’est jamais exposé publiquement.':
    'Vaultwarden listens only on 127.0.0.1. In subdomain mode, Nginx proxies the domain to 127.0.0.1:port; the port is never publicly exposed.',
  'Utilisé uniquement en accès local (mode 127.0.0.1). URL transmise à Vaultwarden pour ses liens (variable officielle DOMAIN). Exemple : https://vault.mondomaine.fr derrière Caddy, Traefik ou Nginx Proxy Manager.':
    'Used only in local access (127.0.0.1 mode). URL passed to Vaultwarden for its links (official DOMAIN variable). Example: https://vault.example.com behind Caddy, Traefik or Nginx Proxy Manager.',
  'Laissez coché le temps de créer votre compte, puis désactivez cette option en relançant l’installation (ou définissez SIGNUPS_ALLOWED=false).':
    'Keep checked while creating your account, then disable this option by re-running the installation (or set SIGNUPS_ALLOWED=false).',
  'Expression cron (5 ou 6 champs, secondes en premier) ou prédéfini : @daily, @hourly, @every 6h. Exemple : 0 0 4 * * * = chaque jour à 04:00 (UTC).':
    'Cron expression (5 or 6 fields, seconds first) or preset: @daily, @hourly, @every 6h. Example: 0 0 4 * * * = every day at 04:00 (UTC).',
  'URL complète du panel, avec http:// ou https://.': 'Full panel URL, including http:// or https://.',
  'Utilisez l’assistant « Créer le nœud dans le panel » à l’étape précédente, ou créez le nœud dans le panel (Admin → Nodes) : l’ID est affiché en haut de la fiche du nœud.':
    'Use the “Create node in panel” assistant at the previous step, or create the node in the panel (Admin → Nodes): the ID is shown at the top of the node page.',
  'Clé Application API du panel (ptla_…, Admin → Application API, droits lecture et écriture sur Nodes) ou jeton du bouton « Generate Token » de l’onglet Configuration du nœud. Wings s’en sert pour récupérer la configuration du nœud ; NX-UTILITAIRE n’invente jamais cette clé.':
    'Panel Application API key (ptla_…, Admin → Application API, read and write access on Nodes) or token from the “Generate Token” button in the node Configuration tab. Wings uses it to retrieve the node configuration; NX-UTILITAIRE never invents this key.',
  'Nom d’un réseau Docker bridge à créer s’il n’existe pas. Le domaine, les ports et le SSL du nœud sont définis dans le panel et appliqués par Wings via la configuration du nœud.':
    'Name of a Docker bridge network to create if it does not exist. The node’s domain, ports and SSL are defined in the panel and applied by Wings through the node configuration.',
  'Ouvrez ce port UDP dans le pare-feu du VPS (NX-UTILITAIRE ne modifie pas le pare-feu).':
    'Open this UDP port in the VPS firewall (NX-UTILITAIRE does not modify the firewall).',
  'Adresse IPv4 du serveur WireGuard dans le tunnel (exemple : 10.8.0.1/24).':
    'WireGuard server IPv4 address inside the tunnel (example: 10.8.0.1/24).',
  'Générée sur votre poste ou votre téléphone : wg genkey | tee privatekey | wg pubkey. Seule la clé PUBLIQUE est demandée ici.':
    'Generated on your computer or phone: wg genkey | tee privatekey | wg pubkey. Only the PUBLIC key is requested here.',
  'Adresses IPv4 routées vers ce client (exemple : 10.8.0.2/32).':
    'IPv4 addresses routed to this client (example: 10.8.0.2/32).',
  'Interface utilisée pour le NAT (masquerade). Laissez vide pour la détecter automatiquement via la route par défaut.':
    'Interface used for NAT (masquerade). Leave empty to detect it automatically through the default route.',
  'Active net.ipv4.ip_forward et le masquerade iptables pour router le trafic du client vers Internet ou le réseau du VPS.':
    'Enables net.ipv4.ip_forward and iptables masquerade to route client traffic to the Internet or the VPS network.',

  // ---------- Installer fields: option labels ----------
  'Site statique (page d’accueil de démonstration)': 'Static site (demo home page)',
  'Proxy inverse vers une application': 'Reverse proxy to an application',
  'Local — MariaDB sur ce VPS (installé si absent)': 'Local — MariaDB on this VPS (installed if missing)',
  'Externe — serveur MariaDB/MySQL existant': 'External — existing MariaDB/MySQL server',
  'Accès local (127.0.0.1)': 'Local access (127.0.0.1)',
  'Sous-domaine avec Nginx': 'Subdomain with Nginx',
  '203.0.113.10, 10.0.0.0/24': '203.0.113.10, 10.0.0.0/24',
  '0 0 4 * * *': '0 0 4 * * *',

  // ---------- Installer fields: placeholders ----------
  'panel.mondomaine.fr': 'panel.example.com',
  'adminer.mondomaine.fr': 'adminer.example.com',
  'beszel.mondomaine.fr': 'beszel.example.com',
  'caddy.mondomaine.fr': 'caddy.example.com',
  'pma.mondomaine.fr': 'pma.example.com',
  'git.mondomaine.fr': 'git.example.com',
  'gitlab.mondomaine.fr': 'gitlab.example.com',
  'grafana.mondomaine.fr': 'grafana.example.com',
  'netdata.mondomaine.fr': 'netdata.example.com',
  'cloud.mondomaine.fr': 'cloud.example.com',
  'prometheus.mondomaine.fr': 'prometheus.example.com',
  'vault.mondomaine.fr': 'vault.example.com',
  'uptime.mondomaine.fr': 'uptime.example.com',
  'portainer.mondomaine.fr': 'portainer.example.com',
  'silo.mondomaine.fr': 'silo.example.com',
  'https://panel.mondomaine.fr': 'https://panel.example.com',
  'https://vault.mondomaine.fr': 'https://vault.example.com',
  '10.0.0.5 ou db.mondomaine.fr': '10.0.0.5 or db.example.com',

  // ---------- Installer versions: options ----------
  'Paquet apache2 des dépôts officiels Ubuntu / Debian': 'apache2 package from the official Ubuntu / Debian repositories',
  'Apache HTTP Server 2.4 maintenu par l’éditeur du système': 'Apache HTTP Server 2.4 maintained by the OS vendor',
  'Image officielle henrygd/beszel:latest': 'Official image henrygd/beszel:latest',
  'Hub Beszel — dernière version publiée par l’éditeur': 'Beszel hub — latest version published by the vendor',
  'Dépôt APT officiel Caddy (canal stable)': 'Official Caddy APT repository (stable channel)',
  'Dépôt Cloudsmith officiel du projet Caddy — dernière version stable 2.x':
    'Official Cloudsmith repository of the Caddy project — latest stable 2.x version',
  'Image officielle cloudflare/cloudflared:latest': 'Official image cloudflare/cloudflared:latest',
  'Dernière version publiée par Cloudflare sur Docker Hub': 'Latest version published by Cloudflare on Docker Hub',
  'Dépôt officiel Docker (dernière version stable)': 'Official Docker repository (latest stable version)',
  'Plugin officiel Docker Compose v2': 'Official Docker Compose v2 plugin',
  'Inclus dans le dépôt Docker': 'Included in the Docker repository',
  'Canal stable — fichier Compose officiel (branche main)': 'Stable channel — official Compose file (main branch)',
  'Images officielles FeatherPanel (amd64 et arm64) ; aucune version figée dans la documentation':
    'Official FeatherPanel images (amd64 and arm64); no pinned version in the documentation',
  'Image officielle docker.gitea.com/gitea:latest': 'Official image docker.gitea.com/gitea:latest',
  'Dernière version stable publiée par Gitea': 'Latest stable version published by Gitea',
  'Image officielle gitlab/gitlab-ce:latest (GitLab Community Edition)':
    'Official image gitlab/gitlab-ce:latest (GitLab Community Edition)',
  'Dernière version publiée sur Docker Hub — démarrage initial long (plusieurs minutes)':
    'Latest version published on Docker Hub — long initial startup (several minutes)',
  'Image officielle grafana/grafana-oss:latest': 'Official image grafana/grafana-oss:latest',
  'Dernière image publiée sur Docker Hub': 'Latest image published on Docker Hub',
  'Dépôts officiels de la distribution': 'Official distribution repositories',
  'Version maintenue par l’éditeur du système': 'Version maintained by the OS vendor',
  'Paquet mysql-server Ubuntu ou dépôt officiel Oracle MySQL (Debian)':
    'Ubuntu mysql-server package or official Oracle MySQL repository (Debian)',
  'Ubuntu : MySQL maintenu par Ubuntu ; Debian : MySQL 8.4 LTS du dépôt officiel Oracle':
    'Ubuntu: MySQL maintained by Ubuntu; Debian: MySQL 8.4 LTS from the official Oracle repository',
  'Image officielle netdata/netdata:stable': 'Official image netdata/netdata:stable',
  'Dernière version stable publiée sur Docker Hub par Netdata': 'Latest stable version published on Docker Hub by Netdata',
  'Pile officielle nextcloud:apache + mariadb:lts + redis:alpine':
    'Official stack nextcloud:apache + mariadb:lts + redis:alpine',
  'Images officielles Nextcloud / MariaDB / Redis (dernières versions stables)':
    'Official Nextcloud / MariaDB / Redis images (latest stable versions)',
  'Image officielle jc21/nginx-proxy-manager:latest': 'Official image jc21/nginx-proxy-manager:latest',
  'Image officielle portainer/portainer-ce:latest': 'Official image portainer/portainer-ce:latest',
  'Version maintenue par l’éditeur du système (PostgreSQL 15 sur Debian 12, 16 sur Ubuntu 24.04)':
    'Version maintained by the OS vendor (PostgreSQL 15 on Debian 12, 16 on Ubuntu 24.04)',
  'Image officielle prom/prometheus:latest': 'Official image prom/prometheus:latest',
  'Release épinglée de Silo, fork communautaire maintenu de MinIO (API S3, console web, variables MINIO_*)':
    'Pinned Silo release, maintained community fork of MinIO (S3 API, web console, MINIO_* variables)',
  'Traefik v3.8 — image officielle traefik:v3.8': 'Traefik v3.8 — official image traefik:v3.8',
  'Dernière branche 3.x documentée sur doc.traefik.io': 'Latest 3.x branch documented on doc.traefik.io',
  'Canal stable 1.x — image officielle louislam/uptime-kuma:1':
    'Stable 1.x channel — official image louislam/uptime-kuma:1',
  'Tag officiel « 1 » publié sur Docker Hub': 'Official “1” tag published on Docker Hub',
  'Image officielle vaultwarden/server:latest': 'Official image vaultwarden/server:latest',
  'Dernière version publiée par le projet Vaultwarden': 'Latest version published by the Vaultwarden project',
  'Image nickfedor/watchtower:latest': 'Image nickfedor/watchtower:latest',
  'Fork communautaire maintenu de Watchtower (le dépôt containrrr d’origine est archivé depuis décembre 2025)':
    'Maintained community fork of Watchtower (the original containrrr repository has been archived since December 2025)',
  'Module noyau WireGuard intégré (kernel 5.6+) et outils wg / wg-quick':
    'Built-in WireGuard kernel module (kernel 5.6+) and wg / wg-quick tools',
  'Fichier PHP unique officiel': 'Official single PHP file',
  'Publiée le {date}': 'Published on {date}',
  'Publiée le {date} — fichier PHP unique officiel': 'Published on {date} — official single PHP file',

  // ---------- Dockge, Jellyfin, n8n ----------
  Automatisation: 'Automation',
  Média: 'Media',
  'Gestionnaire de piles Docker Compose avec interface web. Déploiement Docker Compose officiel louislam/dockge:1 (port 5001), piles stockées dans /opt/stacks. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx. Le socket Docker de l’hôte est monté dans le conteneur : le compte administrateur de Dockge dispose de droits équivalents à root sur le VPS.':
    'Docker Compose stack manager with a web interface. Official Docker Compose deployment louislam/dockge:1 (port 5001), stacks stored in /opt/stacks. Choose access by VPS IP address or by subdomain behind Nginx. The host Docker socket is mounted in the container: the Dockge administrator account has root-equivalent rights on the VPS.',
  'Le socket Docker est monté dans le conteneur (droits équivalents à root sur le VPS)':
    'The Docker socket is mounted in the container (root-equivalent rights on the VPS)',
  'Dockge monte le socket Docker de l’hôte : son compte administrateur dispose de droits équivalents à root sur le VPS.':
    'Dockge mounts the host Docker socket: its administrator account has root-equivalent rights on the VPS.',
  'Serveur multimédia open source. Déploiement Docker Compose officiel jellyfin/jellyfin:latest (port 8096) avec configuration, cache et médiathèque persistants dans /opt/jellyfin. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Open-source media server. Official Docker Compose deployment jellyfin/jellyfin:latest (port 8096) with persistent configuration, cache and media library in /opt/jellyfin. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Automatisation de workflows et d’intégrations. Déploiement Docker Compose officiel docker.n8n.io/n8nio/n8n:latest (port 5678), données persistantes dans /opt/n8n/n8n_data. Accès au choix par adresse IP du VPS ou par sous-domaine derrière Nginx.':
    'Workflow and integration automation. Official Docker Compose deployment docker.n8n.io/n8nio/n8n:latest (port 5678), persistent data in /opt/n8n/n8n_data. Choose access by VPS IP address or by subdomain behind Nginx.',
  'Port 5001 libre (ou port personnalisé)': 'Port 5001 free (or custom port)',
  'Port 8096 libre (ou port personnalisé)': 'Port 8096 free (or custom port)',
  'Port 5678 libre (ou port personnalisé)': 'Port 5678 free (or custom port)',
  '2 Go d’espace disque libre (davantage pour les médias)': '2 GB free disk space (more for media)',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Dockge (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Dockge (127.0.0.1:port).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers Jellyfin (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to Jellyfin (127.0.0.1:port).',
  'Requis en mode sous-domaine : Nginx relaie le domaine vers n8n (127.0.0.1:port).':
    'Required in subdomain mode: Nginx proxies the domain to n8n (127.0.0.1:port).',
  'Configurez le compte administrateur et les bibliothèques multimédias à la première connexion.':
    'Configure the administrator account and media libraries on first login.',
  'Créez le compte propriétaire à la première connexion à l’interface.':
    'Create the owner account on first login to the interface.',
  'dockge.mondomaine.fr': 'dockge.example.com',
  'jellyfin.mondomaine.fr': 'jellyfin.example.com',
  'n8n.mondomaine.fr': 'n8n.example.com',
  'Canal stable 1.x — image officielle louislam/dockge:1': 'Stable 1.x channel — official image louislam/dockge:1',
  'Image officielle jellyfin/jellyfin:latest': 'Official image jellyfin/jellyfin:latest',
  'Dernière version stable publiée par l’équipe Jellyfin': 'Latest stable version published by the Jellyfin team',
  'Image officielle docker.n8n.io/n8nio/n8n:latest': 'Official image docker.n8n.io/n8nio/n8n:latest',
  'Dernière version stable publiée par n8n': 'Latest stable version published by n8n',
  'Image officielle louislam/dockge:1, données persistantes dans ./data et piles dans /opt/stacks':
    'Official image louislam/dockge:1, persistent data in ./data and stacks in /opt/stacks',
  'Image officielle jellyfin/jellyfin, données persistantes dans ./config, ./cache et ./media':
    'Official image jellyfin/jellyfin, persistent data in ./config, ./cache and ./media',
  'Image officielle docker.n8n.io/n8nio/n8n, données persistantes dans ./n8n_data':
    'Official image docker.n8n.io/n8nio/n8n, persistent data in ./n8n_data',
  'Données Dockge : /opt/dockge/data. Vos piles Compose sont enregistrées dans /opt/stacks et conservées à la désinstallation.':
    'Dockge data: /opt/dockge/data. Your Compose stacks are stored in /opt/stacks and kept on uninstall.',
  'Pour gérer une pile existante, déposez son fichier compose.yaml dans /opt/stacks/<nom>/.':
    'To manage an existing stack, place its compose.yaml file in /opt/stacks/<name>/.',
  'Configurez le compte administrateur à la première connexion (assistant de démarrage Jellyfin).':
    'Configure the administrator account on first login (Jellyfin startup wizard).',
  'Déposez vos médias dans /opt/jellyfin/media (monté sur /media dans le conteneur).':
    'Place your media in /opt/jellyfin/media (mounted at /media in the container).',
  'Données persistantes : /opt/jellyfin/config et /opt/jellyfin/cache.':
    'Persistent data: /opt/jellyfin/config and /opt/jellyfin/cache.',
  'Données persistantes : /opt/n8n/n8n_data (workflows, identifiants chiffrés, base SQLite).':
    'Persistent data: /opt/n8n/n8n_data (workflows, encrypted credentials, SQLite database).',
  'L’URL des webhooks est configurée automatiquement pour le domaine ou l’adresse IP choisie.':
    'The webhooks URL is configured automatically for the selected domain or IP address.',
  'Conteneur en cours d’exécution': 'Container running',
  'API de santé (/health)': 'Health API (/health)',
  'API de santé (/healthz)': 'Health API (/healthz)',
  'Interface web': 'Web interface'
}

// Field labels are also merged into the dictionary and used to translate the generic
// validation messages produced by src/shared/validators (exact key lookup).
Object.assign(catalogData, fieldLabels)

for (const [fr, en] of Object.entries(fieldLabels)) {
  catalogData[`${fr} est requis.`] = `${en} is required.`
  catalogData[`${fr} est trop long.`] = `${en} is too long.`
  catalogData[`${fr} contient des caractères interdits.`] = `${en} contains forbidden characters.`
  catalogData[`${fr} doit être un nombre.`] = `${en} must be a number.`
  catalogData[`${fr} doit être un nombre entier.`] = `${en} must be a whole number.`
  catalogData[`${fr} ne doit pas contenir d’espace.`] = `${en} must not contain spaces.`
  if (/Port( |$)/.test(fr)) {
    catalogData[`${fr} doit être au moins 1.`] = `${en} must be at least 1.`
    catalogData[`${fr} doit être au plus 65535.`] = `${en} must be at most 65535.`
  }
}

export default catalogData
