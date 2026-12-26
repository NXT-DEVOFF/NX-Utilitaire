<p align="center">
  <img src="assets/banner.png" alt="NX-UTILITAIRE — Your VPS over SSH. Your services deployed." width="100%">
</p>

# NX-UTILITAIRE

**All your VPS deployments, in one tool.**

Windows application (Electron + React + TypeScript) to administer VPS servers over SSH
and run real, automated installations: Docker, Docker Compose,
Pterodactyl Panel, Pterodactyl Wings, FeatherPanel, Nginx, Nginx Proxy Manager,
Traefik, Caddy, Apache, phpMyAdmin, Adminer, MariaDB, MySQL, PostgreSQL, Redis,
Portainer, Watchtower, Dockge, Uptime Kuma, Grafana, Prometheus, Netdata, Beszel, Nextcloud,
Vaultwarden, WireGuard, Cloudflare Tunnel, Silo (S3 storage), Gitea, GitLab, Jellyfin, n8n
(33 real modules).

- French and English interface, sober dark theme by default (neutral surfaces, light-gray accent) and light theme.
- Publisher: **NX**.
- Version: 1.2.0.
- License: proprietary project, all rights reserved.

## Executables (after build)

After building (`npm run dist`):

- `release/NX-UTILITAIRE-Setup.exe` — Windows installer (Desktop and
  Start menu shortcuts, uninstall, data kept across updates).
- `release/NX-UTILITAIRE-Portable.exe` — portable version.

Both builds check for updates on the official GitHub releases. The installed version
updates itself through `electron-updater` (silent installer on exit or restart); the
portable version downloads the new `NX-UTILITAIRE-Portable.exe`, verifies its SHA-256
fingerprint and replaces itself on exit (its folder must be writable).

## Continuous integration

The GitHub Actions workflow `.github/workflows/ci.yml` runs `npm run typecheck` and
`npm test` on every push to `main` and on every pull request to `main`.

On a `v*` tag, it rebuilds `NX-UTILITAIRE-Setup.exe` and `NX-UTILITAIRE-Portable.exe`
(unsigned builds), attaches them to the GitHub release for the tag with
`scripts/release-github.mjs`, and updates the size and SHA-256 fingerprint table in its
release notes. The script also attaches `latest.yml` and
`NX-UTILITAIRE-Setup.exe.blockmap` (checked against the Setup version and SHA-512)
so that automatic updates can read the release. If the release does not exist yet, it is created as a draft and then
published once the files are attached; an existing draft for the tag is published the
same way. Re-running the workflow on a tag replaces the attached files and updates
their fingerprints in the notes.

## Quick start (development)

Requirements: Windows 10/11 x64, Node.js 20 or newer, npm.

```bash
npm install
npm run dev          # starts the application in development mode
npm run typecheck    # checks TypeScript (main + renderer)
npm test             # Vitest unit tests
npm run test:visual  # builds, then runs the visual test (English + light theme, screenshots in tests/.tmp/visual)
npm run build        # compiles main, preload and renderer into out/
npm run dist         # builds the installer and portable version (release/)
npm run icons        # regenerates resources/icon.ico, resources/icon.png and assets/logo.svg
npm run brand        # regenerates assets/logo.png and assets/banner.png from the SVG files (Chrome or Edge required)
```

## Usage

1. **VPS**: add a server (IP address or hostname, port, user,
   password or private SSH key). Test the connection. On the first connection,
   the host fingerprint is remembered; any change is reported.
2. **Catalog**: choose an available software package, select one or more
   VPS servers, the version, the domain and the settings. The wizard checks the
   server compatibility (OS, RAM, disk, ports) before starting.
3. **Installations**: follow the logs in real time, pause,
   resume or cancel. The result (URL, services, non-secret credentials)
   is displayed at the end. If a Docker Compose stack fails, the partial
   stack (containers, volumes, `/opt` directory) is removed automatically.
4. **Services**: view the real status of services, check available updates and uninstall supported services (Docker Compose stacks and dedicated systemd services: Apache, Caddy, Nginx, Redis, Adminer, phpMyAdmin, WireGuard, Wings, Pterodactyl Panel). Databases and Docker Engine are still uninstalled manually.
5. **Domains**: check DNS, ports and TLS certificates; configure a scoped Cloudflare API token in **Settings** to create the VPS A record, generate the Nginx and SSL configuration for a domain, and renew its certificates.
6. **Backups**: manual backup of a VPS (archive + SQL dump), downloaded
   and verified with SHA-256, or scheduled backup (daily or every N hours).
