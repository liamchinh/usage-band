import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionCost, SessionPromptCache, SessionRateLimit } from 'claude-code'

import type { Pending, Reading, Sample, Turn, Window } from '../types'

const reading = atom({ plugin: 'usage-band', key: 'reading' } as const, null)
const now = atom({ plugin: 'usage-band', key: 'now' } as const, 0)
const pending = atom({ plugin: 'usage-band', key: 'pending' } as const, null)
const details = atom({ plugin: 'usage-band', key: 'details' } as const, false)
const samples = atom({ plugin: 'usage-band', key: 'samples' } as const, [])

// history lives in the plugin store so it survives sessions and reloads
const TURNS = 'turns'
const KEEP = 100
// highest threshold already toasted per window, so a toast is not repeated across sessions
const ALERTED = 'alerted'
const THRESHOLDS = [80, 95]

const LABELS: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

export const toReading = (rateLimits: SessionRateLimit[], cost?: SessionCost, cache?: SessionPromptCache): Reading => ({
  windows: rateLimits
    .filter(r => r.kind in LABELS)
    .map(r => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt ? Date.parse(r.resetsAt) : null })),
  usd: cost?.usd ?? null,
  cacheAt: cache?.expiresAt ?? null,
})

// rate limits can come back empty (just after a reload or a window reset), so keep the last windows seen
export const merge = (prev: Reading | null, next: Reading): Reading => ({
  ...next,
  windows: next.windows.length === 0 && prev ? prev.windows : next.windows,
  cacheAt: next.cacheAt ?? prev?.cacheAt ?? null,
})

// 5h readings of the current window from the last hour, enough to see the pace
const PACE_MS = 60 * 60_000
export const addSample = (xs: Sample[], s: Sample): Sample[] =>
  [...xs.filter(x => x.resetsAt === s.resetsAt && s.at - x.at <= PACE_MS), s].slice(-60)

// ms until the window reaches 100% at the pace of the samples; null without a rising pace over 5 minutes
export const forecast = (xs: Sample[], at: number): number | null => {
  const a = xs[0]
  const b = xs[xs.length - 1]
  if (!a || !b || b.at - a.at < 5 * 60_000 || b.pct <= a.pct) return null
  return Math.max(0, ((100 - b.pct) / (b.pct - a.pct)) * (b.at - a.at) - (at - b.at))
}

// the highest threshold newly crossed, or null
export const crossed = (done: number | undefined, pct: number): number | null =>
  THRESHOLDS.filter(t => pct >= t && t > (done ?? 0)).pop() ?? null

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
  if (w.resetsAt != null) s += ` ${left(w.resetsAt - at)}`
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

// A response reports the windows as they stood before its own request counted, so a prompt's
// points are only known at the next prompt's first response: until then the turn keeps its base
export const toTurn = (p: Pending, usdAfter: number | null, at: number): Turn => ({
  at,
  model: p.model,
  effort: p.effort,
  d5h: null,
  d7d: null,
  usd: usdAfter != null && p.usdBefore != null ? Math.max(0, usdAfter - p.usdBefore) : null,
  prompt: p.prompt,
  ...(p.base ? { base: p.base } : {}),
})

export const settle = (t: Turn, first: Reading): Turn => {
  if (!t.base || first.windows.length === 0) return t
  const { base, ...rest } = t
  return { ...rest, d5h: delta(base, first, 'five_hour'), d7d: delta(base, first, 'seven_day') }
}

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
// a turn still waiting for the next prompt's first response
const turnPts = (t: Turn, n: number | null) => (t.base ? '…' : pts(n))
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

// Toasts each threshold once per window; keys of windows that already reset are dropped
const alert = async ($: EngineInterface, raw: Reading, at: number) => {
  if (raw.windows.length === 0) return
  const stored = (await $.store.get(ALERTED)) as Record<string, number> | undefined
  const done: Record<string, number> = Object.fromEntries(
    Object.entries(stored ?? {}).filter(([k]) => Number(k.split('@')[1]) > at),
  )
  let changed = Object.keys(done).length !== Object.keys(stored ?? {}).length
  for (const w of raw.windows) {
    const key = `${w.kind}@${w.resetsAt}`
    const hit = crossed(done[key], w.pct)
    if (hit == null) continue
    done[key] = hit
    changed = true
    const reset = w.resetsAt != null ? ` · resets in ${left(w.resetsAt - at)}` : ''
    $.ui.toast(`${LABELS[w.kind]} usage at ${Math.round(w.pct)}%${reset}`)
  }
  if (changed) await $.store.set(ALERTED, done)
}

