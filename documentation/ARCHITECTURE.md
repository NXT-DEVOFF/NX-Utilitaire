# Architecture NX-UTILITAIRE

## Vue d’ensemble

```
┌──────────────────────────────────────────────────────────────┐
│ Processus principal (Node.js / Electron)                     │
│  SSH (ssh2) · Moteur de déploiement · SQLite (sql.js)        │
│  Coffre DPAPI (safeStorage) · Journaux · Sauvegardes         │
│  IPC : canaux blancs, validation systématique des entrées    │
└───────────────▲──────────────────────────────────────────────┘
                │ contextBridge (window.nx)
┌───────────────┴──────────────────────────────────────────────┐
│ Preload (sandbox) : expose uniquement des fonctions typées   │
└───────────────▲──────────────────────────────────────────────┘
                │
┌───────────────┴──────────────────────────────────────────────┐
│ Renderer (React + Tailwind) — aucun accès Node, SSH ou FS    │
└──────────────────────────────────────────────────────────────┘
```

## Dossiers

| Chemin | Contenu |
|---|---|
| `src/main/ssh` | Gestion des sessions SSH (`ssh2`), empreintes d’hôte, exécution de scripts via SFTP + `bash`. |
| `src/main/deployment` | Moteur de déploiement (file d’attente, réessai, reprise, annulation), kit commun des installateurs, registre. |
| `src/main/security` | Chiffrement DPAPI, masquage des secrets, journal d’audit. |
| `src/main/database` | Base SQLite locale (sql.js), sauvegarde différée sur disque. |
| `src/main/services` | État des services, mises à jour, désinstallation. |
| `src/main/backups` | Sauvegardes manuelles et planifiées (archive tar + dump SQL, téléchargement SFTP, empreinte SHA-256, planificateur local). |
| `src/main/monitoring` | Métriques CPU/RAM/disque des VPS ; surveillance régulière (services, sites, certificats, sauvegardes) et notifications persistantes. |
| `src/main/domains` | Vérifications DNS, ports et TLS réelles. |
| `src/main/updates` | Récupération des versions officielles (GitHub, phpMyAdmin) et mises à jour de l’application (electron-updater pour la version installée, remplacement vérifié pour la version portable). |
| `src/main/ipc` | Handlers IPC et événements temps réel. |
| `src/preload` | Pont sécurisé `window.nxApi`. |
| `src/renderer` | Interface React (pages, composants, mise en page). |
| `src/shared` | Types, interface des installateurs, validateurs partagés, catalogue. |
| `installers/` | Modules d’installation réels. |
| `scripts/` | Génération des icônes. |
| `resources/`, `assets/` | Icônes et logo NX. |
| `tests/` | Tests Vitest. |

## Flux d’installation

1. L’utilisateur choisit un logiciel et un ou plusieurs VPS.
2. Le renderer appelle `nxApi.installers.preflight(...)` : collecte des informations
   du VPS (OS, version, architecture, RAM, disque, ports libres, Docker) et
   validation des champs.
3. À la confirmation, `nxApi.deployments.start(...)` crée un enregistrement
   `installation` + `steps`.
4. Le moteur, limité par `maxConcurrentSsh`, se connecte en SSH, vérifie
   l’empreinte de l’hôte, puis pour chaque étape :
   - écrit le script et son fichier d’environnement `0600` dans `/tmp` via SFTP ;
   - exécute `bash` (ou `sudo -S` si nécessaire) ;
   - diffuse la sortie en temps réel (masquée par `Redactor`) ;
   - exécute la vérification éventuelle.
5. En cas d’échec : nouvel essai (si l’étape le permet) puis arrêt ou poursuite
   selon la stratégie ; l’installation peut être reprise plus tard. Pour une pile
   Docker Compose (`meta.composeDir` + `meta.uninstallable`), le moteur exécute
   ensuite les étapes de désinstallation du module : conteneurs, volumes et
   répertoire `/opt/<id>` de la pile échouée sont supprimés automatiquement.