7. **Monitoring**: regular checks of services, sites, certificates and backups,
   with notifications when a service is down, a site is unavailable, a certificate is close
   to expiry or a backup fails.
8. **Settings**: language, theme, notifications, simulation mode, SSH concurrency and
   application updates (check now, download progress, restart and install).

### Simulation mode

Simulation mode (enabled in the settings or at confirmation time)
generates the plan and simulates its execution without connecting to the VPS. It changes
nothing on the server.

## Security

- Secure Electron architecture: `contextIsolation`, isolated preload, renderer
  without Node access; only explicitly allowed IPC channels are exposed.
- Secrets encrypted with DPAPI (Electron `safeStorage`). Passwords and keys
  are never written to the logs (systematic masking).
- Entered values are never concatenated into shell commands:
  allow-list validation, then `NX_*` environment variables passed
  in a `0600` file deleted after each step.
- SSH host fingerprint verification (protection against man-in-the-middle interception).
- Scoped Cloudflare API token (`Zone:Read`, `DNS:Edit`) encrypted with DPAPI, never returned or logged; no Cloudflare account credentials are requested.
- No firewall rule is disabled automatically.

Details: [documentation/ARCHITECTURE.md](documentation/ARCHITECTURE.md).

## Supported software

| Software | Status | Notes |
|---|---|---|
| Docker | Available | Official repository `get.docker.com` |
| Docker Compose | Available | Official plugin |
| MariaDB | Available | Distribution package |
| MySQL | Available | Ubuntu `mysql-server` package or official Oracle MySQL 8.4 LTS repository on Debian |
| PostgreSQL | Available | Distribution packages; role and database created, local or remote listening (scram-sha-256) |
| Redis | Available | Distribution package |
| Nginx | Available | Virtual host + optional Let’s Encrypt |
| Nginx Proxy Manager | Available | Official Docker Compose |
| Traefik | Available | Official Docker Compose (`traefik:v3.8`), dashboard and API protected by HTTP Basic |
| Caddy | Available | Official Caddy APT repository; automatic HTTPS as soon as a domain is set |
| Apache | Available | Ubuntu / Debian `apache2` package |
| phpMyAdmin | Available | Official archive `files.phpmyadmin.net` |
| Adminer | Available | Official single PHP file `vrana/adminer`, Nginx + PHP-FPM, HTTP authentication, optional HTTPS |
| Pterodactyl Panel | Available | Official GitHub release `pterodactyl/panel` |
| Pterodactyl Wings | Available | Official binary and `wings configure` with a panel Application API key |
| FeatherPanel | Available | Official Docker Compose (main branch), port 4831; optional domain with Nginx (official template) and Let’s Encrypt HTTPS; first registered account = administrator |
| Portainer CE | Available | Official Docker Compose |
| Watchtower | Available | Image from the maintained fork `nickfedor/watchtower`; label-based opt-in mode, cleanup of old images |
| Dockge | Available | Official Docker Compose (`louislam/dockge:1`), port 5001, stacks stored in `/opt/stacks` and kept on uninstall |
| Uptime Kuma | Available | Official Docker Compose |
| Grafana | Available | Official Docker Compose |
| Prometheus | Available | Official Docker Compose |
| Netdata | Available | Official Docker Compose (`netdata/netdata:stable`) |
| Beszel | Available | Official Docker Compose hub (`henrygd/beszel`) |
| Nextcloud | Available | Official stack `nextcloud:apache` + MariaDB + Redis + cron |
| Vaultwarden | Available | `vaultwarden/server`: subdomain access with Nginx and optional Let’s Encrypt, or local 127.0.0.1 listening for an external HTTPS reverse proxy |
| WireGuard | Available | `wireguard-tools`, wg0 interface via wg-quick, client public key supplied |
| Cloudflare Tunnel | Available | `cloudflare/cloudflared` with a tunnel token (outbound connection only) |
| Silo (S3 storage) | Available | `docker.io/pgsty/silo`: maintained community fork of MinIO (MinIO Community is no longer distributed) |
| Gitea | Available | `docker.gitea.com/gitea:latest`, SQLite database |
| GitLab | Available | `gitlab/gitlab-ce:latest` (4 GB RAM minimum, 8 GB recommended, 10 GB disk; first start up to 15 minutes) |
| Jellyfin | Available | Official Docker Compose (`jellyfin/jellyfin:latest`), port 8096, configuration, cache and media in `/opt/jellyfin` |
| n8n | Available | Official Docker Compose (`docker.n8n.io/n8nio/n8n:latest`), port 5678, persistent data in `/opt/n8n/n8n_data`, public URL configured for IP or domain access |

