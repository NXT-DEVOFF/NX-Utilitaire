<p align="center">
  <img src="assets/banner.png" alt="NX-UTILITAIRE — Vos VPS en SSH. Vos services déployés." width="100%">
</p>

# NX-UTILITAIRE

**Tous vos déploiements VPS, dans un seul outil.**

Application Windows (Electron + React + TypeScript) pour administrer des VPS en SSH
et exécuter des installations réelles et automatisées : Docker, Docker Compose,
Pterodactyl Panel, Pterodactyl Wings, FeatherPanel, Nginx, Nginx Proxy Manager,
Traefik, Caddy, Apache, phpMyAdmin, Adminer, MariaDB, MySQL, PostgreSQL, Redis,
Portainer, Watchtower, Uptime Kuma, Grafana, Prometheus, Netdata, Beszel, Nextcloud,
Vaultwarden, WireGuard, Cloudflare Tunnel, Silo (stockage S3), Gitea, GitLab
(30 modules réels).

- Interface française, thème noir sobre (surfaces neutres, accent gris clair).
- Éditeur : **NX**.
- Version : 1.0.0.
- Licence : projet propriétaire, tous droits réservés.

## Exécutables (après compilation)

Après compilation (`npm run dist`) :

- `release/NX-UTILITAIRE-Setup.exe` — installateur Windows (raccourcis Bureau et
  menu Démarrer, désinstallation, conservation des données lors des mises à jour).
- `release/NX-UTILITAIRE-Portable.exe` — version portable.

## Intégration continue

Le workflow GitHub Actions `.github/workflows/ci.yml` lance `npm run typecheck` et
`npm test` à chaque push sur `main` et à chaque pull request vers `main`.

Sur un tag `v*`, il reconstruit `NX-UTILITAIRE-Setup.exe` et `NX-UTILITAIRE-Portable.exe`
(versions non signées), les joint à la release GitHub du tag avec
`scripts/release-github.mjs` et met à jour dans ses notes le tableau des tailles et
empreintes SHA-256. Si la release n’existe pas encore, elle est créée en brouillon puis
publiée une fois les fichiers joints ; un brouillon existant pour le tag est publié de
la même façon. Relancer le workflow sur un tag remplace les fichiers joints et
actualise leurs empreintes dans les notes.

## Démarrage rapide (développement)

Prérequis : Windows 10/11 x64, Node.js 20 ou plus récent, npm.

```bash
npm install
npm run dev          # lance l'application en mode développement
npm run typecheck    # vérifie TypeScript (main + renderer)
npm test             # tests unitaires Vitest
npm run build        # compile main, preload et renderer dans out/
npm run dist         # construit l'installateur et la version portable (release/)
npm run icons        # régénère resources/icon.ico, resources/icon.png et assets/logo.svg
npm run brand        # régénère assets/logo.png et assets/banner.png depuis les SVG (Chrome ou Edge requis)
```

## Utilisation

1. **VPS** : ajoutez un serveur (adresse IP ou nom d’hôte, port, utilisateur,
   mot de passe ou clé SSH privée). Testez la connexion. À la première connexion,
   l’empreinte de l’hôte est mémorisée ; tout changement est signalé.
2. **Catalogue** : choisissez un logiciel disponible, sélectionnez un ou plusieurs
   VPS, la version, le domaine et les paramètres. L’assistant vérifie la
   compatibilité du serveur (OS, RAM, disque, ports) avant de lancer.
3. **Installations** : suivez les journaux en temps réel, mettez en pause,
   reprenez ou annulez. Le résultat (URL, services, identifiants non secrets)
   est affiché à la fin. En cas d’échec d’une pile Docker Compose, la pile
   partielle (conteneurs, volumes, répertoire `/opt`) est supprimée automatiquement.
4. **Services** : consultez l’état réel des services, vérifiez les mises à jour disponibles et désinstallez les services pris en charge (piles Docker Compose et services systemd dédiés : Apache, Caddy, Nginx, Redis, Adminer, phpMyAdmin, WireGuard, Wings, Pterodactyl Panel). Les bases de données et Docker Engine restent en désinstallation manuelle.
5. **Domaines** : vérifiez DNS, ports et certificats TLS ; configurez un jeton API Cloudflare à portées limitées dans **Paramètres** pour créer l’enregistrement A du VPS, générez la configuration Nginx et SSL d’un domaine, et renouvelez ses certificats.
6. **Sauvegardes** : sauvegarde manuelle d’un VPS (archive + dump SQL), téléchargée
   et vérifiée par SHA-256, ou sauvegarde planifiée (quotidienne ou toutes les N heures).
