import type { RefObject } from 'react'
import { shorten } from './core.ts'
import type { ChartKind, Plot } from './chartData.ts'

const width = 480
const pad = 18

function axis(data: number[], zero: boolean, percent = false) {
  const values = zero ? [0, ...data] : data
  let low = Math.min(...values)
  let high = Math.max(...values)
  if (percent && low >= 0 && high <= 100) {
    low = 0
    high = 100
  }
  if (low === high) {
    const gap = Math.abs(low) / 10 || 1
    if (!zero) low -= gap
    high += gap
  }
  const span = high - low
  // Do not display duplicate rounded tick labels for values that are
  // close together. Use fewer labels on long scientific or decimal scales.
  const positions = [low, low + span / 4, low + span / 2, low + (span * 3) / 4, high]
  const unique = [...new Set(positions)]
  let labels: string[] = []
  for (let precision = 4; precision <= 17; precision++) {
    labels = unique.map((value) => String(Number(value.toPrecision(precision))) + (percent ? '%' : ''))
    if (new Set(labels).size === unique.length) break
  }
  const longest = Math.max(...labels.map((s) => s.length))
  const ticks = unique
    .map((value, i) => ({ value, label: labels[i] }))
    .filter((_, i) => !i || i === unique.length - 1 || longest <= 7 || (longest <= 12 && i === 2))
  const fraction = (value: number) => (value - low) / span
  return { fraction, ticks, longest }
}

function title(text: string, max: number) {
  const suffix = text.match(/\s*(?:\([^)]+\)|\[[^\]]+\])$/)?.[0]
  return suffix && suffix.length < max / 2
    ? shorten(text.slice(0, -suffix.length), max - suffix.length) + suffix
    : shorten(text, max)
}

type Props = {
  plot: Plot
  kind: ChartKind
  active?: number
  focus: (row?: number) => void
  chart: RefObject<SVGSVGElement | null>
}