**Replacing MinIO with Silo:** MinIO Community is no longer distributed (GitHub repository archived, Docker images removed). The catalog offers **Silo (S3 storage)** instead, a community fork maintained by PGSTY that keeps the S3 API, the web console and the `MINIO_*` variables.

OS compatibility: the modules use APT or DNF with systemd. Ubuntu, Debian and their derivatives (Linux Mint, Pop!_OS, elementary OS, Zorin OS, LMDE), AlmaLinux, Rocky Linux, RHEL, CentOS, Oracle Linux and Fedora are supported. Pterodactyl supports Ubuntu 22.04 / 24.04 / 26.04 and Debian 11 to 13 (Debian 12+ for version 2.x); MySQL supports Ubuntu 22.04 / 24.04 / 26.04 and Debian 11 to 13. Distributions without APT or DNF (Arch Linux, Alpine, openSUSE, Kali…) are not supported.

All 33 catalog entries have a real installation module. One-click
updates are available for Adminer, phpMyAdmin, Wings, Pterodactyl Panel and 15 Docker Compose stacks;
the other services are still updated manually.

## Advanced features

These features are available in the application:

- Cloudflare API integration (scoped token only, never account credentials) — configure the token in **Settings**, then create or update the VPS A record from **Domains** (the “Cloudflare DNS” button).
- Pterodactyl / Wings node assistant — from the Pterodactyl Wings installation wizard (the “Create node in panel” button, with a single VPS selected): creates the location if needed, the node and the allocations through the panel Application API, generates the Wings configuration (ID, token, ports, allocations) and fills in the Wings wizard (panel address, node ID and Application API key for `wings configure`). The API key is never logged; when applied, it is stored encrypted with the installation secrets. The node token and configuration are hidden by default and never logged. See the dedicated section below.
- Automatic generation of Nginx and SSL configurations — from each domain (the “Nginx + SSL” button): reverse proxy to a local port on the VPS and optional Let’s Encrypt certificate.
- Certificate renewal from the application — from each domain (the “Renew certificate” button) with Certbot, then reloading Nginx.
- Regular monitoring — **Monitoring** page: status of services, sites, certificates and backups, alerts when a service is down, a site is unavailable, a certificate is near expiry or expired, or a backup fails, with notifications in the bell, toasts and Windows notifications. See the dedicated section below.

## Scheduled backups

From **Backups**, create a schedule for a VPS: daily at a chosen time or every N hours (1 to 168 h), with the same items as a manual backup. The application checks due schedules every minute while it is open (the workstation must stay on) and creates a normal backup: archive on the VPS, downloadable and verifiable with SHA-256. Each schedule shows the next run, the last result and any error. Automatic backups are not downloaded and no cron job is installed on the VPS. No automatic cleanup is done: delete old archives (the Delete button) so the VPS disk does not fill up.

## Regular monitoring

The **Monitoring** page regularly checks (every 5 minutes by default, interval adjustable from 1 to 1440 minutes):

- **Installed services**: real status over SSH (systemd or Docker Compose stack). A stopped service triggers an alert, a partially stopped service a warning; an unknown status triggers nothing.
- **Sites**: domains registered in **Domains** and domains of installed services (excluding simulations and uninstalled services). Each site is tested over HTTPS then HTTP; a status below 500 or a redirect counts as available. The probe runs from the workstation where the application is open.
- **TLS certificates**: verification of each site certificate on port 443. An alert is created if the certificate is expired, or if it expires within the configured number of days (14 days by default, adjustable from 1 to 90 days). An unverifiable certificate remains “unknown”.
- **Backups**: active schedules whose last run failed, and backups recorded as failed (corrupted download or failed SHA-256 verification). In addition to the regular check, a failed manual or scheduled backup notifies immediately (creation failure, corrupted download or failed SHA-256 verification).

Each alert is recorded in the notification center (bell in the top bar and **Monitoring** page), shown as a toast and sent as a Windows notification if the **Notifications** setting is enabled. An alert is not repeated on every check: a new notification is created only on a new failure or a change of alert. Recovery is recorded in the activity log. Monitoring works only while the application is open; no agent is installed on the VPS servers. The “Check now” and “Mark all as read” buttons and the settings (enable, interval, certificate threshold) are on the **Monitoring** page.

