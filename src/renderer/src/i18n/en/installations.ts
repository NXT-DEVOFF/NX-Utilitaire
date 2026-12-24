const installations: Record<string, string> = {
  // Statuses and filters
  'En attente': 'Queued',
  'En cours': 'Running',
  'Terminé': 'Completed',
  Échec: 'Failed',
  Interrompu: 'Interrupted',
  Annulé: 'Cancelled',
  Simulation: 'Simulation',
  Toutes: 'All',
  Réussies: 'Succeeded',
  Échouées: 'Failed',
  Interrompues: 'Interrupted',
  Simulations: 'Simulations',

  // Log export header
  '# {software} {version} sur {vpsName}': '# {software} {version} on {vpsName}',
  '# Statut : {status} — {date}': '# Status: {status} — {date}',

  // Toasts
  'Chargement des installations impossible': 'Unable to load installations',
  'Détail indisponible': 'Details unavailable',
  'Action impossible': 'Action failed',
  'Journaux copiés': 'Logs copied',
  'Le contenu du terminal est dans le presse-papiers.': 'The terminal content is on the clipboard.',
  'Copie impossible': 'Unable to copy',
  'Journaux enregistrés': 'Logs saved',
  'Enregistrement impossible': 'Unable to save',
  'Annulation demandée': 'Cancellation requested',
  'La tâche va s’arrêter proprement.': 'The task will stop cleanly.',
  'Reprise lancée': 'Resume started',
  'L’installation reprend à l’étape en échec.': 'The installation resumes at the failed step.',
  'Installation supprimée': 'Installation deleted',

  // Page header / empty states
  Installations: 'Installations',
  'Terminal en temps réel, progression par étapes, reprise après interruption et journaux téléchargeables. Les secrets ne sont jamais écrits dans les journaux.':
    'Real-time terminal, step-by-step progress, resume after interruption and downloadable logs. Secrets are never written to logs.',
  'Nouvelle installation': 'New installation',
  'Aucune installation': 'No installations',
  'Choisissez un logiciel dans le catalogue, configurez-le et lancez l’installation. Le terminal affichera chaque étape en direct.':
    'Choose software in the catalog, configure it and start the installation. The terminal will show each step live.',
  'Ouvrir le catalogue': 'Open catalog',
  'Aucune installation dans ce filtre.': 'No installations in this filter.',
  ' · simulation': ' · simulation',
  'Sélectionnez une installation': 'Select an installation',
  'Choisissez une tâche dans la liste pour afficher le terminal et le résultat.': 'Choose a task in the list to show the terminal and result.',
  'Retour à la liste': 'Back to list',

  // Actions
  Annuler: 'Cancel',
  'Reprendre l’installation': 'Resume installation',
  Supprimer: 'Delete',

  // Progress and metadata
  'Préparation…': 'Preparing…',
  'En attente dans la file d’attente': 'Waiting in the queue',
  'Étape en échec : {step}': 'Failed step: {step}',
  'Simulation terminée': 'Simulation completed',
  'Installation terminée': 'Installation completed',
  'Étape {step}/{total} · {percent}%': 'Step {step}/{total} · {percent}%',
  Démarrée: 'Started',
  Terminée: 'Finished',
  Durée: 'Duration',
  Type: 'Type',

  // Error and success blocks
  'Installation interrompue — reprise possible': 'Installation interrupted — resume available',
  'Échec de l’installation': 'Installation failed',
  Information: 'Information',
  'Simulation terminée — aucune modification appliquée': 'Simulation completed — no changes applied',
  'Installation vérifiée et opérationnelle': 'Installation verified and operational',
  Adresse: 'Address',
  Administration: 'Administration',
  'E-mail administrateur': 'Administrator email',
  'Nom d’utilisateur': 'Username',
  'Version installée': 'Installed version',

  // Terminal
  Terminal: 'Terminal',
  'en direct': 'live',
  '{count} ligne': '{count} line',
  '{count} lignes': '{count} lines',
  Copier: 'Copy',
  Télécharger: 'Download',
  'Aucune sortie pour le moment.': 'No output yet.',

  // Delete confirmation
  'Supprimer cette installation ?': 'Delete this installation?',
  'L’entrée': 'The',
  ' et ses journaux seront supprimés de NX-UTILITAIRE. Le logiciel installé sur le VPS n’est pas touché. Utilisez la page Services pour désinstaller un service.':
    ' entry and its logs will be deleted from NX-UTILITAIRE. Software installed on the VPS is not affected. Use the Services page to uninstall a service.'
}

export default installations