export function DataPlot({ plot, kind, active, focus, chart }: Props) {
  const { points, xLabel, yLabel, percentage } = plot
  const bar = kind === 'Bar'
  const height = bar ? 85 + Math.max(108, points.length * 32) : 228
  const top = 41
  const bottom = height - (bar ? 34 : 50)
  const data = points.filter((p) => p.y !== undefined)
  const ys = axis(
    data.map((p) => p.y!),
    bar,
    percentage,
  )
  const xs = bar
    ? undefined
    : axis(
        data.map((p) => p.x!),
        false,
      )
  const valueLabels = points.map(({ text, y }) =>
    text.length > 20 && y !== undefined ? String(y) : text || '—',
  )
  const left = bar ? 130 : Math.max(89, ys.longest * 8 + 16)
  const end =
    width -
    (bar
      ? Math.max(94, Math.max(...valueLabels.map((v) => v.length)) * 8 + 21)
      : Math.max(38, xs!.longest * 4 + 10))
  const across = (x: number) => left + (end - left) * (bar ? ys : xs!).fraction(x)
  const up = (y: number) => bottom - (bottom - top) * ys.fraction(y)
  const rowY = (i: number) => top + ((i + 0.5) * (bottom - top)) / points.length
  const heading = title(yLabel, 25) + ' by ' + title(xLabel, 25)
  const description = data.map((p) => p.label + ' · ' + p.text).join(', ')
  return (
    <svg
      ref={chart}
      className="plot-svg"
      width={width}
      height={height}
      viewBox={'0 0 ' + width + ' ' + height}
      role="img"
      aria-label={kind + ' chart of ' + yLabel + ' by ' + xLabel}
      fontFamily="Inter, Arial, sans-serif"
      fontSize={13}
      fill="var(--ink)"
      onMouseLeave={() => focus()}
    >
      <desc>{description}</desc>
      <rect width={width} height={height} fill="var(--elvet-content)" />
      <text x={pad} y="24" fontWeight="600" fontSize="14">
        {heading}
      </text>
      {ys.ticks.map(({ value, label }, i) => {
        const x = bar ? across(value) : left
        const y = bar ? top : up(value)
        return (
          <g key={i}>
            <line
              x1={x}
              y1={y}
              x2={bar ? x : end}
              y2={bar ? bottom : y}
              stroke="var(--rule)"
              strokeWidth={1}
            />
            <text
              x={bar ? x : left - 9}
              y={bar ? bottom + 20 : y + 4}
              textAnchor={bar ? 'middle' : 'end'}
              fill="var(--dim)"
              fontSize={12}
            >
              {label}
            </text>
          </g>
        )
      })}
      {bar ? (
        <line x1={across(0)} x2={across(0)} y1={top} y2={bottom} stroke="var(--dim)" strokeWidth={1} />
      ) : (
        <>
          <line x1={left} x2={end} y1={bottom} y2={bottom} stroke="var(--dim)" strokeWidth={1} />
          {xs!.ticks.map(({ value, label }, i) => (
            <text
              key={i}
              x={across(value)}
              y={bottom + 20}
              textAnchor="middle"
              fill="var(--dim)"
              fontSize={12}
            >
              {label}
            </text>
          ))}
          <text x={(left + end) / 2} y={height - 8} textAnchor="middle">
            {title(xLabel, 40)}
          </text>
        </>
      )}
      {kind === 'Line' &&
        points.map((point, i) => {
          const before = points[i - 1]
          if (before?.y === undefined || point.y === undefined) return null
          return (
            <line
              key={i}
              className="plot-segment"
              x1={across(before.x!)}
              y1={up(before.y)}
              x2={across(point.x!)}
              y2={up(point.y)}
              stroke="var(--plum)"
              strokeWidth={2.25}
            />
          )
        })}
      {points.map((point, i) => {
        const { row, x, y, label, text } = point
        const at = rowY(i)
        const colour = active === row ? 'var(--plot-active)' : 'var(--plum)'
        return (
          <g key={row} onMouseEnter={() => focus(row)}>
            <title>{label + ' · ' + (text || 'No value')}</title>
            {bar ? (
              <>
                <rect x={0} width={width} y={at - 15} height={30} fill="transparent" />
                <text x={left - 12} y={at + 4} textAnchor="end">
                  {shorten(label, 16)}
                </text>
                {y !== undefined && (
                  <rect
                    x={Math.min(across(y), across(0))}
                    width={Math.abs(across(y) - across(0))}
                    y={at - 9}
                    height={18}
                    rx={2}
                    fill={colour}
                  />
                )}
                <text x={end + 13} y={at + 4} fontWeight="600" fill={colour}>
                  {valueLabels[i]}
                </text>
              </>
            ) : (
              y !== undefined && (
                <circle
                  cx={across(x!)}
                  cy={up(y)}
                  r={active === row ? 6 : 4.5}
                  fill={colour}
                  stroke="var(--elvet-content)"
                  strokeWidth={1.5}
                />
              )
            )}
          </g>
        )
      })}
    </svg>
  )
}

// Export the local SVG without any document references, stylesheets or URLs.
export async function plotPng(chart: SVGSVGElement) {
  const standalone = chart.cloneNode(true) as SVGSVGElement
  const styles = getComputedStyle(chart)
  for (const name of ['--ink', '--dim', '--rule', '--plum', '--elvet-content', '--plot-active']) {
    standalone.style.setProperty(name, styles.getPropertyValue(name))
  }
  standalone.style.colorScheme = styles.colorScheme
  const { width, height } = chart.viewBox.baseVal
  standalone.setAttribute('width', String(width * 2))
  standalone.setAttribute('height', String(height * 2))
  const xml = new XMLSerializer().serializeToString(standalone)
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width * 2
    canvas.height = height * 2
    canvas.getContext('2d')!.drawImage(img, 0, 0)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('Could not render chart.')))),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