## Service updates

From **Services**, the “Check for updates” button queries the official sources
(GitHub, phpMyAdmin) and reports newer versions of services whose version is
numeric.

- **Adminer, phpMyAdmin, Pterodactyl Wings**: the “Update” button downloads the
official version, validates it and installs it without touching other services. The node
configuration and server data are kept for Wings; `config.inc.php` is kept for
phpMyAdmin. The service is checked after the operation and the new version is recorded.
- **Pterodactyl Panel**: the “Update” button first backs up the “panel” database, the
`.env` file and the panel files to `/var/backups/nx-utilitaire/pterodactyl-panel-<date>.tar.gz`
(root access only), then checks the official target version: `vX.Y.Z` format, newer version
than the installed one, and the version actually contained in the `config/app.php` archive.
  - Same major branch (1.x → 1.y or 2.x → 2.y): PHP/Composer prerequisites checked before
    maintenance, files replaced, Composer dependencies, migrations and seed, restart.
  - Upgrade 1.x → 2.x (installed version 1.12.0 minimum, otherwise the update is refused with a
    clear message): official “Upgrading From 1.x” procedure with a new directory
    `/var/www/pterodactyl-2.0`, copy of `.env`, Composer dependencies, migrations and seed, switching
    directories while keeping the old version in `/var/www/pterodactyl-1.x`, adding the Nginx
    `/assets/` block and restarting PHP-FPM and `pteroq`. If the migration fails before
    the switch, the database is restored from the backup and panel 1.x is brought back online.
  - After restart, the panel is checked: maintenance mode exited, services active (Nginx,
    PHP-FPM, MariaDB, Redis, pteroq), deployed version, cron present and web page served. The new
    version is recorded only if this check succeeds.
  - Rollback: if anything fails during preparation, migration or restart (including
    service, version and web access checks in the restart step), files and
    database are restored automatically from the backup, the modified Nginx configuration
    (`/assets/` block) is restored to its original state and the old version is brought back online.
    The “back online” message is shown only if files, database, version and web access
    are restored. If automatic restore or the final check fails, the backup
    remains available; restore the old version manually: `systemctl stop pteroq`,
    `mv /var/www/pterodactyl /var/www/pterodactyl-2.0`, `mv /var/www/pterodactyl-1.x /var/www/pterodactyl`,
    `mariadb -e "DROP DATABASE panel; CREATE DATABASE panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"`,
    `tar -xzf /var/backups/nx-utilitaire/pterodactyl-panel-<date>.tar.gz -O panel.sql | mariadb panel`, then
    `cd /var/www/pterodactyl && chown -R www-data:www-data . && runuser -u www-data -- php8.3 artisan up && systemctl restart php8.3-fpm pteroq.service`.
- **Eligible Docker Compose stacks** (Uptime Kuma, Grafana, Prometheus, Portainer, Traefik,
Watchtower, Dockge, Netdata, Beszel, Vaultwarden, Cloudflare Tunnel, Gitea, Nginx Proxy Manager,
Jellyfin, n8n): the
“Update image” button pulls the latest official images for the tags already present in the
Compose file, then recreates the containers. Volumes, data and
configuration files are not deleted; the update waits until all services in the
stack are running. Image tags are not changed (for example `traefik:v3.8`
or `uptime-kuma:1`) and version comparison does not apply to floating tags: the
button therefore remains available at all times.
- **Manual update**: databases (MariaDB, MySQL, PostgreSQL), system packages
(Apache, Nginx, Redis, Caddy, WireGuard, Docker), as well as Nextcloud, GitLab, FeatherPanel and
Silo (risky major version jump, downloaded Compose file or pinned version). System
services without a numeric version (`distro`, `official`) are updated with the
VPS package manager.

All operations are logged in the corresponding installation log and in the
audit log.

## Application updates

The application updates itself from the official GitHub releases of
`NXT-DEVOFF/NX-Utilitaire`. It checks automatically 10 seconds after launch, then every
6 hours, and from the **Check for updates** button in **Settings**. A newer stable release
is downloaded automatically. When the download is complete, a notification appears and
**Restart and install** becomes available in **Settings**; otherwise the update installs
automatically when the application closes.

- **Installed version (Setup / NSIS)**: `electron-updater` reads `latest.yml` and the
  Setup blockmap attached to the GitHub release, verifies the SHA-512 fingerprint during
  the download and runs the silent installer. Only published stable releases are used;
  drafts and pre-releases are ignored. User data, servers and settings are kept.
