# Installateurs NX-UTILITAIRE

Chaque module de ce dossier implémente l’interface commune `InstallerModule`
(`src/shared/interfaces/installer.ts`) :

| Méthode | Rôle |
|---|---|
| `getAvailableVersions()` | Versions réelles (API GitHub officielle, dépôts, ou images Docker). |
| `validateRequirements(ctx)` | Vérifications avant installation (OS, RAM, disque, ports, SSH, valeurs). |
| `generatePlan(ctx)` | Étapes bash + vérifications + informations de résultat. |
| `getStatus(ctx)` | État réel du service sur le VPS. |
| `verifyInstallation(ctx)` | Vérification après installation. |
| `update(ctx)` | Étapes de mise à jour (Adminer, phpMyAdmin, Wings) ; les piles Docker Compose utilisent la mise à jour générique (`docker compose pull` puis recréation des conteneurs). |
| `uninstall(ctx)` | Désinstallation (piles Docker Compose et services natifs pris en charge : Apache, Caddy, Nginx, Redis, Adminer, phpMyAdmin, WireGuard, Wings, Pterodactyl Panel). |
| `rollback(ctx)` | Retour arrière (si pris en charge). |

Les méthodes non prises en charge sont absentes : l’interface affiche alors une mise à jour ou une désinstallation manuelle.

## Modules réels

