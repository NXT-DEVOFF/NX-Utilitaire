const monitoring: Record<string, string> = {
  // Tabs / kinds
  Services: 'Services',
  Sites: 'Sites',
  Certificats: 'Certificates',
  Sauvegardes: 'Backups',
  'Services installés vérifiés via SSH (unités systemd ou piles Docker Compose).':
    'Installed services checked over SSH (systemd units or Docker Compose stacks).',
  'Sites enregistrés dans Domaines et domaines des services installés, testés depuis ce poste.':
    'Sites registered in Domains and domains of installed services, tested from this computer.',
  'Certificats TLS des sites sur le port 443. Le seuil d’alerte est configurable.':
    'TLS certificates of sites on port 443. The alert threshold is configurable.',
  'Sauvegardes planifiées activées et sauvegardes en échec.': 'Enabled scheduled backups and failed backups.',
  'Aucun service installé à surveiller.': 'No installed service to monitor.',
  'Aucun site connu. Ajoutez un domaine dans Domaines ou installez un service avec un domaine.':
    'No known site. Add a domain in Domains or install a service with a domain.',
  'Aucun certificat à vérifier.': 'No certificate to check.',
  'Aucune sauvegarde planifiée active ni sauvegarde en échec.': 'No enabled scheduled backup or failed backup.',

  // Targets / statuses
  Avertissement: 'Warning',
  Alerte: 'Alert',
  '{days} jour restant': '{days} day left',
  '{days} jours restants': '{days} days left',
  Inconnu: 'Unknown',
  'Vérifié {when}': 'Checked {when}',
  'dans un instant': 'in a moment',
  'dans {min} min': 'in {min} min',
  'dans {hours} h': 'in {hours} h',
  'dans {days} j': 'in {days} d',

  // Toasts and validation
  'Chargement de la surveillance impossible': 'Unable to load monitoring',
  'Vérification terminée': 'Check complete',
  '{count} cible(s) contrôlée(s), {alerts} alerte(s) active(s).': '{count} target(s) checked, {alerts} active alert(s).',
  'Vérification impossible': 'Unable to run check',
  'Valeur invalide': 'Invalid value',
  'L’intervalle de surveillance doit être entre 1 et 1440 minutes.': 'The monitoring interval must be between 1 and 1440 minutes.',
  'Le seuil d’alerte des certificats doit être entre 1 et 90 jours.': 'The certificate alert threshold must be between 1 and 90 days.',
  'Surveillance enregistrée': 'Monitoring settings saved',
  'Contrôle toutes les {interval} minute(s), alerte certificat à {days} jour(s).':
    'Check every {interval} minute(s), certificate alert at {days} day(s).',
  'Enregistrement impossible': 'Unable to save',
  'Surveillance automatique activée': 'Automatic monitoring enabled',
  'Surveillance automatique désactivée': 'Automatic monitoring disabled',
  'Mise à jour impossible': 'Unable to update',
  'Marquage impossible': 'Unable to mark as read',

  // Page header / summary
  Surveillance: 'Monitoring',
  'Surveillance régulière des services installés, des sites, des certificats TLS et des sauvegardes. Les contrôles s’exécutent tant que NX-UTILITAIRE est ouvert.':
    'Regular monitoring of installed services, sites, TLS certificates and backups. Checks run while NX-UTILITAIRE is open.',
  'Tout marquer comme lu': 'Mark all as read',
  'Vérifier maintenant': 'Check now',
  'La surveillance automatique est désactivée. La vérification manuelle reste disponible.':
    'Automatic monitoring is disabled. Manual checking remains available.',
  'Alertes actives': 'Active alerts',
  'Service arrêté, site ou certificat, sauvegarde': 'Stopped service, site or certificate, backup',
  'Aucune alerte': 'No alerts',
  'Cibles OK': 'OK targets',
  '{count} inconnue(s)': '{count} unknown',
  'Dernier contrôle': 'Last check',
  Jamais: 'Never',
  'Lancez une vérification': 'Run a check',
  'Prochain contrôle': 'Next check',
  Bientôt: 'Soon',
  Désactivée: 'Disabled',
  'Toutes les {minutes} min': 'Every {minutes} min',
  'Surveillance automatique arrêtée': 'Automatic monitoring stopped',

  // Notifications card
  Notifications: 'Notifications',
  'Alertes enregistrées : service arrêté, site indisponible, certificat proche de l’expiration ou expiré, sauvegarde en échec.':
    'Recorded alerts: stopped service, unavailable site, certificate close to expiry or expired, failed backup.',
  '{count} non lue': '{count} unread',
  '{count} non lues': '{count} unread',
  'Aucune notification pour le moment. Les alertes apparaissent après un contrôle.':
    'No notifications yet. Alerts appear after a check.',
  'Non lue': 'Unread',
  'Marquer lu': 'Mark as read',

  // Settings card
  'Réglages de la surveillance': 'Monitoring settings',
  'Les contrôles s’exécutent uniquement quand l’application est ouverte. Les notifications Windows et les toasts suivent le réglage « Notifications » dans Paramètres.':
    'Checks run only while the application is open. Windows notifications and toasts follow the “Notifications” setting in Settings.',
  'Surveillance automatique': 'Automatic monitoring',
  'Vérifie régulièrement les services, les sites, les certificats et les sauvegardes en arrière-plan.':
    'Regularly checks services, sites, certificates and backups in the background.',
  'Intervalle entre deux contrôles (minutes)': 'Interval between checks (minutes)',
  'Entre 1 et 1440 minutes. Par défaut : 5 minutes.': 'Between 1 and 1440 minutes. Default: 5 minutes.',
  'Alerte certificat : seuil avant expiration (jours)': 'Certificate alert: threshold before expiry (days)',
  'Entre 1 et 90 jours. Par défaut : 14 jours.': 'Between 1 and 90 days. Default: 14 days.',
  'Enregistrer les réglages': 'Save settings',

  // Sections
  '{count} alerte': '{count} alert',
  '{count} alertes': '{count} alerts',
  '{count} cible': '{count} target',
  '{count} cibles': '{count} targets',
  Ouvrir: 'Open',

  // Backend-generated alerts (titles and fixed messages; dynamic templates are handled in Monitoring.tsx)
  'Service arrêté': 'Service stopped',
  'Service partiellement arrêté': 'Service partially stopped',
  'Site indisponible': 'Site unavailable',
  'Certificat expiré': 'Certificate expired',
  'Certificat proche de l’expiration': 'Certificate close to expiry',
  'Sauvegarde en échec': 'Backup failed',
  'Alerte de surveillance': 'Monitoring alert',
  'Échec de la sauvegarde': 'Backup failed',
  'Certificat valide.': 'Certificate valid.',
  'Certificat expiré.': 'Certificate expired.',
  'Aucun certificat présenté par le serveur.': 'No certificate presented by the server.'
}

export default monitoring