- **Portable version**: the application reads the latest GitHub release, downloads
  `NX-UTILITAIRE-Portable.exe` into its data folder and verifies its SHA-256 fingerprint
  (GitHub asset digest, or the fingerprint table in the release notes). A helper waits
  for the application to exit, replaces the portable executable with a backup rollback,
  then restarts it when **Restart and install** was clicked. The folder that contains
  `NX-UTILITAIRE-Portable.exe` must be writable; otherwise the application explains the
  problem and offers the GitHub releases page.
- The application is not signed with a code-signing certificate: integrity relies on
  HTTPS, the SHA-512 value in `latest.yml` (installed version) and the SHA-256 value
  published by GitHub (portable version).
- Automatic updates are available in packaged Windows builds only, not in development
  mode. Update logs are written to `updater.log` in the logs folder; downloads, installs
  and failures are recorded in the local audit log (`app.update.*`).

## Pterodactyl / Wings node assistant

In the Pterodactyl Wings installation wizard (Catalog, “Domain & settings” step),
the “Create node in panel” button opens a wizard that uses the official Pterodactyl
panel Application API:

- it reuses an existing location (first location, or short name if supplied) or creates it;
- it creates the node (name, FQDN, HTTP/HTTPS protocol, reverse proxy, memory, disk, API and
  SFTP ports);
- it creates the allocations (IPv4 address and ports, for example `25565-25575`);
- it retrieves the Wings configuration (node ID, UUID, token, ports, allocations), displays it and
  generates the `config.yml` file; the panel address, node ID and Application API key are
  copied into the Wings wizard.

Requirements: an Application API key created in the panel (Admin → Application API) with read
and write access to Nodes, Locations and Allocations (or the token from the “Generate Token”
button in the node Configuration tab). The key is
never logged. When you click “Use in the Wings assistant”, it is copied into the Wings form
and stored encrypted with the installation secrets so that `wings configure` can retrieve the
node configuration (the panel requires an Application API key for this request, not the node
token). The node token is a secret used by Wings at runtime, hidden by default in the
interface (including in the configuration YAML; the reveal button shows it so you can copy the
token or the full configuration) and never written to the logs or audit log. The wizard never
deletes any node; it does not replace the Wings installation. It requires a single selected VPS:
each Wings VPS must have its own node and its own key.

## Project structure

```
src/main/        main process (SSH, deployment, security, database, IPC…)
src/preload/     secure window.nx bridge
src/renderer/    React + Tailwind interface
src/shared/      types, interfaces, validators, catalog
installers/      real installation modules (32 folders; docker/ exports Docker and Docker Compose)
scripts/         icon generation, smoke tests for the packaged interface
resources/       application icons
assets/          logo and banner (SVG + PNG)
documentation/   architecture
tests/           Vitest tests
```

## Tests

`npm test` runs the Vitest tests: validators and shell escaping, secret masking,
catalog/registry consistency, plans for all installers
(valid parameters, `bash -n` syntax, no secrets in the scripts),
uninstall steps, final checks, the Dockge, Jellyfin and n8n modules (included in the 33 modules
and 15 one-click Docker Compose updates), Pterodactyl, Wings,
phpMyAdmin, Nginx Proxy Manager, MySQL, Redis and the 15 new services (PostgreSQL,
Adminer, Traefik, Caddy, Apache, Watchtower, Netdata, Beszel, Nextcloud, Vaultwarden,
WireGuard, Cloudflare Tunnel, Silo, Gitea, GitLab), port and VPS metric
analysis, SSH (password, key, host fingerprint, errors), official versions and
updates, backup script, deployment engine (full simulation,
recovery on startup, cancellation, real resume in simulation, state rules),
settings, domains, backups (creation, rejection of an invalid remote response,
download with SHA-256 check, remote and local verification, deletion,
schedules: validation, next-run calculation, due-run execution,
failure recording, manual run, cleanup on VPS deletion, failure notifications),
regular monitoring (stopped or partially running services, unavailable sites, certificates close
to expiry or expired, failed backups, deduplication, recovery, reading
notifications, settings and interval, local HTTP probe),
Pterodactyl / Wings node assistant (creating the location, node, allocations and
Wings configuration, validation, API errors without leaking the key, YAML)
and service management (status, actions, uninstalling a Docker stack and a native
systemd service, update checking, automatic rollback of Pterodactyl updates
when migration or restart fails) with simulated SSH. Application updates are covered too:
electron-updater event flow and error messages for the installed build, and GitHub release
selection, SHA-256 verification, automatic install on exit, restart, checksum rejection
and read-only folder handling for the portable build.