// One place every fresh reading goes through: the band, the pace samples and the alerts
const record = async ($: EngineInterface, raw: Reading) => {
  await update($, reading, prev => merge(prev, raw), { lasts: 'transcript' })
  const t = await $.clock.now()
  await update($, now, () => t)
  const five = raw.windows.find(w => w.kind === 'five_hour')
  if (five) {
    const s = { at: t, pct: five.pct, resetsAt: five.resetsAt }
    await update($, samples, xs => addSample(xs, s), { lasts: 'transcript' })
  }
  await alert($, raw, t)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const u = await $.session.usage()
    await record($, toReading(u.rateLimits, u.cost, u.promptCache))
    // redraw every second so the countdowns tick between turns
    $.clock.every(1_000, async () => {
      const t2 = await $.clock.now()
      await update($, now, () => t2)
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await record($, toReading(e.rateLimits, e.cost, e.promptCache))
    return next(e)
  })

  // main loop only: subagent turns are part of the prompt that spawned them
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const usdBefore = (await read($, reading))?.usd ?? null
      const model = await $.session.model()
      await update($, pending, () => ({ base: null, usdBefore, model, effort: '-', prompt: e.text.slice(0, 80) }))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const effort = e.effort == null ? '-' : String(e.effort)
      await update($, pending, p => (p ? { ...p, model: e.model, effort } : p))
    }
    const result = yield* next(e)
    const p = e.agentId === undefined ? await read($, pending) : null
    if (p && !p.base) {
      // raw reading, not merged: an empty one says nothing and the next step tries again
      const first = toReading((await $.session.usage()).rateLimits)
      if (first.windows.length > 0) {
        await update($, pending, q => (q ? { ...q, base: first } : q))
        const turns = asTurns(await $.store.get(TURNS))
        const last = turns[turns.length - 1]
        if (last?.base) await $.store.set(TURNS, [...turns.slice(0, -1), settle(last, first)])
      }
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const p = e.agentId === undefined ? await read($, pending) : null
    if (p) {
      const u = await $.session.usage()
      const turn = toTurn(p, u.cost?.usd ?? null, await $.clock.now())
      const turns = asTurns(await $.store.get(TURNS))
      await $.store.set(TURNS, [...turns, turn].slice(-KEEP))
      await update($, pending, () => null)
      await record($, toReading(u.rateLimits, u.cost, u.promptCache))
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
    const eta = forecast(await read($, samples), at)
    // only worth saying when the pace runs out before the window resets
    const runsOut = (w: Window) => w.kind === 'five_hour' && eta != null && w.resetsAt != null && at + eta < w.resetsAt
    const cacheLeft = r.cacheAt == null ? null : r.cacheAt - at

    // gap instead of separators, and flexShrink 0 so no part wraps onto a second line
    const line = (
      <Box flexDirection="row" alignItems="center" gap={3}>
        {r.windows.map(w => (
          <Box key={w.kind} flexDirection="row" flexShrink={0}>
            <Text color={tone(w.pct)}>{segment(w, at)}</Text>
            {runsOut(w) ? <Text color="error"> → 100% ~{left(eta!)}</Text> : null}
          </Box>
        ))}
        {cacheLeft == null ? null : (
          <Box flexShrink={0}>
            <Text color={cacheLeft > 0 && cacheLeft < 60_000 ? 'warning' : undefined} dimColor={!(cacheLeft > 0 && cacheLeft < 60_000)}>
              {cacheLeft > 0 ? `cache ${left(cacheLeft)}` : 'cache cold'}
            </Text>
          </Box>
        )}
        {/* cost is the engine's estimate, not the bill */}
        {r.usd != null ? (
          <Box flexShrink={0}>
            <Text dimColor>~${r.usd.toFixed(2)}</Text>
          </Box>
        ) : null}
        <Box flexGrow={1} />
        <Button key="usage-details" plain label={open ? 'Hide log' : 'Log'} onPress={toggle} />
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
              .slice(-3)
              .reverse()
              .map((t, i) => (
                <Box key={`${t.at}-${i}`} flexDirection="row" gap={2}>
                  {cell(5, hhmm(t.at), true)}
                  {cell(24, `${t.model.replace(/^claude-/, '')} ${t.effort}`)}
                  {cell(10, `5h ${turnPts(t, t.d5h)}`)}
                  {cell(10, `7d ${turnPts(t, t.d7d)}`)}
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