7. **Paramètres** : langue, thème, notifications, mode simulation, concurrence SSH.

### Mode simulation

Le mode simulation (activé dans les paramètres ou au moment de la confirmation)
génère le plan et simule son exécution sans se connecter au VPS. Il ne modifie
rien sur le serveur.

## Sécurité

- Architecture Electron sécurisée : `contextIsolation`, preload isolé, renderer
  sans accès Node ; seuls des canaux IPC explicitement autorisés sont exposés.
- Secrets chiffrés avec DPAPI (Electron `safeStorage`). Les mots de passe et clés
  ne sont jamais écrits dans les journaux (masquage systématique).
- Les valeurs saisies ne sont jamais concaténées dans les commandes shell :
  validation en liste blanche puis variables d’environnement `NX_*` transmises
  dans un fichier `0600` supprimé après chaque étape.
- Vérification de l’empreinte SSH de l’hôte (protection contre l’interception).
- Jeton API Cloudflare à portées limitées (`Zone:Read`, `DNS:Edit`) chiffré par DPAPI, jamais renvoyé ni journalisé ; aucun identifiant de compte Cloudflare n’est demandé.
- Aucune règle de pare-feu n’est désactivée automatiquement.

Détails : [documentation/ARCHITECTURE.md](documentation/ARCHITECTURE.md).

## Logiciels pris en charge

| Logiciel | Statut | Remarque |
|---|---|---|
| Docker | Disponible | Dépôt officiel `get.docker.com` |
| Docker Compose | Disponible | Plugin officiel |
| MariaDB | Disponible | Paquet de la distribution |
| MySQL | Disponible | Paquet `mysql-server` Ubuntu ou dépôt officiel Oracle MySQL 8.4 LTS sur Debian |
| PostgreSQL | Disponible | Paquets de la distribution ; rôle et base créés, écoute locale ou distante (scram-sha-256) |
| Redis | Disponible | Paquet de la distribution |
| Nginx | Disponible | Hôte virtuel + Let’s Encrypt facultatif |
| Nginx Proxy Manager | Disponible | Docker Compose officiel |
| Traefik | Disponible | Docker Compose officiel (`traefik:v3.8`), tableau de bord et API protégés par HTTP Basic |
| Caddy | Disponible | Dépôt APT officiel Caddy ; HTTPS automatique dès qu’un domaine est renseigné |
| Apache | Disponible | Paquet `apache2` Ubuntu / Debian |
| phpMyAdmin | Disponible | Archive officielle `files.phpmyadmin.net` |
| Adminer | Disponible | Fichier PHP unique officiel `vrana/adminer`, Nginx + PHP-FPM, authentification HTTP, HTTPS facultatif |
| Pterodactyl Panel | Disponible | Release GitHub officielle `pterodactyl/panel` |
| Pterodactyl Wings | Disponible | Binaire et `wings configure` officiels |
| FeatherPanel | Disponible | Docker Compose officiel (branche main), port 4831 ; domaine facultatif avec Nginx (modèle officiel) et HTTPS Let’s Encrypt ; premier compte inscrit = administrateur |
| Portainer CE | Disponible | Docker Compose officiel |
| Watchtower | Disponible | Image du fork maintenu `nickfedor/watchtower` ; mode opt-in par étiquette, nettoyage des anciennes images |
| Uptime Kuma | Disponible | Docker Compose officiel |
| Grafana | Disponible | Docker Compose officiel |
| Prometheus | Disponible | Docker Compose officiel |
| Netdata | Disponible | Docker Compose officiel (`netdata/netdata:stable`) |
| Beszel | Disponible | Hub Docker Compose officiel (`henrygd/beszel`) |
| Nextcloud | Disponible | Pile officielle `nextcloud:apache` + MariaDB + Redis + cron |
| Vaultwarden | Disponible | `vaultwarden/server` : accès par sous-domaine avec Nginx et Let’s Encrypt facultatif, ou écoute locale 127.0.0.1 pour un reverse proxy HTTPS externe |
| WireGuard | Disponible | `wireguard-tools`, interface wg0 via wg-quick, clé publique du client fournie |
| Cloudflare Tunnel | Disponible | `cloudflare/cloudflared` avec jeton de tunnel (connexion sortante uniquement) |
| Silo (stockage S3) | Disponible | `docker.io/pgsty/silo` : fork communautaire maintenu de MinIO (MinIO Community n’est plus distribué) |
| Gitea | Disponible | `docker.gitea.com/gitea:latest`, base SQLite |
| GitLab | Disponible | `gitlab/gitlab-ce:latest` (4 Go de RAM minimum, 8 Go recommandés, 10 Go de disque ; premier démarrage jusqu’à 15 minutes) |