The simple visual test (`npm run test:visual`, or `node scripts/visual-test.mjs` after
`npm run build`) runs the built interface in Electron with a fake `window.nx` API. It
switches the application to English and the light theme from **Settings**, visits every
page and opens the notification panel, saves one screenshot per page in
`tests/.tmp/visual`, and fails on console errors, leftover French text or WCAG text-contrast
issues. Files: `scripts/visual-test.mjs`, `tests/visual/main.cjs` and
`tests/visual/preload.cjs`. It never contacts a VPS and leaves user data untouched.

Smoke tests for the packaged Windows executable (optional, temporary profile,
no VPS contacted): `node scripts/smoke-ui.mjs` (dashboard, update channel
status + real list of available software) and `node scripts/smoke-wizard.mjs`
(opening the installation wizard). They require `release/win-unpacked` (from
`npm run dist`).

## Verify on a real VPS

The unit tests never connect to any server. Ten real integration tests are
provided: `tests/live-vps.test.ts`, `tests/live-vps-extra.test.ts`,
`tests/live-vps-services.test.ts`, `tests/live-pterodactyl-domain.test.ts`,
`tests/live-pterodactyl-update.test.ts`, `tests/live-pterodactyl-update-failures.test.ts`,
`tests/live-vaultwarden-domain.test.ts`, `tests/live-cloudflare-dns.test.ts`,
`tests/live-vps-new-services.test.ts` and `tests/live-new-services-domain.test.ts`. They are
skipped by default. They use the real application code (SSH, SFTP, deployment
engine, installers, services, backups) and really install software
on the target server. Use a Debian 12 test VPS with a root account
using a password and run the first three files one after another (not in parallel):

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  npx vitest run tests/live-vps.test.ts
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  npx vitest run tests/live-vps-extra.test.ts
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  npx vitest run tests/live-vps-services.test.ts
```

The first test checks the SSH connection, OS detection, the real installation of
Docker, Uptime Kuma (Docker Compose, web interface, restart, uninstall),
Redis (Debian repositories, systemd, stop, restart and uninstall), MariaDB (SQL
database and user created) and FeatherPanel in direct IP access mode (official
Compose, waiting for startup, full uninstall).

The second test checks that the real MySQL and Pterodactyl preflight accepts Debian 12,
the real installation of Portainer CE (HTTPS 9443),
Grafana (health and administrator login), Prometheus, Nginx Proxy Manager
(administrator account created on startup, API), phpMyAdmin without SSL (Nginx,
PHP-FPM, HTTP authentication) and Nginx, then the uninstallation of the Docker stacks,
phpMyAdmin and Nginx through the application’s real flow.
It also creates a real backup (configurations and SQL dump), verifies it,
downloads it over SFTP with SHA-256 verification and deletes it.

The third test installs, verifies and removes the 15 services added to the catalog:
PostgreSQL (role and database created, SQL connection, local listening), Apache (custom
port), Caddy (official APT repository, static site), Adminer (HTTP Basic,
PHP page, phpMyAdmin intact), Traefik v3.8 (dashboard and API protected,
401 without credentials), Watchtower (`nickfedor` fork, opt-in mode), Netdata
(`/api/v1/info`), Beszel (hub, `/api/health`), Vaultwarden (listening on `127.0.0.1`,
`/alive`), Silo (S3 health, anonymous refusal, signed S3 request, console), Gitea
(`/api/healthz`, Git SSH port), WireGuard (`wg0` interface, peer, 600 permissions,
NAT), Cloudflare Tunnel (invalid token refused without logging the token),
Nextcloud (apache + MariaDB + Redis + cron stack, `installed: true`) and GitLab CE
(`/users/sign_in` login page, initial root account, ports 8929/2424). Docker stacks are
uninstalled through the application’s real flow; Apache, Caddy, Adminer and WireGuard
are uninstalled through the same flow; PostgreSQL (database) remains for manual cleanup.

The Docker stacks (Uptime Kuma, FeatherPanel, Portainer, Grafana, Prometheus, Nginx
Proxy Manager, Traefik, Watchtower, Netdata, Beszel, Vaultwarden, Silo, Gitea,
Nextcloud, GitLab), Redis, phpMyAdmin and Nginx are uninstalled at the end, even if
a failure occurs after their installation; Docker, MariaDB (with the `nx_test_db` test
database), PHP-FPM and PostgreSQL (database) remain installed on the test server.

The fourth test, `tests/live-pterodactyl-domain.test.ts`, checks the real installation
of Pterodactyl in domain + HTTPS mode on a disposable Ubuntu 22.04 / 24.04 / 26.04 or Debian 12 / 13 target. The
target must have root SSH access by password, ports 80 and 443 reachable
from the Internet and a public domain pointing to it. At the end, the test uninstalls
Pterodactyl from Services and verifies that the panel, worker, cron, Nginx site and
certificate are removed, while keeping MariaDB, Redis, PHP-FPM, Nginx and the “panel”
database. It checks the real Let’s Encrypt
certificate, external HTTPS access and automatic renewal
with `certbot renew --dry-run`. Set `NX_LIVE_DOMAIN` (otherwise the target’s IPv4
address is used via `sslip.io`, for example `203-0-113-10.sslip.io`) and optionally
`NX_PTERO_VERSION` (`v2.0.0` by default, for example `v1.15.3`):

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_VERSION=v2.0.0 \
  npx vitest run tests/live-pterodactyl-domain.test.ts
```

