import { atom, read, update } from 'claude-code'
import type { Register, SessionCost, SessionRateLimit } from 'claude-code'

import type { Reading, Window } from '../types'

const reading = atom({ plugin: 'usage-band', key: 'reading' } as const, null)
const now = atom({ plugin: 'usage-band', key: 'now' } as const, 0)

const LABELS: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

export const toReading = (rateLimits: SessionRateLimit[], cost?: SessionCost): Reading => ({
  windows: rateLimits
    .filter(r => r.kind in LABELS)
    .map(r => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt ? Date.parse(r.resetsAt) : null })),
  usd: cost?.usd ?? null,
})

export const left = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(s / 60)
  const ss = `${String(s % 60).padStart(2, '0')}s`
  if (m < 10) return `${m}m${ss}`
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const mm = `${String(m % 60).padStart(2, '0')}m`
  if (h < 24) return `${h}h${mm}`
  return `${Math.floor(h / 24)}d ${h % 24}h${mm}`
}

export const bar = (pct: number): string => {
  const full = Math.max(0, Math.min(5, Math.floor(pct / 20)))
  return '▰'.repeat(full) + '▱'.repeat(5 - full)
}

export const tone = (pct: number) => (pct >= 80 ? 'error' : pct >= 50 ? 'warning' : 'success')

export const segment = (w: Window, at: number): string => {
  let s = `${LABELS[w.kind]} ${bar(w.pct)} ${Math.round(w.pct)}%`
  if (w.resetsAt != null) s += ` · ${left(w.resetsAt - at)} left`
  return s
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const u = await $.session.usage()
    await update($, reading, () => toReading(u.rateLimits, u.cost))
    const t = await $.clock.now()
    await update($, now, () => t)
    // redraw every second so the countdowns tick between turns
    $.clock.every(1_000, async () => {
      const t2 = await $.clock.now()
      await update($, now, () => t2)
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await update($, reading, () => toReading(e.rateLimits, e.cost))
    const t = await $.clock.now()
    await update($, now, () => t)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const r = await read($, reading)
    const at = await read($, now)
    if (e.props.hasSurvey || !r || (r.windows.length === 0 && r.usd == null)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        {r.windows.map(w => (
          <Text key={w.kind} color={tone(w.pct)}>
            {segment(w, at)}
            {'  |  '}
          </Text>
        ))}
        {/* cost is the engine's estimate, not the bill */}
        {r.usd != null ? <Text dimColor>~${r.usd.toFixed(2)} session (est.)</Text> : null}
      </Box>
    )
  })
}
