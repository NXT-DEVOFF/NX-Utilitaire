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
  Play,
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
  play: Play,
  boxes: Boxes
}

// Monochrome tiles follow the active theme through semantic tokens.
export function SoftwareIcon({ icon, size = 'md' }: { icon: string; size?: 'sm' | 'md' | 'lg' }): JSX.Element {
  const Icon = ICONS[icon] ?? Boxes
  const dims = size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-14 w-14 rounded-lg' : 'h-11 w-11 rounded-lg'
  const iconSize = size === 'sm' ? 15 : size === 'lg' ? 26 : 20
  return (
    <div className={`flex shrink-0 items-center justify-center border border-line bg-overlay/[0.04] text-ink-soft ${dims}`}>
      <Icon size={iconSize} />
    </div>
  )
}
