import type { Language } from '@shared/types'

type Translate = (source: string, vars?: Record<string, string | number>) => string

/**
 * Monitoring messages, activities and notifications are produced and stored by the backend
 * in French. Exact strings use the dictionary; known dynamic templates are rewritten here
 * so that user data (names, labels, dates) stays untouched.
 */
export function localizeMonitoringText(rawInput: string, language: Language, tr: Translate): string {
  if (!rawInput || language !== 'en') return rawInput
  const raw = rawInput
  const direct = tr(raw)
  if (direct !== raw) return direct
  const translateDetail = (detail: string): string => {
    const translated = tr(detail)
    return translated === detail ? detail : translated
  }
  let s = raw
  s = s.replace(/^Le site (.+) est disponible \((.*)\)\.$/, (_, name: string, detail: string) => `The site ${name} is available (${detail}).`)
  s = s.replace(/^Le site (.+) ne répond pas(?: \((.*)\))?\.$/, (_, name: string, detail?: string) => `The site ${name} is not responding${detail ? ` (${detail})` : ''}.`)
  s = s.replace(/^Certificat TLS non vérifié pour (.+) : date d’expiration illisible\.$/, (_, name: string) => `TLS certificate not checked for ${name}: unreadable expiry date.`)
  s = s.replace(/^Certificat TLS non vérifié pour (.+?) : (.+)\.$/, (_, name: string, reason: string) => {
    const translated = tr(reason)
    return `TLS certificate not checked for ${name}: ${translated}.`
  })
  s = s.replace(/^Certificat TLS non vérifié pour (.+)\.$/, (_, name: string) => `TLS certificate not checked for ${name}.`)
  s = s.replace(/^Expire le (.+)$/, (_, rest: string) => `Expires on ${rest}`)
  s = s.replace(/^Le certificat de (.+) est expiré depuis (\d+) jour\(s\)\.$/, (_, name: string, days: string) => `The certificate for ${name} expired ${days} day(s) ago.`)
  s = s.replace(/^Le certificat de (.+) expire dans (\d+) jour\(s\) \(seuil d’alerte : (\d+) jours\)\.$/, (_, name: string, days: string, threshold: string) => `The certificate for ${name} expires in ${days} day(s) (alert threshold: ${threshold} days).`)
  s = s.replace(/^Certificat valide pour (.+) \((\d+) jour\(s\) restants\)\.$/, (_, name: string, days: string) => `Valid certificate for ${name} (${days} day(s) remaining).`)
  s = s.replace(/^Le service (.+) est partiellement arrêté sur « (.+) »\.$/, (_, name: string, vps: string) => `The ${name} service is partially stopped on “${vps}”.`)
  s = s.replace(/^Le service (.+) est arrêté sur « (.+) »\.$/, (_, name: string, vps: string) => `The ${name} service is stopped on “${vps}”.`)
  s = s.replace(/^Le service (.+) est actif sur « (.+) »\.$/, (_, name: string, vps: string) => `The ${name} service is running on “${vps}”.`)
  s = s.replace(/^État du service (.+) indisponible sur « (.+) »\.$/, (_, name: string, vps: string) => `Status of the ${name} service is unavailable on “${vps}”.`)
  s = s.replace(/^La sauvegarde planifiée « (.+) » a été désactivée sur « (.+) » : (.+)$/, (_, label: string, vps: string, detail: string) => `The scheduled backup “${label}” was disabled on “${vps}”: ${detail}`)
  s = s.replace(/^La sauvegarde planifiée « (.+) » a échoué sur « (.+) » : (.+)$/, (_, label: string, vps: string, detail: string) => `The scheduled backup “${label}” failed on “${vps}”: ${detail}`)
  s = s.replace(/^La sauvegarde planifiée « (.+) » a échoué sur « (.+) »( : .+)?\.$/, (_, label: string, vps: string, detail?: string) => `The scheduled backup “${label}” failed on “${vps}”${detail ?? ''}.`)
  s = s.replace(/^La dernière sauvegarde planifiée « (.+) » a réussi sur « (.+) »\.$/, (_, label: string, vps: string) => `The last scheduled backup “${label}” succeeded on “${vps}”.`)
  s = s.replace(/^Aucune exécution enregistrée pour la sauvegarde planifiée « (.+) » sur « (.+) »\.$/, (_, label: string, vps: string) => `No run recorded for the scheduled backup “${label}” on “${vps}”.`)
  s = s.replace(/^La sauvegarde « (.+) » est en échec sur « (.+) » : (.+)\.$/, (_, label: string, vps: string, detail: string) => `The backup “${label}” failed on “${vps}”: ${translateDetail(detail)}.`)
  s = s.replace(/^La sauvegarde « (.+) » sur « (.+) » a échoué : (.+)$/, (_, label: string, vps: string, detail: string) => `The backup “${label}” on “${vps}” failed: ${detail}`)
  s = s.replace(/^Le téléchargement de la sauvegarde « (.+) » sur « (.+) » est corrompu \(empreinte différente\)\.$/, (_, label: string, vps: string) => `Downloading the backup “${label}” on “${vps}” failed: the file is corrupted (hash mismatch).`)
  s = s.replace(/^La vérification de la sauvegarde « (.+) » sur « (.+) » a échoué : (.+)$/, (_, label: string, vps: string, detail: string) => `Verifying the backup “${label}” on “${vps}” failed: ${translateDetail(detail)}`)
  s = s.replace(/^Dernière tentative : (.+)$/, (_, when: string) => `Last attempt: ${when}`)
  s = s.replace(/^Dernière exécution : (.+)$/, (_, when: string) => `Last run: ${when}`)
  s = s.replace(/^Créée le (.+)$/, (_, when: string) => `Created on ${when}`)
  return s
}

