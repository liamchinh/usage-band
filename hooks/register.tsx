import { atom, read, update } from 'claude-code'
import type { Register, SessionCost, SessionRateLimit } from 'claude-code'

import type { Pending, Reading, Turn, Window } from '../types'

const reading = atom({ plugin: 'usage-band', key: 'reading' } as const, null)
const now = atom({ plugin: 'usage-band', key: 'now' } as const, 0)
const pending = atom({ plugin: 'usage-band', key: 'pending' } as const, null)
const details = atom({ plugin: 'usage-band', key: 'details' } as const, false)

// history lives in the plugin store so it survives sessions and reloads
const TURNS = 'turns'
const KEEP = 100

const LABELS: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

export const toReading = (rateLimits: SessionRateLimit[], cost?: SessionCost): Reading => ({
  windows: rateLimits
    .filter(r => r.kind in LABELS)
    .map(r => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt ? Date.parse(r.resetsAt) : null })),
  usd: cost?.usd ?? null,
})

// rate limits can come back empty (just after a reload or a window reset), so keep the last windows seen
export const merge = (prev: Reading | null, next: Reading): Reading =>
  next.windows.length === 0 && prev ? { ...next, windows: prev.windows } : next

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

const round1 = (n: number) => Math.round(n * 10) / 10

// Points of one window a prompt took; a window that reset in between counts from 0, an unknown one is null
export const delta = (before: Reading, after: Reading, kind: string): number | null => {
  const a = after.windows.find(w => w.kind === kind)
  const b = before.windows.find(w => w.kind === kind)
  if (!a || !b) return null
  return round1(a.resetsAt !== b.resetsAt ? a.pct : a.pct - b.pct)
}

export const toTurn = (p: Pending, after: Reading, at: number): Turn => ({
  at,
  model: p.model,
  effort: p.effort,
  d5h: delta(p.before, after, 'five_hour'),
  d7d: delta(p.before, after, 'seven_day'),
  usd: after.usd != null && p.before.usd != null ? Math.max(0, after.usd - p.before.usd) : null,
  prompt: p.prompt,
})

export type Summary = { key: string; n: number; avg5h: number | null; avg7d: number | null; avgUsd: number | null }

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null)
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null
}

// Average cost per prompt for each model + effort pair, most used first
export const summarize = (turns: Turn[]): Summary[] => {
  const groups = new Map<string, Turn[]>()
  for (const t of turns) {
    const key = `${t.model} ${t.effort}`
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  return [...groups].map(([key, ts]) => ({
    key,
    n: ts.length,
    avg5h: avg(ts.map(t => t.d5h)),
    avg7d: avg(ts.map(t => t.d7d)),
    avgUsd: avg(ts.map(t => t.usd)),
  })).sort((a, b) => b.n - a.n)
}

// points spent, shown as taken off the window
const pts = (n: number | null) => (n == null ? '?' : `-${n.toFixed(1)}%`)
const usd = (n: number | null) => (n == null ? '?' : `$${n.toFixed(2)}`)
const hhmm = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// cut in code too: the desktop surface does not always clip a long Text to its box
const PROMPT_CHARS = 28
export const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}

