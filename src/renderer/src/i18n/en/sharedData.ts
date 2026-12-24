// Translations for shared labels and messages (access modes, categories, validators, statuses).
const sharedData: Record<string, string> = {
  'Aucun conteneur trouvé.': 'No container found.',
  'Aucun journal disponible.': 'No log available.',
  'Jeton API Cloudflare enregistré (chiffré).': 'Cloudflare API token saved (encrypted).',
  'Jeton enregistré, mais illisible sur cette session Windows.': 'Token saved, but unreadable in this Windows session.',
  // ---------- Access modes (src/shared/access.ts) ----------
  'Adresse IP du VPS': 'VPS IP address',
  'Accès direct par l’adresse IP et le port du service. Aucun domaine ni certificat requis.':
    'Direct access through the service’s IP address and port. No domain or certificate required.',
  'Sous-domaine ou domaine': 'Subdomain or domain',
  'Accès par un nom de domaine pointé vers le VPS, avec HTTPS Let’s Encrypt facultatif.':
    'Access through a domain name pointing to the VPS, with optional Let’s Encrypt HTTPS.',
  'Mode d’accès': 'Access mode',
  'Choisissez l’accès par adresse IP (aucun domaine requis) ou par sous-domaine/domaine (nom pointé vers le VPS).':
    'Choose access by IP address (no domain required) or by subdomain/domain (name pointing to the VPS).',
  'Nom pointé vers l’adresse IP du VPS (enregistrement A chez votre registrar). Exemple : app.mondomaine.fr.':
    'Name pointing to the VPS IP address (A record at your registrar). Example: app.example.com.',
  'Activer HTTPS (Let’s Encrypt)': 'Enable HTTPS (Let’s Encrypt)',
  'Certificat gratuit Let’s Encrypt, renouvelé automatiquement. Requiert que le domaine pointe vers le VPS et que les ports 80 et 443 soient libres.':
    'Free Let’s Encrypt certificate, renewed automatically. Requires the domain to point to the VPS and ports 80 and 443 to be free.',
  'E-mail Let’s Encrypt': 'Let’s Encrypt email',
  'Requis si HTTPS est activé (avis d’expiration du certificat).': 'Required when HTTPS is enabled (certificate expiry notices).',
  'Un domaine est requis pour un accès par sous-domaine ou domaine (ou choisissez l’accès par adresse IP).':
    'A domain is required for subdomain or domain access (or choose IP address access).',
  'E-mail Let’s Encrypt requis pour activer HTTPS.': 'Let’s Encrypt email required to enable HTTPS.',
  'Accès par le domaine ({scheme}://{domain})': 'Domain access ({scheme}://{domain})',
  'Aucune réponse': 'No response',
  'admin@mondomaine.fr': 'admin@example.com',

  // ---------- Software categories (CATEGORY_LABELS) ----------
  'Panels de jeux': 'Game panels',
  'Bases de données': 'Databases',
  'Serveurs web et proxy': 'Web servers and proxy',
  'Docker et conteneurs': 'Docker and containers',
  Supervision: 'Monitoring',
  'Autres services': 'Other services',

  // ---------- Validators (src/shared/validators/index.ts) ----------
  'Adresse requise.': 'Address required.',
  'Adresse IP ou nom d’hôte invalide.': 'Invalid IP address or hostname.',
  'Domaine requis.': 'Domain required.',
  'Domaine invalide (exemple : panel.mondomaine.fr).': 'Invalid domain (example: panel.example.com).',
  'Adresse e-mail requise.': 'Email address required.',
  'Adresse e-mail invalide.': 'Invalid email address.',
  'Port invalide (1 à 65535).': 'Invalid port (1 to 65535).',
  'Nom d’utilisateur Linux invalide (minuscules, chiffres, _ et -).': 'Invalid Linux username (lowercase letters, digits, _ and -).',
  'Le compte root n’est pas autorisé ici.': 'The root account is not allowed here.',
  'Identifiant SQL invalide (minuscules, chiffres et _, 32 caractères max, sans commencer par un chiffre).':
    'Invalid SQL identifier (lowercase letters, digits and _, 32 characters max, must not start with a digit).',
  'Mot de passe trop court (8 caractères minimum).': 'Password too short (8 characters minimum).',
  'Mot de passe trop court (10 caractères minimum).': 'Password too short (10 characters minimum).',
  'Utilisez uniquement lettres, chiffres et . _ @ # % + = : , - (8 à 64 caractères).':
    'Use only letters, digits and . _ @ # % + = : , - (8 to 64 characters).',
  'Utilisez lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace).':
    'Use letters, digits and . _ - (8 to 64 characters, no $ or spaces).',
  'Mot de passe trop long (72 caractères maximum).': 'Password too long (72 characters maximum).',
  'Le mot de passe contient des caractères interdits.': 'The password contains forbidden characters.',
  'Le mot de passe ne doit pas contenir d’espace.': 'The password must not contain spaces.',
  'URL invalide (http:// ou https://).': 'Invalid URL (http:// or https://).',
  'Chemin absolu invalide (exemple : /opt/mon-service).': 'Invalid absolute path (example: /opt/my-service).',
  'Nom trop court ou trop long (2 à 50 caractères).': 'Name too short or too long (2 to 50 characters).',
  'Caractères autorisés : lettres, chiffres, espaces, . _ -': 'Allowed characters: letters, digits, spaces, . _ -',
  'Indiquez au moins une adresse IP.': 'Enter at least one IP address.',
  'Trop d’adresses (50 maximum).': 'Too many addresses (50 maximum).',
  'Valeur invalide ({min} à {max}).': 'Invalid value ({min} to {max}).',
  'Valeur invalide (1 à 65535).': 'Invalid value (1 to 65535).',
  'Valeur invalide (1 à 1440).': 'Invalid value (1 to 1440).',
  'Valeur invalide (1 à 90).': 'Invalid value (1 to 90).',
  'Valeur invalide (1 à 10).': 'Invalid value (1 to 10).',
  'Valeur invalide (5 à 120).': 'Invalid value (5 to 120).',

  // ---------- Preflight & service status labels ----------
  'Distribution Linux': 'Linux distribution',
  Architecture: 'Architecture',
  'Mémoire RAM': 'RAM',
  'Espace disque': 'Disk space',
  'Init systemd': 'systemd init',
  'systemd actif': 'systemd active',
  Disponible: 'Available',
  'Nginx déjà en écoute : le site est ajouté comme virtual host.': 'Nginx is already listening: the site is added as a virtual host.',
  'Déjà utilisé : Nginx peut cohabiter si c’est déjà lui, sinon vérifiez les conflits.':
    'Already in use: Nginx can coexist if it is already Nginx, otherwise check for conflicts.',
  'Renseignez le nom de la base, l’utilisateur ET le mot de passe, ou laissez les trois vides.':
    'Enter the database name, user AND password, or leave all three empty.',
  'Aucune unité système enregistrée.': 'No system unit recorded.',
  'Aucun jeton API Cloudflare configuré.': 'No Cloudflare API token configured.',
  'Aucun certificat présenté par le serveur.': 'No certificate presented by the server.',
  'Le serveur n’a pas répondu sur le port 443.': 'The server did not respond on port 443.',

  // ---------- Monitoring notification titles & statuses ----------
  'Sauvegarde en échec': 'Backup failed',
  'Site indisponible': 'Site unavailable',
  'Certificat expiré': 'Certificate expired',
  'Certificat proche de l’expiration': 'Certificate expiring soon',
  'Service arrêté': 'Service stopped',
  'Service partiellement arrêté': 'Service partially stopped',
  Inconnu: 'Unknown',
  'En ligne': 'Online',
  'Hors ligne': 'Offline'
}

export default sharedData