/** Backend activity messages and monitoring alert activities (stored in French). */
export function localizeActivityText(rawInput: string, language: Language, tr: Translate): string {
  if (!rawInput || language !== 'en') return rawInput
  const raw = rawInput
  const monitoring = localizeMonitoringText(raw, language, tr)
  if (monitoring !== raw) return monitoring
  const direct = tr(raw)
  if (direct !== raw) return direct
  let s = raw
  const resolved: Record<string, string> = { Service: 'Service', Site: 'Site', Certificat: 'Certificate', Sauvegarde: 'Backup' }
  s = s.replace(/^(Service|Site|Certificat|Sauvegarde) rétabli : (.+?)( sur « (.+) »)?\.$/, (_, kind: string, name: string, _v: string, vps?: string) => {
    return `${resolved[kind]} restored: ${name}${vps ? ` on “${vps}”` : ''}.`
  })
  s = s.replace(/^VPS « (.+) » ajouté$/, (_, name: string) => `VPS “${name}” added`)
  s = s.replace(/^VPS « (.+) » supprimé$/, (_, name: string) => `VPS “${name}” deleted`)
  s = s.replace(/^Connexion réussie à « (.+) »$/, (_, name: string) => `Connected to “${name}”`)
  s = s.replace(/^Connexion SSH testée avec succès(?: : « (.+) »)?$/, (_, name?: string) => `SSH connection tested successfully${name ? `: “${name}”` : ''}`)
  s = s.replace(/^(Démarrage|Arrêt|Redémarrage) du service (.+) sur « (.+) »$/, (_, action: string, software: string, vps: string) => {
    const verb = action === 'Démarrage' ? 'started' : action === 'Arrêt' ? 'stopped' : 'restarted'
    return `${software} service ${verb} on “${vps}”`
  })
  s = s.replace(/^Service (.+) désinstallé de « (.+) »$/, (_, software: string, vps: string) => `Service ${software} uninstalled from “${vps}”`)
  s = s.replace(/^Images de (.+) mises à jour sur « (.+) »$/, (_, software: string, vps: string) => `${software} images updated on “${vps}”`)
  s = s.replace(/^(.+) mis à jour \((.+) → (.+)\) sur « (.+) »$/, (_, software: string, from: string, to: string, vps: string) => `${software} updated (${from} → ${to}) on “${vps}”`)
  s = s.replace(/^Installation de (.+) sur « (.+) » réussie$/, (_, software: string, vps: string) => `${software} installed successfully on “${vps}”`)
  s = s.replace(/^Installation de (.+) interrompue sur « (.+) »$/, (_, software: string, vps: string) => `${software} installation interrupted on “${vps}”`)
  s = s.replace(/^Échec de l’installation de (.+) sur « (.+) »$/, (_, software: string, vps: string) => `${software} installation failed on “${vps}”`)
  s = s.replace(/^Sauvegarde planifiée « (.+) » désactivée : (.+)$/, (_, label: string, detail: string) => `Scheduled backup “${label}” disabled: ${detail}`)
  s = s.replace(/^Sauvegarde planifiée « (.+) » échouée sur « (.+) » : (.+)$/, (_, label: string, vps: string, detail: string) => `Scheduled backup “${label}” failed on “${vps}”: ${detail}`)
  s = s.replace(/^Sauvegarde « (.+) » échouée sur « (.+) » : (.+)$/, (_, label: string, vps: string, detail: string) => `Backup “${label}” failed on “${vps}”: ${detail}`)
  s = s.replace(/^Sauvegarde « (.+) » créée sur « (.+) »$/, (_, label: string, vps: string) => `Backup “${label}” created on “${vps}”`)
  s = s.replace(/^Planification « (.+) » (créée|modifiée) pour « (.+) »$/, (_, label: string, verb: string, vps: string) => `Schedule “${label}” ${verb === 'créée' ? 'created' : 'updated'} for “${vps}”`)
  if (s !== raw) return s
  // Monitoring alert activity: "<French notification title> : <French message>".
  const colon = raw.indexOf(' : ')
  if (colon > 0) {
    const title = raw.slice(0, colon)
    const message = raw.slice(colon + 3)
    const localizedTitle = localizeMonitoringText(title, language, tr)
    if (localizedTitle !== title) return `${localizedTitle}: ${localizeMonitoringText(message, language, tr)}`
  }
  return raw
}

