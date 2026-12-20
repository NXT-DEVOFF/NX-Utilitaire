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
| `src/main/backups` | Sauvegardes manuelles (archive tar + dump SQL, téléchargement SFTP, empreinte SHA-256). |
| `src/main/monitoring` | Métriques CPU/RAM/disque des VPS. |
| `src/main/domains` | Vérifications DNS, ports et TLS réelles. |
| `src/main/updates` | Récupération des versions officielles (GitHub, phpMyAdmin). |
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

## Sécurité

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` pour le preload.
- CSP restrictive dans `index.html`.
- Secrets chiffrés par DPAPI (`safeStorage`), jamais renvoyés en clair au renderer
  après enregistrement (sauf saisie en cours).
- Empreinte de l’hôte SSH mémorisée (TOFU) ; tout changement bloque la connexion
  jusqu’à confirmation explicite.
- Aucune désactivation automatique de pare-feu.
- Les commandes à privilèges utilisent `sudo` ; le mot de passe n’est jamais
  écrit sur disque ni affiché.

## Limites connues (marquées « À venir » dans l’interface)

- Mises à jour en un clic (la vérification de version est réelle).
- Désinstallation des services systemd (les piles Docker Compose sont désinstallables ; les services natifs ne le sont pas).
- Sauvegardes planifiées.
- Configuration DNS Cloudflare, génération de configuration Nginx/SSL et renouvellement.
- Reverse proxy HTTPS et certificats pour les services applicatifs (Nextcloud, Vaultwarden, Gitea, GitLab, Silo) : l’accès HTTPS reste à configurer sur le VPS.
