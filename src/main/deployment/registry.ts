import type { InstallerModule } from '../../shared/interfaces/installer'
import { dockerComposeInstaller, dockerInstaller } from '../../../installers/docker'
import { mariadbInstaller } from '../../../installers/mariadb'
import { mysqlInstaller } from '../../../installers/mysql'
import { postgresqlInstaller } from '../../../installers/postgresql'
import { redisInstaller } from '../../../installers/redis'
import { nginxInstaller } from '../../../installers/nginx'
import { phpMyAdminInstaller } from '../../../installers/phpmyadmin'
import { adminerInstaller } from '../../../installers/adminer'
import { pterodactylInstaller } from '../../../installers/pterodactyl'
import { wingsInstaller } from '../../../installers/wings'
import { nginxProxyManagerInstaller } from '../../../installers/nginx-proxy-manager'
import { traefikInstaller } from '../../../installers/traefik'
import { caddyInstaller } from '../../../installers/caddy'
import { apacheInstaller } from '../../../installers/apache'
import { portainerInstaller } from '../../../installers/portainer'
import { watchtowerInstaller } from '../../../installers/watchtower'
import { dockgeInstaller } from '../../../installers/dockge'
import { uptimeKumaInstaller } from '../../../installers/uptime-kuma'
import { grafanaInstaller } from '../../../installers/grafana'
import { prometheusInstaller } from '../../../installers/prometheus'
import { netdataInstaller } from '../../../installers/netdata'
import { beszelInstaller } from '../../../installers/beszel'
import { nextcloudInstaller } from '../../../installers/nextcloud'
import { vaultwardenInstaller } from '../../../installers/vaultwarden'
import { wireguardInstaller } from '../../../installers/wireguard'
import { cloudflareTunnelInstaller } from '../../../installers/cloudflare-tunnel'
import { siloInstaller } from '../../../installers/silo'
import { giteaInstaller } from '../../../installers/gitea'
import { gitlabInstaller } from '../../../installers/gitlab'
import { jellyfinInstaller } from '../../../installers/jellyfin'
import { n8nInstaller } from '../../../installers/n8n'
import { featherPanelInstaller } from '../../../installers/featherpanel'

const modules: InstallerModule[] = [
  dockerInstaller,
  dockerComposeInstaller,
  mariadbInstaller,
  mysqlInstaller,
  postgresqlInstaller,
  redisInstaller,
  nginxInstaller,
  phpMyAdminInstaller,
  adminerInstaller,
  pterodactylInstaller,
  wingsInstaller,
  nginxProxyManagerInstaller,
  traefikInstaller,
  caddyInstaller,
  apacheInstaller,
  portainerInstaller,
  watchtowerInstaller,
  dockgeInstaller,
  uptimeKumaInstaller,
  grafanaInstaller,
  prometheusInstaller,
  netdataInstaller,
  beszelInstaller,
  nextcloudInstaller,
  vaultwardenInstaller,
  wireguardInstaller,
  cloudflareTunnelInstaller,
  siloInstaller,
  giteaInstaller,
  gitlabInstaller,
  jellyfinInstaller,
  n8nInstaller,
  featherPanelInstaller
]

export function getInstaller(id: string): InstallerModule {
  const mod = modules.find((m) => m.id === id)
  if (!mod) throw new Error(`Module d’installation introuvable : ${id}`)
  return mod
}

export function hasInstaller(id: string): boolean {
  return modules.some((m) => m.id === id)
}

export function listInstallers(): InstallerModule[] {
  return modules
}