**Remplacement de MinIO par Silo :** le MinIO Community n’est plus distribué (dépôt GitHub archivé, images Docker retirées). Le catalogue propose à la place **Silo (stockage S3)**, fork communautaire maintenu par PGSTY qui conserve l’API S3, la console web et les variables `MINIO_*`.

Compatibilité des systèmes : les modules utilisent APT ou DNF avec systemd. Sont reconnues Ubuntu, Debian et leurs dérivés (Linux Mint, Pop!_OS, elementary OS, Zorin OS, LMDE), AlmaLinux, Rocky Linux, RHEL, CentOS, Oracle Linux et Fedora. Pterodactyl accepte Ubuntu 22.04 / 24.04 / 26.04 et Debian 11 à 13 (Debian 12+ pour la version 2.x) ; MySQL accepte Ubuntu 22.04 / 24.04 / 26.04 et Debian 11 à 13. Les distributions sans APT ni DNF (Arch Linux, Alpine, openSUSE, Kali…) ne sont pas prises en charge.

Les 30 entrées du catalogue disposent d’un module d’installation réel. La mise à jour en un
clic est disponible pour Adminer, phpMyAdmin, Wings et 12 piles Docker Compose ; les autres
services restent mis à jour manuellement.

## Fonctions avancées

Ces fonctions sont disponibles dans l’application :

- Intégration Cloudflare API (jeton à portées limitées uniquement, jamais d’identifiants de compte) — configurez le jeton dans **Paramètres**, puis créez ou mettez à jour l’enregistrement A du VPS depuis **Domaines** (bouton « DNS Cloudflare »).
- Génération automatique des configurations Nginx et SSL — depuis chaque domaine (bouton « Nginx + SSL ») : proxy inverse vers un port local du VPS et certificat Let’s Encrypt facultatif.
- Renouvellement des certificats depuis l’application — depuis chaque domaine (bouton « Renouveler le certificat ») avec Certbot, puis rechargement de Nginx.

## Sauvegardes planifiées

Depuis **Sauvegardes**, créez une planification pour un VPS : quotidienne à une heure choisie ou toutes les N heures (1 à 168 h), avec les mêmes éléments qu’une sauvegarde manuelle. L’application vérifie chaque minute les planifications dues tant qu’elle est ouverte (le poste doit rester allumé) et crée une sauvegarde normale : archive sur le VPS, téléchargeable et vérifiable par SHA-256. Chaque planification affiche la prochaine exécution, le dernier résultat et l’erreur éventuelle. Les sauvegardes automatiques ne sont pas téléchargées et aucun cron n’est installé sur le VPS. Aucune purge automatique n’est faite : supprimez les anciennes archives (bouton Supprimer) pour ne pas saturer le disque du VPS.

## Mises à jour des services

Depuis **Services**, le bouton « Vérifier les mises à jour » interroge les sources officielles
(GitHub, phpMyAdmin) et signale les versions plus récentes des services dont la version est
numérique.

- **Adminer, phpMyAdmin, Pterodactyl Wings** : le bouton « Mettre à jour » télécharge la version
officielle, la valide et la met en place sans toucher aux autres services. La configuration du
nœud et les données des serveurs sont conservées pour Wings ; `config.inc.php` est conservé pour
phpMyAdmin. Le service est vérifié après l’opération et la nouvelle version est enregistrée.
- **Piles Docker Compose éligibles** (Uptime Kuma, Grafana, Prometheus, Portainer, Traefik,
Watchtower, Netdata, Beszel, Vaultwarden, Cloudflare Tunnel, Gitea, Nginx Proxy Manager) : le
bouton « Mettre à jour l’image » télécharge les dernières images officielles pour les étiquettes
déjà présentes dans le fichier Compose, puis recrée les conteneurs. Les volumes, données et
fichiers de configuration ne sont pas supprimés ; la mise à jour attend que tous les services de
la pile soient actifs. Les étiquettes d’image ne sont pas modifiées (par exemple `traefik:v3.8`
ou `uptime-kuma:1`) et la comparaison de version ne s’applique pas aux étiquettes mobiles : le
bouton reste donc disponible à tout moment.
- **Mise à jour manuelle** : Pterodactyl Panel, bases de données (MariaDB, MySQL, PostgreSQL),
paquets système (Apache, Nginx, Redis, Caddy, WireGuard, Docker), ainsi que Nextcloud, GitLab,
FeatherPanel et Silo (saut de version majeur risqué, fichier Compose téléchargé ou version
épinglée). Pterodactyl Panel affiche un bouton « Mise à jour manuelle » si une version plus
récente est détectée ; les services système sans version numérique (`distro`, `official`) se
mettent à jour avec le gestionnaire de paquets du VPS.

