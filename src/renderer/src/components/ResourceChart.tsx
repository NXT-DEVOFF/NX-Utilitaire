import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useI18n } from '../lib/i18n'

export interface ResourcePoint {
  t: string
  cpu: number
  ram: number
  disk: number
}

const HEIGHT = 240
const LEFT = 42
const RIGHT = 12
const TOP = 10
const BOTTOM = 24
const Y_TICKS = [0, 25, 50, 75, 100]

interface SeriesDef {
  key: 'cpu' | 'ram' | 'disk'
  labelKey: string
  color: string
  width: number
  fill: string
}

// Draw order: disk, then RAM, then CPU on top.
const SERIES: SeriesDef[] = [
  { key: 'disk', labelKey: 'Disque', color: 'var(--nx-chart-disk)', width: 1.5, fill: 'url(#gDisk)' },
  { key: 'ram', labelKey: 'RAM', color: 'var(--nx-chart-ram)', width: 1.5, fill: 'url(#gRam)' },
  { key: 'cpu', labelKey: 'CPU', color: 'var(--nx-chart-cpu)', width: 2, fill: 'url(#gCpu)' }
]
const TOOLTIP_SERIES = [SERIES[2], SERIES[1], SERIES[0]]

function linePath(points: { x: number; y: number }[]): string {
  if (!points.length) return ''
  let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const cx = ((a.x + b.x) / 2).toFixed(1)
    d += ` C${cx} ${a.y.toFixed(1)} ${cx} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
  }
  return d
}

/** Lightweight SVG area chart (3 series, 0–100 %) for the dashboard. */
export default function ResourceChart({ data }: { data: ResourcePoint[] }): JSX.Element {
  const { t } = useI18n()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = (): void => setWidth(el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // A single point is mirrored so the line spans the whole width.
  const points = useMemo(() => (data.length === 1 ? [data[0], data[0]] : data), [data])
  const plotW = Math.max(1, width - LEFT - RIGHT)
  const plotH = HEIGHT - TOP - BOTTOM
  const baseY = TOP + plotH
  const xAt = (i: number): number => LEFT + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW)
  const yAt = (value: number): number => TOP + plotH * (1 - Math.max(0, Math.min(100, value)) / 100)

  const series = useMemo(
    () =>
      SERIES.map((def) => {
        const coords = points.map((p, i) => ({ x: xAt(i), y: yAt(p[def.key]) }))
        const line = linePath(coords)
        const first = coords[0]
        const last = coords[coords.length - 1]
        const area = line && first && last ? `${line} L${last.x.toFixed(1)} ${baseY} L${first.x.toFixed(1)} ${baseY} Z` : ''
        return { ...def, line, area }
      }),
    // xAt/yAt depend only on points and the plot width.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, plotW]
  )

  const timeLabels = useMemo(() => {
    const n = points.length
    if (n === 0) return []
    // A single sample is mirrored across the plot: show its time only once.
    if (data.length <= 1) return [0]
    const indexes = Array.from(new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1]))
    // Skip labels that repeat the previous selected time (two samples in the same second).
    return indexes.filter((i, k) => k === 0 || points[i].t !== points[indexes[k - 1]].t)
  }, [points, data.length])

  const onMove = (e: MouseEvent<HTMLDivElement>): void => {
    if (points.length === 0 || width === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const rel = e.clientX - rect.left
    if (rel < LEFT || rel > width - RIGHT) {
      setHover(null)
      return
    }
    const idx = Math.round(((rel - LEFT) / plotW) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, idx)))
  }

  const hoverData = hover !== null ? data[Math.min(hover, data.length - 1)] : null
  const hoverX = hover !== null ? xAt(hover) : 0

  return (
    <div ref={wrapRef} className="relative h-full w-full min-w-0" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      {width > 0 ? (
        // Absolutely positioned: the SVG intrinsic width must not stop the card from shrinking.
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          className="absolute left-0 top-0 block"
          role="img"
          aria-label={t('Ressources en temps réel des VPS connectés')}
        >
          <defs>
            <linearGradient id="gCpu" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--nx-chart-cpu)" stopOpacity={0.26} />
              <stop offset="100%" stopColor="var(--nx-chart-cpu)" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="gRam" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--nx-chart-ram)" stopOpacity={0.22} />
              <stop offset="100%" stopColor="var(--nx-chart-ram)" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="gDisk" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--nx-chart-disk)" stopOpacity={0.25} />
              <stop offset="100%" stopColor="var(--nx-chart-disk)" stopOpacity={0} />
            </linearGradient>
          </defs>

          {Y_TICKS.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={width - RIGHT} y1={yAt(tick)} y2={yAt(tick)} stroke="var(--nx-chart-grid)" />
              <text x={LEFT - 8} y={yAt(tick) + 3} textAnchor="end" fontSize={10} fill="var(--nx-chart-muted)">
                {tick}%
              </text>
            </g>
          ))}

          {series.map((s) => (
            <g key={s.key}>
              {s.area ? <path d={s.area} fill={s.fill} /> : null}
              {s.line ? (
                <path d={s.line} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
              ) : null}
            </g>
          ))}

          {timeLabels.map((i, k) => {
            const p = points[i]
            if (!p) return null
            return (
              <text
                key={i}
                x={xAt(i)}
                y={HEIGHT - 6}
                textAnchor={k === 0 ? 'start' : k === timeLabels.length - 1 ? 'end' : 'middle'}
                fontSize={10}
                fill="var(--nx-chart-muted)"
              >
                {p.t}
              </text>
            )
          })}

          {hover !== null && hoverData ? (
            <g>
              <line x1={hoverX} x2={hoverX} y1={TOP} y2={baseY} stroke="var(--nx-chart-axis)" />
              {series.map((s) => (
                <circle key={s.key} cx={hoverX} cy={yAt(hoverData[s.key])} r={3} fill={s.color} stroke="var(--nx-chart-dot-stroke)" strokeWidth={1.5} />
              ))}
            </g>
          ) : null}
        </svg>
      ) : null}

      {hover !== null && hoverData ? (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-lg px-3 py-2 text-xs shadow-lg"
          style={{
            left: hoverX,
            transform: hoverX > width * 0.6 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
            background: 'var(--nx-chart-tooltip-bg)',
            border: '1px solid var(--nx-chart-tooltip-border)',
            color: 'var(--nx-chart-tooltip-text)'
          }}
        >
          <p className="mb-1 text-[10px]" style={{ color: 'var(--nx-chart-muted)' }}>
            {hoverData.t}
          </p>
          <div className="space-y-0.5">
            {TOOLTIP_SERIES.map((def) => (
              <div key={def.key} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: def.color }} />
                  {t(def.labelKey)}
                </span>
                <span className="font-semibold">{Math.round(hoverData[def.key])}%</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
