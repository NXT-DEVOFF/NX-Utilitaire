import React from 'react'
import {
  Activity,
  BarChart3,
  Box,
  Boxes,
  Cloud,
  Container,
  Database,
  Feather,
  Flame,
  Gamepad2,
  Gauge,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  RefreshCw,
  Route,
  Shield,
  Table2,
  Zap,
  type LucideIcon
} from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  gamepad: Gamepad2,
  feather: Feather,
  database: Database,
  zap: Zap,
  table: Table2,
  globe: Globe,
  route: Route,
  container: Container,
  layers: Layers,
  box: Box,
  refresh: RefreshCw,
  activity: Activity,
  'bar-chart': BarChart3,
  flame: Flame,
  gauge: Gauge,
  cloud: Cloud,
  shield: Shield,
  'hard-drive': HardDrive,
  'git-branch': GitBranch,
  boxes: Boxes
}

export function SoftwareIcon({ icon, color, size = 'md' }: { icon: string; color: string; size?: 'sm' | 'md' | 'lg' }): JSX.Element {
  const Icon = ICONS[icon] ?? Boxes
  const dims = size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-14 w-14 rounded-2xl' : 'h-11 w-11 rounded-xl'
  const iconSize = size === 'sm' ? 15 : size === 'lg' ? 26 : 20
  return (
    <div
      className={`flex shrink-0 items-center justify-center border ${dims}`}
      style={{ backgroundColor: `${color}1F`, borderColor: `${color}40`, color }}
    >
      <Icon size={iconSize} />
    </div>
  )
}