| Dossier | Logiciel | Méthode | Notes |
|---|---|---|---|
| `docker` | Docker + Docker Compose | Dépôt officiel Docker (`get.docker.com`) | Ubuntu, Debian, dérivés ; systemd. |
| `mariadb` | MariaDB | Paquet de la distribution | Base et utilisateur dédiés, écoute locale par défaut. |
| `mysql` | MySQL | Paquet `mysql-server` Ubuntu ou dépôt officiel Oracle MySQL 8.4 LTS sur Debian | Compte root en `auth_socket`, base et utilisateur dédiés en option. |
| `postgresql` | PostgreSQL | Paquets `postgresql` / `postgresql-server` de la distribution | Rôle et base créés via `psql`, écoute locale par défaut, option `listen_addresses = '*'` + `pg_hba.conf` scram-sha-256. |
| `redis` | Redis | Paquet de la distribution | Écoute locale, mot de passe facultatif. |
| `nginx` | Nginx | Paquet de la distribution | Hôte virtuel par domaine, Certbot facultatif. |
| `phpmyadmin` | phpMyAdmin | Archive officielle `files.phpmyadmin.net` | Version vérifiée (`5.x.y`), Nginx + PHP-FPM, HTTPS facultatif. |
| `adminer` | Adminer | Release GitHub officielle `vrana/adminer` | Fichier PHP unique (`adminer-x.y.z.php`), Nginx + PHP-FPM, HTTP Basic, HTTPS facultatif (domaine + port 80). |
| `pterodactyl` | Pterodactyl Panel | Release GitHub `pterodactyl/panel` | PHP 8.3 (dépôts de la distribution ou Sury sur Debian / Ubuntu 22.04 / 26.04), MariaDB, Redis, Nginx, worker `pteroq`, cron, compte admin via `p:user:make` ; la désinstallation retire le panel, `pteroq`, le cron, le site Nginx et le certificat éventuel, en conservant la base `panel` et les services partagés. |
| `wings` | Pterodactyl Wings | Release GitHub `pterodactyl/wings` | Binaire officiel (`wings_linux_amd64/arm64`), `wings version`, `wings configure` avec une clé Application API du panel (droits lecture et écriture sur Nodes, ou jeton « Generate Token » du nœud). |
| `featherpanel` | FeatherPanel | Docker Compose officiel (`By hand`, branche `main`) | `docker-compose.yml` officiel + `.env` documenté (droits 600), port 4831 ; domaine facultatif : Nginx (modèle officiel) + Certbot ; premier compte inscrit = administrateur ; la désinstallation retire aussi la configuration Nginx. |
| `nginx-proxy-manager` | Nginx Proxy Manager | Docker Compose (`jc21/nginx-proxy-manager`) | Ports 80/443/81, volumes persistants, compte administrateur créé au démarrage (`INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD`) — l’image récente n’a plus de compte par défaut. |
| `traefik` | Traefik | Docker Compose (`traefik:v3.8`) | Provider Docker `exposedbydefault=false`, ports 80/443/8080, tableau de bord et API en HTTP Basic (hachage apr1 généré par `openssl passwd`). |
| `caddy` | Caddy | Dépôt APT officiel Cloudsmith + `apt install caddy` | Caddyfile : site statique ou `reverse_proxy`, HTTPS automatique avec domaine, e-mail ACME facultatif. |
| `apache` | Apache | Paquet `apache2` Ubuntu / Debian | Hôte virtuel dédié `nx-apache` (racine `/srv/nx-apache`, site `000-default` désactivé), port 80 ou personnalisé (`ports.conf`). |
| `portainer` | Portainer CE | Docker Compose (`portainer/portainer-ce`) | Port 9443 HTTPS. |
| `watchtower` | Watchtower | Docker Compose (`nickfedor/watchtower:latest`) | Fork maintenu (containrrr archivé en décembre 2025), mode opt-in `WATCHTOWER_LABEL_ENABLE=true`, `WATCHTOWER_CLEANUP=true`, planification cron validée. |
| `dockge` | Dockge | Docker Compose (`louislam/dockge:1`) | Port 5001, socket Docker, données `/opt/dockge/data`, piles dans `/opt/stacks` (conservées à la désinstallation). |
| `uptime-kuma` | Uptime Kuma | Docker Compose (`louislam/uptime-kuma`) | Port 3001. |
| `grafana` | Grafana | Docker Compose (`grafana/grafana-oss`) | Compte admin, port 3000. |
| `prometheus` | Prometheus | Docker Compose (`prom/prometheus`) | Port 9090, configuration de base. |
| `netdata` | Netdata | Docker Compose (`netdata/netdata:stable`) | Exemple officiel : `network_mode: host`, `NETDATA_LISTENER_PORT`, volumes nommés, API `/api/v1/info`. |
| `beszel` | Beszel | Docker Compose (`henrygd/beszel:latest`) | Hub seul (port 8090, `./beszel_data`) ; l’agent est ajouté depuis l’interface (clé et jeton générés par le hub). |
| `nextcloud` | Nextcloud | Docker Compose (`nextcloud:apache`, `mariadb:lts`, `redis:alpine`, cron `/cron.sh`) | `NEXTCLOUD_TRUSTED_DOMAINS` (IP du VPS + domaine), compte admin au premier démarrage, attente de `status.php` (`installed: true`). |
| `vaultwarden` | Vaultwarden | Docker Compose (`vaultwarden/server:latest`) | Écoute `127.0.0.1` uniquement, `DOMAIN` et `SIGNUPS_ALLOWED` officiels, endpoint `/alive` ; accès par sous-domaine avec Nginx et Let’s Encrypt facultatif, ou accès local avec `public_url` pour un reverse proxy externe. |
| `wireguard` | WireGuard | Paquets `wireguard` + `wireguard-tools` | Clé serveur générée par `wg genkey` (0600), `wg0.conf` avec la clé publique du client, NAT iptables et `ip_forward` optionnels. |
| `cloudflare-tunnel` | Cloudflare Tunnel | Docker Compose (`cloudflare/cloudflared:latest`) | `tunnel --no-autoupdate run`, `TUNNEL_TOKEN` par fichier `.env` (0600), `network_mode: host`, attente de « Registered tunnel connection ». |
| `silo` | Silo (stockage S3) | Docker Compose (`docker.io/pgsty/silo`, release épinglée) | Fork maintenu de MinIO : API S3 9000, console 9001, `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`, santé `/minio/health/live`. |
| `gitea` | Gitea | Docker Compose (`docker.gitea.com/gitea:latest`) | `/data` attribué à 1000:1000, ports web 3000 et SSH Git 2222, `/api/healthz`. |
| `gitlab` | GitLab | Docker Compose (`gitlab/gitlab-ce:latest`) | `GITLAB_ROOT_PASSWORD`, `external_url` et port SSH dans `GITLAB_OMNIBUS_CONFIG`, ports 8929/2424 (mappage HTTP port:port, NGINX interne écoute sur le port de `external_url`), attente de la page de connexion `/users/sign_in` (premier démarrage jusqu’à 15 minutes sur 2 cœurs, image d’environ 5 Go). |
| `jellyfin` | Jellyfin | Docker Compose (`jellyfin/jellyfin:latest`) | Port 8096, configuration, cache et médias dans `/opt/jellyfin`, santé `/health`. |
| `n8n` | n8n | Docker Compose (`docker.n8n.io/n8nio/n8n:latest`) | Port 5678, données `/opt/n8n/n8n_data`, `N8N_HOST`, `N8N_PROTOCOL`, `N8N_SECURE_COOKIE` et `WEBHOOK_URL` adaptés à l’accès, santé `/healthz`. |

## Sécurité des scripts

- Les valeurs saisies ne sont **jamais** concaténées dans les scripts.
- Elles sont validées (listes blanches) puis transmises par un fichier
  d’environnement `0600` (`NX_*`) supprimé à la fin de l’étape.
- Les secrets sont chiffrés au repos (DPAPI Windows) et masqués dans les journaux.
- Les tests (`tests/installers.test.ts`) vérifient qu’aucun secret n’apparaît
  dans les scripts et que chaque script passe `bash -n`.

## Ajouter un installateur

1. Créer `installers/<nom>/index.ts` qui exporte un `InstallerModule`.
2. L’enregistrer dans `src/main/deployment/registry.ts`.
3. Passer l’entrée du catalogue à `status: 'available'` avec `installerId`.
4. Ajouter les tests d’exemple dans `tests/installers.test.ts`.