Let’s Encrypt is limited to 5 certificates per week for the same exact name: with the default
`sslip.io` domain, reuse the target or set another `NX_LIVE_DOMAIN` if the
test is run several times. Certbot adds a random delay of up to
8 minutes in non-interactive mode: the test can last up to about 12 minutes. It
also verifies that the `certbot.timer` timer is enabled and active; the target must therefore
be a real Linux system (systemd services must be able to start, without
`policy-rc.d` blocking them).

The fifth test, `tests/live-vaultwarden-domain.test.ts`, checks the real installation
of Vaultwarden in subdomain + HTTPS mode on a disposable Debian 12 / 13 or
Ubuntu 22.04 / 24.04 / 26.04 target. It checks the container (local listening only),
the `/alive` endpoint, external HTTPS access, the Let’s Encrypt certificate and the
`certbot.timer` timer, then uninstalls Vaultwarden from Services and verifies that the container,
files, Nginx site and certificate are removed (Nginx, Docker and Certbot
remain). Set `NX_LIVE_DOMAIN` (otherwise `vault.<ip-with-dashes>.sslip.io` for an IPv4
target):

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  NX_LIVE_DOMAIN=vault.example.com npx vitest run tests/live-vaultwarden-domain.test.ts
```

The sixth test, `tests/live-cloudflare-dns.test.ts`, validates the Cloudflare
integration against the real API with a scoped token (`Zone:Read`, `DNS:Edit`) and a
test zone. It requires `NX_CLOUDFLARE_TOKEN` and `NX_CLOUDFLARE_DOMAIN` in addition to the
target variables; use a dedicated test subdomain (for example `nx-test.example.com`), because the
test creates, modifies and then deletes the A/CNAME records for that exact name. It checks
invalid token refusal, token encryption, creation of the A record
pointing to the VPS IPv4 address (without proxy), public DNS resolution, updating a
derived record, refusal of an existing CNAME and final cleanup:

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='password' \
  NX_CLOUDFLARE_TOKEN='api-token' NX_CLOUDFLARE_DOMAIN=nx-test.example.com \
  npx vitest run tests/live-cloudflare-dns.test.ts
```

The seventh test, `tests/live-pterodactyl-update.test.ts`, checks the one-click update of
Pterodactyl Panel on a disposable target. It first installs version 1.x (`v1.15.3` by default,
changeable with `NX_PTERO_UPDATE_FROM`) in HTTP domain mode, removes the Nginx `/assets/` block to
reproduce an earlier installation, then runs the update from Services to the latest
stable version (`v2.x`). It checks the backup (SQL dump, `.env` and files in
`/var/backups/nx-utilitaire`), keeping `.env` and data, the
`/var/www/pterodactyl-1.x` copy, the Nginx `/assets/` block, the restarted services (including `pteroq`), the
detected version, external HTTP access and the `/assets/` files, then uninstalls the panel and
deletes the test backup. It uses the `<ip-with-dashes>.sslip.io` domain by default:

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_UPDATE_FROM=v1.15.3 \
  npx vitest run tests/live-pterodactyl-update.test.ts