6. En fin de parcours, le résultat (URL, identifiants non secrets, services) est
   enregistré et affiché.

## Sauvegardes planifiées

Le processus principal démarre un planificateur local (`backupScheduleService`) qui
vérifie chaque minute les planifications actives arrivées à échéance et appelle le
service de sauvegarde existant. Les planifications sont stockées dans la table
`backup_schedules` (fréquence quotidienne ou intervalle de 1 à 168 heures) ; aucun
cron n’est installé sur le VPS. Une planification aux réglages invalides est
désactivée avec une erreur. À la fermeture, l’application attend la fin de la
sauvegarde en cours (15 s au maximum) avant de fermer SSH et la base. La suppression
d’un VPS supprime ses planifications.

## Surveillance régulière

Le processus principal démarre un second planificateur local (`monitorService`) qui vérifie
chaque minute si l’intervalle configuré est écoulé (5 minutes par défaut, 1 à 1440 minutes,
réglage `monitoringIntervalMin`). Lors d’un contrôle, il collecte l’état des services installés
(`serviceManager.listServices`), sonde les sites connus (domaines de la table `domains` et
domaines des installations réussies non désinstallées) en HTTPS puis HTTP, vérifie leur
certificat TLS (`domainService.checkCert`), puis lit les planifications actives en échec et les
sauvegardes en échec. Le dernier état de chaque cible est conservé dans `monitoring_state`
(clé, catégorie, statut `ok`/`alert`/`unknown`, code, niveau, message, détail, date `since`).

Les alertes sont stockées dans `notifications` (clé de dédoublonnage unique `dedup_key`) et
diffusées au renderer par l’événement `notification`. Une notification n’est créée que lorsque
la cible passe en alerte ou change de code d’alerte ; un retour à l’état normal ajoute une
activité de rétablissement ; les clés de dédoublonnage des notifications résolues sont libérées
pour permettre une nouvelle alerte en cas de récidive. Les échecs de sauvegarde (création
manuelle, planification, téléchargement ou vérification) créent aussi leur notification
immédiatement, avec la même clé que le contrôle régulier pour éviter les doublons ; la colonne
`backups.failed_at` horodate chaque tentative en échec. Les notifications Windows et les toasts respectent le réglage `notifications` ;
les lignes restent consultables dans la cloche et la page **Surveillance** (lecture
individuelle ou globale, audit `monitoring.notify`). À la fermeture, l’application attend la fin
du contrôle en cours (15 s au maximum) avant de fermer SSH et la base.

## Mises à jour des services

`serviceManager.updateService` relit les paramètres chiffrés de l’installation et exécute les
étapes fournies par `installer.update(ctx)` (Adminer, phpMyAdmin, Wings) ou par
`composeUpdateSteps` pour les piles Docker Compose éligibles (`docker compose pull`, puis
`up -d --remove-orphans`). Les scripts passent par `runAdhocSteps` avec `NX_VERSION` remplacé par
la version cible via `step.env` et les secrets masqués. Pour les services versionnés,
`verifyInstallation` contrôle le service après l’opération avant d’enregistrer la nouvelle
version ; un verrou en mémoire empêche deux opérations simultanées sur un même service. Les
piles Docker Compose conservent leurs fichiers, volumes et données ; seuls les conteneurs dont
l’image a changé sont recréés, et la vérification attend que tous les services de la pile soient
actifs. Les piles Nextcloud, GitLab, FeatherPanel et Silo sont exclues de la mise à jour
générique (saut de version majeur, fichier Compose téléchargé ou version épinglée).

## Mises à jour de l’application