const asTurns =(v: unknown): Turn[] => (Array.isArray(v) ? (v as Turn[]) : [])

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const u = await $.session.usage()
    await update($, reading, prev => merge(prev, toReading(u.rateLimits, u.cost)), { lasts: 'transcript' })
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
    await update($, reading, prev => merge(prev, toReading(e.rateLimits, e.cost)), { lasts: 'transcript' })
    const t = await $.clock.now()
    await update($, now, () => t)
    return next(e)
  })

  // main loop only: subagent turns are part of the prompt that spawned them
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const before = (await read($, reading)) ?? { windows: [], usd: null }
      const model = await $.session.model()
      await update($, pending, () => ({ before, model, effort: '-', prompt: e.text.slice(0, 80) }))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const effort = e.effort == null ? '-' : String(e.effort)
      await update($, pending, p => (p ? { ...p, model: e.model, effort } : p))
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const p = e.agentId === undefined ? await read($, pending) : null
    if (p) {
      const u = await $.session.usage()
      // raw reading, not merged: an empty one gives an unknown delta instead of 0
      const turn = toTurn(p, toReading(u.rateLimits, u.cost), await $.clock.now())
      const turns = asTurns(await $.store.get(TURNS))
      await $.store.set(TURNS, [...turns, turn].slice(-KEEP))
      await update($, pending, () => null)
      await update($, reading, prev => merge(prev, toReading(u.rateLimits, u.cost)), { lasts: 'transcript' })
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const r = await read($, reading)
    const at = await read($, now)
    if (e.props.hasSurvey || !r || (r.windows.length === 0 && r.usd == null)) return next(e)
    const open = await read($, details)
    const { Box, Text, Button } = $.ui.resolve(e)
    const toggle = () => update($, details, d => !d)

    const line = (
      <Box flexDirection="row" alignItems="center">
        {r.windows.map(w => (
          <Text key={w.kind} color={tone(w.pct)}>
            {segment(w, at)}
            {'  |  '}
          </Text>
        ))}
        {/* cost is the engine's estimate, not the bill */}
        {r.usd != null ? <Text dimColor>~${r.usd.toFixed(2)} session (est.)</Text> : null}
        <Box flexGrow={1} />
        <Button key="usage-details" plain label={open ? 'Hide usage' : 'Usage log'} onPress={toggle} />
      </Box>
    )
    if (!open) return line

    const turns = asTurns(await $.store.get(TURNS))
    const clear = async () => {
      await $.store.set(TURNS, [])
      const t = await $.clock.now()
      await update($, now, () => t) // the store is not watched, so nudge a redraw
    }
    // flexShrink 0: a long prompt in the last column must not squeeze the fixed columns out of line
    const cell = (w: number, s: string, dim = false) => (
      <Box width={w} flexShrink={0}>
        <Text dimColor={dim} wrap="truncate-end">
          {s}
        </Text>
      </Box>
    )
    const divider = (
      <Text dimColor wrap="truncate-end">
        {'─'.repeat(e.props.bodyColumns)}
      </Text>
    )
    // sections are spaced by the outer gap; rows inside a section stay tight
    return (
      <Box flexDirection="column" gap={1}>
        {line}
        {divider}
        <Box flexDirection="column">
          <Text bold>By model · effort (average per prompt)</Text>
          {turns.length === 0 ? <Text dimColor>No prompts recorded yet</Text> : null}
          {summarize(turns).map(s => (
            <Box key={s.key} flexDirection="row" gap={2}>
              {cell(24, s.key.replace(/^claude-/, ''))}
              {cell(10, `${s.n} prompt${s.n === 1 ? '' : 's'}`, true)}
              {cell(10, `5h ${pts(s.avg5h)}`)}
              {cell(10, `7d ${pts(s.avg7d)}`)}
              {cell(8, usd(s.avgUsd), true)}
            </Box>
          ))}
        </Box>
        {turns.length > 0 ? (
          <Box flexDirection="column">
            <Text bold>Recent prompts</Text>
            {turns
              .slice(-5)
              .reverse()
              .map((t, i) => (
                <Box key={`${t.at}-${i}`} flexDirection="row" gap={2}>
                  {cell(5, hhmm(t.at), true)}
                  {cell(24, `${t.model.replace(/^claude-/, '')} ${t.effort}`)}
                  {cell(10, `5h ${pts(t.d5h)}`)}
                  {cell(10, `7d ${pts(t.d7d)}`)}
                  {cell(8, usd(t.usd), true)}
                  {/* minWidth 0 lets the box shrink below its text, hidden clips what is left */}
                  <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
                    <Text dimColor wrap="truncate-end">
                      {clip(t.prompt, PROMPT_CHARS)}
                    </Text>
                  </Box>
                </Box>
              ))}
          </Box>
        ) : null}
        {turns.length > 0 ? (
          <Box flexDirection="row">
            <Box flexGrow={1} />
            <Button key="usage-clear" plain label="Clear log" onPress={clear} />
          </Box>
        ) : null}
      </Box>
    )
  })
}