```

The eighth test, `tests/live-pterodactyl-update-failures.test.ts`, checks real Pterodactyl
update failures on a disposable target. It installs Pterodactyl 1.x in HTTP domain mode,
then causes two failures:

- a migration failure (an SQL trigger refuses any insert into the `migrations` table): the
  update must fail, automatically restore the 1.x database and files from the
  backup, keep the recorded 1.x version and bring the panel back online;
- a restart failure (the `pteroq` unit temporarily broken with `ExecStartPre=/bin/false`,
  and the Nginx `/assets/` block removed beforehand to verify its restoration): after migration
  and directory switching, the restart step must detect the failure, automatically restore
  the 1.x files and database as well as the original Nginx configuration,
  keep the recorded version; the test checks that the old panel already responds over HTTP and
  that `artisan` works despite the `pteroq` unit still being broken, then repairs the unit and rechecks
  panel 1.x.

It also checks the full backup left by each attempt, then uninstalls the panel
and cleans up test backups:

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_UPDATE_FROM=v1.15.3 \
  npx vitest run tests/live-pterodactyl-update-failures.test.ts
```

The Pterodactyl tests (installation and updates) use `<ip-with-dashes>.sslip.io` and the
Vaultwarden test uses `vault.<ip-with-dashes>.sslip.io`; set different `NX_LIVE_DOMAIN` values if you
re-run them often on the same target.

The ninth test, `tests/live-vps-new-services.test.ts`, checks Dockge, Jellyfin and n8n in
direct IP access mode on a disposable Debian 12 / 13, Ubuntu 22.04 / 24.04 / 26.04,
AlmaLinux, Rocky Linux or Fedora target.
For each service it installs the official Docker Compose stack, checks the container, image,
port binding on `0.0.0.0`, persistent folders, health endpoint and web page, the final checks,
Dockge’s Docker socket and `/opt/stacks` folder, and n8n variables (including `WEBHOOK_URL`
with the exposed port). It then uninstalls each stack through Services and checks that the
container, files and port are removed; Dockge keeps `/opt/stacks`. Docker is installed by the
first deployment if it is missing:

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  npx vitest run tests/live-vps-new-services.test.ts
```

The tenth test, `tests/live-new-services-domain.test.ts`, checks the same three services
behind Nginx in domain access mode on the same supported targets, with HTTPS Let’s Encrypt
enabled by default. Ports 80
and 443 must be reachable from the Internet and the domains must resolve publicly to the
target. Set `NX_LIVE_DOMAIN` to a base domain (`dockge.<base>`, `jellyfin.<base>` and
`n8n.<base>` are used), or set exact names with `NX_LIVE_DOMAIN_DOCKGE`,
`NX_LIVE_DOMAIN_JELLYFIN` and `NX_LIVE_DOMAIN_N8N`. With an IPv4 target and no variable,
the test uses `dockge.<ip-with-dashes>.sslip.io`, `jellyfin.<ip-with-dashes>.sslip.io` and
`n8n.<ip-with-dashes>.sslip.io`. Set `NX_LIVE_SSL=false` for an HTTP-only run without
certificates; `NX_LIVE_SSL_EMAIL` changes the Let’s Encrypt e-mail. The test checks DNS
resolution, preflight validation (invalid domain and empty e-mail refused), local
listening on `127.0.0.1` only, the Nginx virtual host, local and external domain access,
the certificate and `certbot.timer`, n8n public URL variables and Dockge `/opt/stacks`
preservation. It then uninstalls each service from Services and verifies that the stack,
files, port, Nginx site and certificate are removed while Nginx and Docker remain:

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='password' \
  NX_LIVE_DOMAIN=lab.example.com npx vitest run tests/live-new-services-domain.test.ts
```

Run the two new test files one after another, not in parallel on the same target. Use
different domains for repeated HTTPS runs to stay within Let’s Encrypt limits.

To validate a real installation manually:

1. Use a test VPS running Ubuntu 22.04 / 24.04 / 26.04 or Debian 12 / 13 with SSH access.
2. Add it in the application and test the connection.
3. Install Docker first, then for example Nginx Proxy Manager or Pterodactyl.
4. Check the final URL and the services shown in the result.

## Local data

- Database: `%APPDATA%/nx-utilitaire/nx-utilitaire.sqlite`
- Logs: `%APPDATA%/nx-utilitaire/logs/`
- Backups: `Documents/NX-Utilitaire/Backups/`

Uninstalling keeps this data; updating also keeps it.
