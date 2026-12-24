const domains: Record<string, string> = {
  'Ports 80/443': 'Ports 80/443',
  'DNS Cloudflare': 'Cloudflare DNS',
  'Nginx + SSL': 'Nginx + SSL',
  'Chargement des domaines impossible': 'Unable to load domains',
  'Choisissez le VPS associé.': 'Choose the linked VPS.',
  'Domaine ajouté': 'Domain added',
  '{name} est associé à « {vpsName} ».': '{name} is linked to "{vpsName}".',
  'Vérification impossible': 'Check failed',
  'Domaine supprimé': 'Domain removed',
  'Seule l’entrée locale est supprimée ; les enregistrements DNS chez votre registrar ne changent pas.':
    'Only the local entry is removed; DNS records at your registrar are unchanged.',
  'Suppression impossible': 'Unable to delete',
  'Cloudflare non configuré': 'Cloudflare not configured',
  'Ajoutez un jeton API Cloudflare à portées limitées dans Paramètres.': 'Add a scoped Cloudflare API token in Settings.',
  'DNS Cloudflare configuré': 'Cloudflare DNS configured',
  'DNS Cloudflare impossible': 'Cloudflare DNS failed',
  'Port invalide (1 à 65535).': 'Invalid port (1 to 65535).',
  'Choisissez le port local du service (par exemple 3000) : les ports 80 et 443 sont réservés à Nginx.':
    'Choose the local service port (for example 3000): ports 80 and 443 are reserved for Nginx.',
  'Adresse e-mail requise pour Let’s Encrypt.': 'Email address required for Let’s Encrypt.',
  'Certificat valide jusqu’au {date}.': 'Certificate valid until {date}.',
  'Nginx et SSL configurés': 'Nginx and SSL configured',
  'Nginx configuré': 'Nginx configured',
  'Certificat renouvelé': 'Certificate renewed',
  'Renouvellement impossible': 'Renewal failed',
  'Domaines & DNS': 'Domains & DNS',
  'Associez vos domaines et sous-domaines à vos VPS, puis vérifiez la résolution DNS, l’ouverture des ports 80/443 et les certificats TLS.':
    'Link your domains and subdomains to your VPS, then check DNS resolution, port 80/443 reachability and TLS certificates.',
  Rafraîchir: 'Refresh',
  'Ajoutez d’abord un VPS': 'Add a VPS first',
  'Ajouter un domaine': 'Add domain',
  'Ajoutez d’abord un VPS pour associer un domaine. Les enregistrements A (et AAAA) doivent être créés chez votre registrar ou votre hébergeur DNS.':
    'Add a VPS first to link a domain. A (and AAAA) records must be created at your registrar or DNS provider.',
  'Aucun domaine enregistré': 'No domains registered',
  'Ajoutez un domaine, associez-le à un VPS, puis lancez les vérifications DNS, ports et certificat. NX-UTILITAIRE n’interroge que les résolveurs publics et le serveur cible.':
    'Add a domain, link it to a VPS, then run the DNS, port and certificate checks. NX-UTILITAIRE only queries public resolvers and the target server.',
  'Domaine principal': 'Main domain',
  'Sous-domaine': 'Subdomain',
  'Ajouté le {date}': 'Added on {date}',
  'Vérifier DNS': 'Check DNS',
  Certificat: 'Certificate',
  Supprimer: 'Delete',
  Avancé: 'Advanced',
  'Configurez un jeton API Cloudflare dans Paramètres.': 'Configure a Cloudflare API token in Settings.',
  'Créer ou mettre à jour l’enregistrement A dans Cloudflare.': 'Create or update the A record in Cloudflare.',
  'Renouveler le certificat': 'Renew certificate',
  'Cloudflare : ajoutez un jeton dans Paramètres.': 'Cloudflare: add a token in Settings.',
  'Résolution DNS': 'DNS resolution',
  'A : {ips} · Attendu : {expected}': 'A: {ips} · Expected: {expected}',
  aucun: 'none',
  inconnu: 'unknown',
  'CNAME : {list}': 'CNAME: {list}',
  'Ports (test depuis ce poste)': 'Ports (test from this computer)',
  ouvert: 'open',
  fermé: 'closed',
  'Les ports nécessaires sont joignables depuis votre poste.': 'The required ports are reachable from your computer.',
  'Un port fermé peut venir d’un service non installé, d’un pare-feu ou d’un filtrage réseau.':
    'A closed port may be caused by a missing service, a firewall or network filtering.',
  'Certificat TLS': 'TLS certificate',
  '{subject} · Émis par {issuer} · Valide jusqu’au {date} ({days} j)':
    '{subject} · Issued by {issuer} · Valid until {date} ({days} d)',
  'Fonctions avancées': 'Advanced features',
  'Disponibles depuis chaque domaine et depuis le jeton Cloudflare configuré dans Paramètres :':
    'Available from each domain and from the Cloudflare token configured in Settings:',
  'Intégration Cloudflare API (jeton à portées limitées uniquement, jamais d’identifiants de compte) —':
    'Cloudflare API integration (scoped token only, never account credentials) —',
  'Génération automatique des configurations Nginx et SSL —': 'Automatic Nginx and SSL configuration generation —',
  'Renouvellement des certificats depuis l’application —': 'Certificate renewal from the application —',
  Disponible: 'Available',
  'Associez un domaine ou sous-domaine à un VPS. Les enregistrements DNS restent à créer chez votre registrar.':
    'Link a domain or subdomain to a VPS. DNS records still have to be created at your registrar.',
  Annuler: 'Cancel',
  'Ajouter le domaine': 'Add domain',
  'Nom de domaine ou sous-domaine': 'Domain or subdomain name',
  Type: 'Type',
  'VPS associé': 'Linked VPS',
  'Domaine requis.': 'Domain required.',
  'Domaine invalide (exemple : panel.mondomaine.fr).': 'Invalid domain (example: panel.example.com).',
  'panel.mondomaine.fr': 'panel.example.com',
  'IP publique {ip}': 'public IP {ip}',
  'Configurer Nginx et SSL': 'Configure Nginx and SSL',
  'Domaine {name} — proxy inverse vers un service local du VPS {vps}.':
    'Domain {name} — reverse proxy to a local service on VPS {vps}.',
  'Générer la configuration': 'Generate configuration',
  'Port local du service': 'Local service port',
  'Le service doit écouter sur 127.0.0.1 (par exemple 3000 pour Grafana, 8080 pour une application).':
    'The service must listen on 127.0.0.1 (for example 3000 for Grafana, 8080 for an application).',
  'Certificat SSL Let’s Encrypt': 'Let’s Encrypt SSL certificate',
  'Installe Nginx si nécessaire, génère la configuration du proxy, obtient le certificat et active la redirection HTTPS. Le domaine doit déjà pointer vers le VPS et les ports 80/443 doivent être ouverts.':
    'Installs Nginx if needed, generates the proxy configuration, obtains the certificate and enables HTTPS redirection. The domain must already point to the VPS and ports 80/443 must be open.',
  'Proxy HTTP uniquement : Nginx relaie le domaine vers le port local, sans certificat Let’s Encrypt ni redirection HTTPS.':
    'HTTP proxy only: Nginx forwards the domain to the local port, without a Let’s Encrypt certificate or HTTPS redirection.',
  'E-mail Let’s Encrypt': 'Let’s Encrypt email',
  'Utilisé pour les avis d’expiration du certificat.': 'Used for certificate expiry notices.',
  'admin@exemple.fr': 'admin@example.com',
  'Renouveler le certificat ?': 'Renew the certificate?',
  'Le certificat Let’s Encrypt de': 'The Let’s Encrypt certificate for',
  'sera renouvelé immédiatement avec Certbot (renouvellement forcé), puis Nginx sera rechargé. Let’s Encrypt limite les certificats par semaine : n’utilisez cette action que si nécessaire.':
    'will be renewed immediately with Certbot (forced renewal), then Nginx will be reloaded. Let’s Encrypt limits certificates per week: use this action only if necessary.',
  Renouveler: 'Renew',
  'Supprimer ce domaine ?': 'Delete this domain?',
  'Le domaine': 'The domain',
  'sera retiré de NX-UTILITAIRE. Aucun enregistrement DNS n’est modifié chez votre registrar.':
    'will be removed from NX-UTILITAIRE. No DNS record is changed at your registrar.'
}

export default domains