Les opérations sont journalisées dans le journal de l’installation correspondante et dans le
journal d’audit.

## Structure du projet

```
src/main/        processus principal (SSH, déploiement, sécurité, base, IPC…)
src/preload/     pont sécurisé window.nx
src/renderer/    interface React + Tailwind
src/shared/      types, interfaces, validateurs, catalogue
installers/      modules d'installation réels (29 dossiers ; docker/ exporte Docker et Docker Compose)
scripts/         génération des icônes, tests de fumée de l'interface empaquetée
resources/       icônes de l'application
assets/          logo et bannière (SVG + PNG)
documentation/   architecture
tests/           tests Vitest
```

## Tests

`npm test` exécute les tests Vitest : validateurs et échappement shell, masquage
des secrets, cohérence catalogue/registre, plans de tous les installateurs
(paramètres valides, syntaxe `bash -n`, absence de secret dans les scripts),
étapes de désinstallation, vérifications finales, règles Pterodactyl, Wings,
phpMyAdmin, Nginx Proxy Manager, MySQL, Redis et des 15 nouveaux services (PostgreSQL,
Adminer, Traefik, Caddy, Apache, Watchtower, Netdata, Beszel, Nextcloud, Vaultwarden,
WireGuard, Cloudflare Tunnel, Silo, Gitea, GitLab), analyse des ports et des métriques
VPS, SSH (mot de passe, clé, empreinte d’hôte, erreurs), versions officielles et
mises à jour, script de sauvegarde, moteur de déploiement (simulation complète,
récupération au démarrage, annulation, reprise réelle en simulation, règles d’état),
paramètres, domaines, sauvegardes (création, refus d’une réponse distante invalide,
téléchargement avec contrôle SHA-256, vérification distante et locale, suppression,
planifications : validation, calcul de la prochaine exécution, exécution des échéances,
échec enregistré, exécution manuelle, nettoyage à la suppression du VPS)
et gestion des services (état, actions, désinstallation d’une pile Docker et d’un service
systemd natif, contrôle des mises à jour) avec SSH simulé.

Tests de fumée de l’exécutable Windows empaqueté (facultatifs, profil temporaire,
aucun VPS contacté) : `node scripts/smoke-ui.mjs` (tableau de bord + liste réelle
des logiciels disponibles) et `node scripts/smoke-wizard.mjs` (ouverture de
l’assistant d’installation). Ils nécessitent `release/win-unpacked` (issu de
`npm run dist`).

## Vérifier sur un vrai VPS

Les tests unitaires ne se connectent à aucun serveur. Quatre tests d’intégration réels sont
fournis : `tests/live-vps.test.ts`, `tests/live-vps-extra.test.ts`,
`tests/live-vps-services.test.ts` et `tests/live-pterodactyl-domain.test.ts`. Ils sont
ignorés par défaut. Ils utilisent le vrai code de l’application (SSH, SFTP, moteur de
déploiement, installateurs, services, sauvegardes) et installent réellement des
logiciels sur le serveur cible. Utilisez un VPS de test Debian 12 avec un compte root
par mot de passe et lancez les trois premiers fichiers l’un après l’autre (pas en parallèle) :

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='mot-de-passe' \
  npx vitest run tests/live-vps.test.ts
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='mot-de-passe' \
  npx vitest run tests/live-vps-extra.test.ts
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='mot-de-passe' \
  npx vitest run tests/live-vps-services.test.ts