/** Domain / DNS / TLS / Cloudflare backend messages shown on the Domains and Catalog pages. */
export function localizeDomainText(rawInput: string, language: Language, tr: Translate): string {
  if (!rawInput || language !== 'en') return rawInput
  const raw = rawInput
  const direct = tr(raw)
  if (direct !== raw) return direct
  let s = raw
  s = s.replace(/^Aucun enregistrement A trouvé pour (.+?)( \(CNAME vers (.+)\))?\. Créez un enregistrement A vers l’adresse IP du VPS\.$/, (_, domain: string, cnamePart?: string) => `No A record found for ${domain}${cnamePart ?? ''}. Create an A record pointing to the VPS IP address.`)
  s = s.replace(/^(.+) résout vers (.+)\. Adresse publique du VPS inconnue : actualisez les informations du VPS\.$/, (_, domain: string, ips: string) => `${domain} resolves to ${ips}. The VPS public address is unknown: refresh the VPS information.`)
  s = s.replace(/^(.+) pointe bien vers (.+)\.$/, (_, domain: string, ip: string) => `${domain} correctly points to ${ip}.`)
  s = s.replace(/^(.+) pointe vers (.+) au lieu de (.+) \(adresse du VPS cible\)\.$/, (_, domain: string, ips: string, expected: string) => `${domain} points to ${ips} instead of ${expected} (target VPS address).`)
  s = s.replace(/^Port (\d+) ouvert \(test depuis ce poste\)$/, (_, port: string) => `Port ${port} open (tested from this computer)`)
  s = s.replace(/^Port (\d+) fermé ou filtré \(test depuis ce poste\)$/, (_, port: string) => `Port ${port} closed or filtered (tested from this computer)`)
  s = s.replace(/^Port (\d+) fermé \(test depuis ce poste\)$/, (_, port: string) => `Port ${port} closed (tested from this computer)`)
  s = s.replace(/^Certificat valide pour (.+), expire dans (\d+) jour\(s\)\.$/, (_, domain: string, days: string) => `Valid certificate for ${domain}, expires in ${days} day(s).`)
  s = s.replace(/^Le certificat n’est pas reconnu par une autorité de confiance \(auto-signé ou chaîne incomplète\)\.$/, () => `The certificate is not trusted by a certificate authority (self-signed or incomplete chain).`)
  s = s.replace(/^Certificat expiré depuis (\d+) jour\(s\)\.$/, (_, days: string) => `Certificate expired ${days} day(s) ago.`)
  s = s.replace(/^Certificat illisible : (.+)$/, (_, detail: string) => `Unreadable certificate: ${detail}`)
  s = s.replace(/^Le serveur n’a pas répondu sur le port 443\.$/, () => `The server did not respond on port 443.`)
  s = s.replace(/^Connexion TLS impossible : (.+)$/, (_, detail: string) => `TLS connection failed: ${detail}`)
  s = s.replace(/^Enregistrement A créé : (.+) → (.+) \(zone (.+), proxy Cloudflare désactivé\)\.$/, (_, domain: string, ip: string, zone: string) => `A record created: ${domain} → ${ip} (zone ${zone}, Cloudflare proxy disabled).`)
  s = s.replace(/^Enregistrement A mis à jour : (.+) → (.+) \(zone (.+), proxy Cloudflare désactivé\)\.$/, (_, domain: string, ip: string, zone: string) => `A record updated: ${domain} → ${ip} (zone ${zone}, Cloudflare proxy disabled).`)
  s = s.replace(/^Enregistrement A déjà correct : (.+) → (.+) \(zone (.+)\)\.$/, (_, domain: string, ip: string, zone: string) => `A record already correct: ${domain} → ${ip} (zone ${zone}).`)
  s = s.replace(/^Configuration Nginx et certificat SSL générés pour (.+) \(proxy vers (.+)\)\.$/, (_, domain: string, upstream: string) => `Nginx configuration and SSL certificate generated for ${domain} (proxy to ${upstream}).`)
  s = s.replace(/^Configuration Nginx générée pour (.+) \(HTTP, proxy vers (.+)\)\.$/, (_, domain: string, upstream: string) => `Nginx configuration generated for ${domain} (HTTP, proxy to ${upstream}).`)
  s = s.replace(/^Certificat renouvelé pour (.+) ; nouvelle expiration le (.+)\.$/, (_, domain: string, date: string) => `Certificate renewed for ${domain}; new expiry on ${date}.`)
  s = s.replace(/^Certificat renouvelé pour (.+)\.$/, (_, domain: string) => `Certificate renewed for ${domain}.`)
  return s
}

