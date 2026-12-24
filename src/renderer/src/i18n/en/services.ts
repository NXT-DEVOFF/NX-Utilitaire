const services: Record<string, string> = {
  'En service': 'Running',
  Arrêté: 'Stopped',
  Partiel: 'Partial',
  Inconnu: 'Unknown',

  'Chargement des services impossible': 'Unable to load services',
  'démarré': 'started',
  'arrêté': 'stopped',
  'redémarré': 'restarted',
  'Action effectuée': 'Action completed',
  '{software} {action} sur « {vps} ».': '{software} {action} on “{vps}”.',
  'Action impossible': 'Action failed',
  'Statut indisponible': 'Status unavailable',
  'Erreur : {message}': 'Error: {message}',
  'Mises à jour disponibles': 'Updates available',
  'Un service dispose d’une version plus récente. Utilisez « Mettre à jour » pour l’installer.':
    'One service has a newer version. Use “Update” to install it.',
  '{count} services disposent d’une version plus récente. Utilisez « Mettre à jour » pour les installer.':
    '{count} services have a newer version. Use “Update” to install them.',
  'Vérification partielle': 'Partial check',
  'Un service n’a pas pu être vérifié (source officielle injoignable).': 'One service could not be checked (official source unreachable).',
  '{count} services n’ont pas pu être vérifiés (source officielle injoignable).': '{count} services could not be checked (official source unreachable).',
  'Services à jour': 'Services up to date',
  'Aucune version plus récente détectée. Les piles Docker Compose peuvent être mises à jour avec « Mettre à jour l’image ».':
    'No newer version detected. Docker Compose stacks can be updated with “Update image”.',
  'Vérification impossible': 'Unable to check updates',
  'Service désinstallé': 'Service uninstalled',
  '{software} a été retiré de « {vps} ».': '{software} was removed from “{vps}”.',
  'Images mises à jour': 'Images updated',
  'Mise à jour effectuée': 'Update completed',
  '{software} a été recréé avec les dernières images sur « {vps} ».': '{software} was recreated with the latest images on “{vps}”.',
  '{software} a été mis à jour ({from} → {to}) sur « {vps} ». Sauvegarde créée dans /var/backups/nx-utilitaire.':
    '{software} was updated ({from} → {to}) on “{vps}”. Backup created in /var/backups/nx-utilitaire.',
  '{software} a été mis à jour sur « {vps} ».': '{software} was updated on “{vps}”.',
  'Désinstallation impossible': 'Uninstall failed',
  'Mise à jour impossible': 'Update failed',

  'Services réellement installés sur vos VPS. Le statut, les versions et les journaux sont interrogés en direct par SSH.':
    'Services actually installed on your VPS. Status, versions and logs are queried live over SSH.',
  'Actualiser les statuts': 'Refresh statuses',
  'Vérifier les mises à jour': 'Check for updates',
  'Aucun service installé': 'No services installed',
  'Les logiciels installés avec succès apparaissent ici. Vous pourrez démarrer, arrêter, redémarrer, consulter les journaux et désinstaller les services compatibles.':
    'Successfully installed software appears here. You can start, stop, restart, view logs and uninstall compatible services.',
  'Ouvrir le catalogue': 'Open catalog',

  'Mise à jour {from} → {to}': 'Update {from} → {to}',
  'Installé le {date}': 'Installed on {date}',
  'Mis à jour le {date}': 'Updated on {date}',
  'Dernière version officielle : {version}': 'Latest official version: {version}',
  'version installée : {version}': 'installed version: {version}',
  'Vérification des versions impossible : {error}': 'Unable to check versions: {error}',

  Démarrer: 'Start',
  Arrêter: 'Stop',
  Redémarrer: 'Restart',
  Statut: 'Status',
  Journaux: 'Logs',
  'Mettre à jour': 'Update',
  'Mise à jour manuelle': 'Manual update',
  'Mise à jour automatique non prise en charge pour ce logiciel. Utilisez la procédure manuelle sur le VPS.':
    'Automatic updates are not supported for this software. Use the manual procedure on the VPS.',
  'Mettre à jour l’image': 'Update image',
  'Récupère la dernière image officielle et recrée les conteneurs. Les volumes, données et fichiers de configuration sont conservés.':
    'Pulls the latest official image and recreates containers. Volumes, data and configuration files are kept.',
  'À jour': 'Up to date',
  'Aucune version plus récente détectée. Utilisez « Vérifier les mises à jour » pour actualiser.':
    'No newer version detected. Use “Check for updates” to refresh.',
  Désinstaller: 'Uninstall',
  'Désinstallation manuelle': 'Manual uninstall',
  'Désinstallation non proposée pour ce logiciel (base de données ou service partagé comme Docker). Utilisez la procédure manuelle sur le VPS.':
    'Uninstall is not offered for this software (database or shared service such as Docker). Use the manual procedure on the VPS.',

  'Journaux — {name}': 'Logs — {name}',
  '{vps} · 150 dernières lignes · secrets masqués': '{vps} · last 150 lines · secrets masked',
  Fermer: 'Close',

  'Désinstaller ce service ?': 'Uninstall this service?',
  'Mettre à jour ce service ?': 'Update this service?',
  'Arrêter ce service ?': 'Stop this service?',
  'Redémarrer ce service ?': 'Restart this service?',
  'sera supprimé de': 'will be removed from',
  ': conteneurs, volumes Docker et répertoire de la pile seront retirés. Cette action est irréversible.':
    ': containers, Docker volumes and the stack directory will be deleted. This action is irreversible.',
  ': le service sera arrêté et retiré avec ses fichiers et configurations dédiés. Les autres services et les bases de données ne sont pas supprimés. Cette action est irréversible.':
    ': the service will be stopped and removed with its dedicated files and configuration. Other services and databases are not deleted. This action is irreversible.',
  'va télécharger les dernières images officielles et recréer ses conteneurs sur':
    'will pull the latest official images and recreate its containers on',
  '. Les volumes, données et fichiers de configuration ne sont pas supprimés. Les conteneurs seront démarrés si nécessaire ; une courte interruption est possible.':
    '. Volumes, data and configuration files are not deleted. Containers will be started if needed; a short interruption is possible.',
  'sera mis à jour de la version': 'will be updated from version',
  vers: 'to',
  sur: 'on',
  '. Une sauvegarde complète (base « panel », .env et fichiers) sera d’abord créée dans':
    '. A full backup (“panel” database, .env and files) will first be created in',
  'Les fichiers 1.x seront conservés dans': 'The 1.x files will be kept in',
  'pour permettre un retour arrière.': 'to allow a rollback.',
  'Le panel sera mis en maintenance, redémarré puis vérifié (services, version et accès web). La configuration et les données sont conservées ; une courte interruption est possible.':
    'The panel will be put into maintenance mode, restarted and then checked (services, version and web access). Configuration and data are kept; a short interruption is possible.',
  '. La configuration et les données sont conservées. Une courte interruption est possible.':
    '. Configuration and data are kept. A short interruption is possible.',
  'Le service': 'The service',
  'sera arrêté sur': 'will be stopped on',
  '. Les sites ou panels qui en dépendent deviendront indisponibles jusqu’au redémarrage.':
    '. Sites or panels that depend on it will be unavailable until it is started again.',
  'sera redémarré sur': 'will be restarted on',
  '. Une courte interruption est possible.': '. A short interruption is possible.'
}

export default services