```

Le premier vérifie la connexion SSH, la détection du système, l’installation réelle de
Docker, d’Uptime Kuma (Docker Compose, interface web, redémarrage, désinstallation), de
Redis (dépôts Debian, systemd, arrêt, redémarrage et désinstallation), de MariaDB (base
et utilisateur SQL créés) et de FeatherPanel en accès direct par IP (Compose officiel,
attente de démarrage, désinstallation complète).

Le second vérifie que le préflight réel de MySQL et de Pterodactyl accepte Debian 12,
l’installation réelle de Portainer CE (HTTPS 9443),
de Grafana (santé et connexion administrateur), de Prometheus, de Nginx Proxy Manager
(compte administrateur créé au démarrage, API), de phpMyAdmin sans SSL (Nginx,
PHP-FPM, authentification HTTP) et de Nginx, puis la désinstallation des piles Docker, de
phpMyAdmin et de Nginx par le flux réel de l’application.
Il crée aussi une vraie sauvegarde (configurations et dump SQL), la vérifie, la
télécharge par SFTP avec contrôle SHA-256 et la supprime.

Le troisième installe, vérifie et retire les 15 services ajoutés au catalogue :
PostgreSQL (rôle et base créés, connexion SQL, écoute locale), Apache (port
personnalisé), Caddy (dépôt APT officiel, site statique), Adminer (HTTP Basic,
page PHP, phpMyAdmin intact), Traefik v3.8 (tableau de bord et API protégés,
refus 401 sans identifiants), Watchtower (fork `nickfedor`, mode opt-in), Netdata
(`/api/v1/info`), Beszel (hub, `/api/health`), Vaultwarden (écoute `127.0.0.1`,
`/alive`), Silo (santé S3, refus anonyme, requête S3 signée, console), Gitea
(`/api/healthz`, port SSH Git), WireGuard (interface `wg0`, pair, permissions 600,
NAT), Cloudflare Tunnel (refus d’un jeton invalide sans journaliser le jeton),
Nextcloud (pile apache + MariaDB + Redis + cron, `installed: true`) et GitLab CE
(page de connexion `/users/sign_in`, compte root initial, ports 8929/2424). Les piles Docker sont
désinstallées par le flux réel de l’application ; Apache, Caddy, Adminer et WireGuard
sont désinstallés par ce même flux ; PostgreSQL (base de données) reste en nettoyage manuel.

Les piles Docker (Uptime Kuma, FeatherPanel, Portainer, Grafana, Prometheus, Nginx
Proxy Manager, Traefik, Watchtower, Netdata, Beszel, Vaultwarden, Silo, Gitea,
Nextcloud, GitLab), Redis, phpMyAdmin et Nginx sont désinstallés à la fin, même en cas
d’échec après leur installation ; Docker, MariaDB (avec la base de test `nx_test_db`),
PHP-FPM et PostgreSQL (base de données) restent installés sur le serveur de test.

Le quatrième test, `tests/live-pterodactyl-domain.test.ts`, vérifie l’installation réelle
de Pterodactyl en mode domaine + HTTPS sur une cible jetable Ubuntu 22.04 / 24.04 / 26.04 ou Debian 12 / 13. La
cible doit avoir un accès SSH root par mot de passe, les ports 80 et 443 joignables
depuis Internet et un domaine public qui pointe vers elle. Le test ne désinstalle pas
Pterodactyl à la fin : utilisez une cible neuve ou réinstallez-la après le test (la
désinstallation depuis Services retire le panel, le worker, le cron et le site Nginx,
mais conserve MariaDB, Redis, PHP-FPM, Nginx et la base « panel »). Il contrôle le
certificat Let’s Encrypt réel, l’accès HTTPS externe et le renouvellement automatique
avec `certbot renew --dry-run`. Indiquez `NX_LIVE_DOMAIN` (sinon l’adresse IPv4 de la
cible est utilisée via `sslip.io`, par exemple `203-0-113-10.sslip.io`) et éventuellement
`NX_PTERO_VERSION` (`v2.0.0` par défaut, par exemple `v1.15.3`) :

```bash
NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='mot-de-passe' \
  NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_VERSION=v2.0.0 \
  npx vitest run tests/live-pterodactyl-domain.test.ts
```

Let’s Encrypt limite à 5 certificats par semaine pour un même nom exact : avec le domaine
`sslip.io` par défaut, réutilisez la cible ou indiquez un autre `NX_LIVE_DOMAIN` si le
test est relancé plusieurs fois. Certbot ajoute un délai aléatoire pouvant atteindre
8 minutes en mode non interactif : le test peut durer jusqu’à 12 minutes environ. Il
vérifie aussi que la minuterie `certbot.timer` est activée et active ; la cible doit donc
être un vrai système Linux (les services systemd doivent pouvoir démarrer, sans
`policy-rc.d` bloquant).

Pour valider une installation réelle à la main :

1. Utilisez un VPS de test Ubuntu 22.04 / 24.04 / 26.04 ou Debian 12 / 13 avec un accès SSH.
2. Ajoutez-le dans l’application, testez la connexion.
3. Installez d’abord Docker, puis par exemple Nginx Proxy Manager ou Pterodactyl.
4. Vérifiez l’URL finale et les services indiqués dans le résultat.

## Données locales

- Base : `%APPDATA%/nx-utilitaire/nx-utilitaire.sqlite`
- Journaux : `%APPDATA%/nx-utilitaire/logs/`
- Sauvegardes : `Documents/NX-Utilitaire/Backups/`

La désinstallation conserve ces données ; la mise à jour les conserve également.