/** Installer step titles: dictionary keys plus the few dynamic titles. */
export function localizeStepTitle(rawInput: string, language: Language, tr: Translate): string {
  if (!rawInput || language !== 'en') return rawInput
  const direct = tr(rawInput)
  if (direct !== rawInput) return direct
  let s = rawInput
  s = s.replace(/^Mise à jour de (.+) vers (.+)$/, (_, software: string, version: string) => `Updating ${software} to ${version}`)
  s = s.replace(/^Vérification de l’accès (HTTPS|HTTP) par le domaine \(résolution locale\)$/, (_, scheme: string) => `Verifying ${scheme} domain access (local resolution)`)
  return s
}

/** Version labels and details generated by the installers (dates, branches, official image names). */
export function localizeCatalogText(rawInput: string, language: Language, tr: Translate): string {
  if (!rawInput || language !== 'en') return rawInput
  const direct = tr(rawInput)
  if (direct !== rawInput) return direct
  let s = rawInput
  s = s.replace(/^Publiée le (.+) — fichier PHP unique officiel$/, (_, date: string) => `Published on ${date} — official single PHP file`)
  s = s.replace(/^Publiée le (.+)$/, (_, date: string) => `Published on ${date}`)
  s = s.replace(/^(.+) \(branche (\d+\.x)\)$/, (_, version: string, branch: string) => `${version} (branch ${branch})`)
  s = s.replace(/^(.+) — image officielle (.+)$/, (_, name: string, image: string) => `${name} — official image ${image}`)
  s = s.replace(/^Dernière branche (.+) documentée sur (.+)$/, (_, branch: string, site: string) => `Latest ${branch} branch documented on ${site}`)
  s = s.replace(/^Dernière version stable publiée sur Docker Hub par (.+)$/, (_, publisher: string) => `Latest stable version published on Docker Hub by ${publisher}`)
  s = s.replace(/^Dernière version publiée sur Docker Hub — (.+)$/, (_, detail: string) => `Latest version published on Docker Hub — ${detail}`)
  s = s.replace(/^Dernière version stable publiée par (.+)$/, (_, publisher: string) => `Latest stable version published by ${publisher}`)
  s = s.replace(/^Dernière version publiée par (.+)$/, (_, publisher: string) => `Latest version published by ${publisher}`)
  return s
}

export const localizeBackendText = localizeActivityText
