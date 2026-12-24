const common: Record<string, string> = {
  // App shell / loading / error boundary
  'Chargement de la page…': 'Loading page…',
  'Impossible de charger cette page.': 'Unable to load this page.',
  'Un fichier de l’application est manquant ou illisible. Rechargez la fenêtre pour réessayer.':
    'An application file is missing or unreadable. Reload the window to try again.',
  Recharger: 'Reload',

  // Sidebar
  'Tableau de bord': 'Dashboard',
  Catalogue: 'Catalog',
  Installations: 'Installations',
  Services: 'Services',
  Domaines: 'Domains',
  Sauvegardes: 'Backups',
  Surveillance: 'Monitoring',
  'par NX': 'by NX',
  'Espace de travail': 'Workspace',
  'Sécurité active': 'Security active',
  'Secrets chiffrés par Windows DPAPI. Journal d’audit local.': 'Secrets encrypted by Windows DPAPI. Local audit log.',
  Paramètres: 'Settings',
  'Version {version} · Éditeur NX': 'Version {version} · NX Publisher',

  // Topbar
  'Aucun VPS': 'No VPS',
  '{online}/{total} VPS en ligne': '{online}/{total} VPS online',
  '{online}/{total} VPS en ligne · installation': '{online}/{total} VPS online · installing',
  'Installation en cours ({count})': 'Installation in progress ({count})',
  '{total} VPS hors ligne': '{total} VPS offline',
  'Ouvrir le menu': 'Open menu',
  'État des connexions VPS': 'VPS connection status',
  Notifications: 'Notifications',
  'Tout marquer comme lu': 'Mark all as read',
  'Alertes de surveillance': 'Monitoring alerts',
  '{count} non lue': '{count} unread',
  '{count} non lues': '{count} unread',
  'Activités récentes': 'Recent activity',
  'Tout afficher': 'Show all',
  'Aucune activité pour le moment.': 'No activity yet.',
  'Administrateur local': 'Local administrator',
  'Session Windows · NX-UTILITAIRE': 'Windows session · NX-UTILITAIRE',
  'À propos': 'About',
  'All your VPS deployments, one tool.': 'All your VPS deployments, one tool.',

  // Shared UI
  Fermer: 'Close',
  Confirmer: 'Confirm',
  Annuler: 'Cancel',
  'Erreur inconnue': 'Unknown error',

  // Relative dates and sizes
  'à l’instant': 'just now',
  'il y a {min} min': '{min} min ago',
  'il y a {hours} h': '{hours} h ago',
  'il y a {days} j': '{days} d ago',

  // Resource chart
  Disque: 'Disk',
  RAM: 'RAM',
  CPU: 'CPU',
  'Ressources en temps réel des VPS connectés': 'Real-time resources of connected VPS'
}

export default common
