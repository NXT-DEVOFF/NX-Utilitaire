const pterodactyl: Record<string, string> = {
  'https://panel.mondomaine.fr': 'https://panel.example.com',
  'node.mondomaine.fr': 'node.example.com',
  ' — créé': ' — created',
  'Accès au panel': 'Panel access',
  'Adresse IP publique du VPS qui héberge Wings.': 'Public IP address of the VPS hosting Wings.',
  'Adresse IPv4 des allocations': 'Allocations IPv4 address',
  'Adresse IPv4 des allocations invalide (exemple : 203.0.113.10).':
    'Invalid allocations IPv4 address (example: 203.0.113.10).',
  'Adresse de base du panel, avec http:// ou https:// (sans /admin).':
    'Base panel address, with http:// or https:// (without /admin).',
  'Adresse du Panel Pterodactyl': 'Pterodactyl Panel address',
  'Adresse du Panel Pterodactyl invalide (exemple : https://panel.mondomaine.fr).':
    'Invalid Pterodactyl Panel address (example: https://panel.example.com).',
  'Adresse du VPS joignable par Wings et par les clients (domaine ou IP).':
    'VPS address reachable by Wings and clients (domain or IP).',
  'Afficher ou masquer la clé': 'Show or hide the key',
  'Afficher ou masquer le jeton': 'Show or hide the token',
  'Affichez le jeton pour copier la configuration complète': 'Show the token to copy the full configuration',
  'Affichez le jeton pour le copier': 'Show the token to copy it',
  'Affiché aux utilisateurs du panel (par exemple « Paris »).': 'Shown to panel users (for example "Paris").',
  'Alias des allocations (facultatif)': 'Allocation alias (optional)',
  Allocations: 'Allocations',
  'Allocations ({count})': 'Allocations ({count})',
  Annuler: 'Cancel',
  'Assistant nœud Pterodactyl & Wings': 'Pterodactyl & Wings node assistant',
  'Aucune allocation listée ; vérifiez les ports dans le panel ou consultez les avertissements ci-dessous.':
    'No allocation listed; check the ports in the panel or read the warnings below.',
  'Clé Application API': 'Application API key',
  'Clé Application API Pterodactyl requise.': 'Pterodactyl Application API key required.',
  'Clé Application API pour Wings requise.': 'Application API key for Wings required.',
  'Clé fournie': 'Key provided',
  'La clé Application API du panel est requise (droits lecture et écriture sur Nodes).':
    'The panel Application API key is required (read and write access on Nodes).',
  'Configuration Wings (config.yml)': 'Wings configuration (config.yml)',
  'Configuration copiée': 'Configuration copied',
  'Connexion au panel': 'Panel connection',
  'Copie impossible': 'Copy failed',
  Copier: 'Copy',
  'Copier la configuration': 'Copy configuration',
  Copié: 'Copied',
  'Crée l’emplacement si besoin, le nœud et ses allocations via l’API Application du panel, puis génère la configuration Wings (ID, jeton, ports, allocations).':
    'Creates the location if needed, the node and its allocations through the panel Application API, then generates the Wings configuration (ID, token, ports, allocations).',
  'Créer le nœud et générer Wings': 'Create node and generate Wings',
  'Créer un autre nœud': 'Create another node',
  'Créez une clé dans le panel :': 'Create a key in the panel:',
  'Disque du nœud (Mo)': 'Node disk (MB)',
  'Emplacement : {short} ({id}){created}. FQDN : {fqdn} ({scheme}).':
    'Location: {short} ({id}){created}. FQDN: {fqdn} ({scheme}).',
  'Emplacement par défaut': 'Default location',
  'Emplacement — description': 'Location — description',
  'Emplacement — nom court': 'Location — short name',
  'Exemples : 25565-25575 ou 25565,25566,25570. Ports entre 1025 et 65535 (1000 ports maximum).':
    'Examples: 25565-25575 or 25565,25566,25570. Ports from 1025 to 65535 (1000 ports maximum).',
  Fermer: 'Close',
  'HTTP (sans certificat sur le nœud)': 'HTTP (no certificate on the node)',
  'HTTP convient sans certificat sur le nœud. HTTPS exige un certificat Let’s Encrypt pour ce nom (chemin /etc/letsencrypt/live/<fqdn>).':
    "HTTP works without a certificate on the node. HTTPS requires a Let's Encrypt certificate for this name (path /etc/letsencrypt/live/<fqdn>).",
  'HTTPS (certificat requis sur le nœud)': 'HTTPS (certificate required on the node)',
  'ID du jeton': 'Token ID',
  'ID du nœud': 'Node ID',
  'Identifiants du nœud': 'Node credentials',
  'Indiquez au moins un port d’allocation (exemple : 25565-25575).':
    'Enter at least one allocation port (example: 25565-25575).',
  'Jeton Bearer de l’API Application du panel. Jamais journalisé.': 'Bearer token for the panel Application API. Never logged.',
  'Jeton Wings': 'Wings token',
  'Laisser vide pour utiliser le premier emplacement existant. Un nom inconnu crée un nouvel emplacement.':
    'Leave empty to use the first existing location. An unknown name creates a new location.',
  'Laissez désactivé pour Wings en accès direct. Cochez si un proxy (Nginx, Cloudflare…) termine le SSL devant Wings.':
    'Leave off for direct Wings access. Enable if a proxy (Nginx, Cloudflare…) terminates SSL in front of Wings.',
  'Le jeton et la configuration sont masqués par défaut : affichez le jeton avec l’œil pour copier la configuration complète. L’assistant Wings installe le démon et exécute « wings configure » avec l’ID du nœud et la clé Application API saisie ci-dessus : la configuration est écrite dans /etc/pterodactyl/config.yml. Ce fichier généré sert de référence ou de secours.':
    'The token and configuration are hidden by default: show the token with the eye icon to copy the full configuration. The Wings assistant installs the daemon and runs "wings configure" with the node ID and the Application API key entered above: the configuration is written to /etc/pterodactyl/config.yml. This generated file is kept as a reference or fallback.',
  'Les ports API Wings et SFTP doivent être différents.': 'Wings API and SFTP ports must be different.',
  'Lettres, chiffres, espaces, . _ - (100 caractères max, sans accents).':
    'Letters, digits, spaces, . _ - (100 characters max, no accents).',
  'Mémoire du nœud (Mo)': 'Node memory (MB)',
  'Noeud 1': 'Node 1',
  'Nom du nœud': 'Node name',
  'Nom du nœud invalide (1 à 100 caractères sans accents : lettres, chiffres, espaces, . _ -).':
    'Invalid node name (1 to 100 characters without accents: letters, digits, spaces, . _ -).',
  'Nom du nœud requis.': 'Node name required.',
  'Nom d’hôte (FQDN)': 'Hostname (FQDN)',
  'Nom d’hôte (FQDN) du nœud invalide (exemple : node.mondomaine.fr ou adresse IP).':
    'Invalid node hostname (FQDN) (example: node.example.com or IP address).',
  Nœud: 'Node',
  'Nœud #{id} créé : configuration Wings générée (ID, jeton, ports et allocations).':
    'Node #{id} created: Wings configuration generated (ID, token, ports and allocations).',
  'Nœud #{id} créé et configuration Wings générée.': 'Node #{id} created and Wings configuration generated.',
  'Nœud Pterodactyl créé': 'Pterodactyl node created',
  'Nœud derrière un proxy inverse': 'Node behind a reverse proxy',
  'Port API Wings': 'Wings API port',
  'Port SFTP Wings': 'Wings SFTP port',
  'Ports d’allocation': 'Allocation ports',
  'Ports et allocations': 'Ports and allocations',
  'Protocole Wings': 'Wings protocol',
  'Secret du nœud : transmettez-le uniquement à Wings sur le VPS. Il n’est jamais journalisé.':
    'Node secret: send it only to Wings on the VPS. It is never logged.',
  'Sélectionnez le texte puis copiez-le manuellement.': 'Select the text and copy it manually.',
  'Taille de téléversement (Mo)': 'Upload size (MB)',
  'Utiliser dans l’assistant Wings': 'Use in the Wings assistant',
  'avec les droits lecture et écriture sur Nodes, Locations et Allocations (ou une clé administrateur). La clé n’est jamais journalisée. Le bouton « Utiliser dans l’assistant Wings » la recopie dans le formulaire Wings (chiffrée avec les secrets de l’installation) pour que « wings configure » récupère la configuration du nœud.':
    'with read and write access on Nodes, Locations and Allocations (or an administrator key). The key is never logged. The “Use in the Wings assistant” button copies it into the Wings form (encrypted with the installation secrets) so that "wings configure" retrieves the node configuration.',
  '{label} invalide (entier entre {min} et {max}).': 'Invalid {label} (integer between {min} and {max}).'
}

export default pterodactyl