`appUpdateManager` gère la vérification et l’installation automatiques depuis les releases GitHub
publiées de `NXT-DEVOFF/NX-Utilitaire`. Un contrôle est planifié 10 secondes après le lancement,
puis toutes les 6 heures, et reste disponible manuellement dans **Paramètres**. Les brouillons et
les préversions sont ignorés. L’état (vérification, téléchargement avec progression, mise à jour
prête, à jour, erreur) est exposé par les canaux IPC `updates:status`, `updates:check`,
`updates:install` et `updates:openReleasePage`, puis diffusé au renderer par l’événement
`app-update`.

- **Version installée (NSIS)** : `electron-updater` lit `app-update.yml` (généré depuis le bloc
  `publish` de `electron-builder.yml`) et `latest.yml` joint à la release. Le téléchargement est
  automatique (`autoDownload`), l’empreinte SHA-512 est contrôlée, puis l’installation silencieuse
  se fait à la fermeture (`autoInstallOnAppQuit`) ou immédiatement avec `quitAndInstall(true, true)`
  depuis **Redémarrer et installer**.
- **Version portable** : l’API GitHub `releases/latest` fournit la version et l’asset
  `NX-UTILITAIRE-Portable.exe`. Le fichier est téléchargé dans `<userData>/updates`, contrôlé par
  SHA-256 (digest de l’asset GitHub, sinon tableau des empreintes des notes de version), puis
  installé par un script PowerShell détaché qui attend la fin du processus Electron et du
  lanceur portable, remplace l’exécutable avec sauvegarde `.old` et restauration en cas d’échec,
  puis relance l’application si demandé. Le dossier de l’exécutable portable doit être inscriptible.
- Les fichiers `latest.yml` et `NX-UTILITAIRE-Setup.exe.blockmap` sont joints par
  `scripts/release-github.mjs`, qui vérifie au préalable que `latest.yml` correspond au Setup
  construit (version du tag, nom du fichier, SHA-512).
- Les journaux techniques d’electron-updater sont écrits dans `updater.log` (dossier des logs) et
  les téléchargements, installations et échecs dans le journal d’audit (`app.update.*`).
- Limite : mises à jour disponibles uniquement dans l’application Windows empaquetée (pas en mode
  développement). Les exécutables ne sont pas signés par certificat ; l’intégrité repose sur HTTPS
  et sur les empreintes SHA-512/SHA-256 publiées.

## Sécurité

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` pour le preload.
- CSP restrictive dans `index.html`.
- Secrets chiffrés par DPAPI (`safeStorage`), jamais renvoyés en clair au renderer
  après enregistrement (sauf saisie en cours). Le jeton API Cloudflare (portées
  `Zone:Read` et `DNS:Edit` uniquement) est stocké chiffré dans la table
  `cloudflare_config` ; les identifiants de compte Cloudflare ne sont jamais demandés.
- Empreinte de l’hôte SSH mémorisée (TOFU) ; tout changement bloque la connexion
  jusqu’à confirmation explicite.
- Aucune désactivation automatique de pare-feu.
- Les commandes à privilèges utilisent `sudo` ; le mot de passe n’est jamais
  écrit sur disque ni affiché.
- Mises à jour de l’application téléchargées uniquement depuis les releases GitHub officielles du
dépôt, avec contrôle d’empreinte (SHA-512 pour le Setup, SHA-256 pour le portable) avant
installation.

## Limites connues

- Mise à jour manuelle requise pour les bases de données (MariaDB, MySQL, PostgreSQL), les paquets système (Apache, Nginx, Redis, Caddy, WireGuard, Docker Engine/Compose) et les piles Nextcloud, GitLab, FeatherPanel et Silo ; Adminer, phpMyAdmin, Wings, Pterodactyl Panel et les 15 piles Docker Compose éligibles se mettent à jour depuis l’application (téléchargement d’image et recréation des conteneurs pour Compose).
- Désinstallation manuelle requise pour les bases de données (MariaDB, MySQL, PostgreSQL) et Docker Engine/Compose ; les autres services natifs (y compris Pterodactyl Panel, en conservant la base `panel` et les services partagés) et les piles Docker Compose se désinstallent depuis l’application.
