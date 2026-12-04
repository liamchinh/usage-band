import { expect, test } from 'claude-code/testing'

import { addSample, bar, clip, crossed, delta, forecast, left, merge, segment, settle, summarize, toReading, toTurn, tone } from './register'

const AT = Date.parse('2026-12-05T00:28:00Z')

test('keeps the 5h and 7d windows and drops others', () => {
  const r = toReading(
    [
      { kind: 'five_hour', percentUsed: 90, resetsAt: '2026-12-05T01:00:00Z' },
      { kind: 'seven_day', percentUsed: 45, resetsAt: '2026-12-08T04:28:00Z' },
      { kind: 'spend_limit', percentUsed: 10 },
    ],
    { usd: 0.3 },
  )
  expect(r.windows.map(w => w.kind)).toEqual(['five_hour', 'seven_day'])
  expect(segment(r.windows[0]!, AT)).toEqual('5h ▰▰▰▰▱ 90% 32m')
  expect(segment(r.windows[1]!, AT)).toEqual('7d ▰▰▱▱▱ 45% 3d 4h00m')
})

test('countdown, bar and color thresholds', () => {
  expect(left(130 * 60000)).toEqual('2h10m')
  expect(left(10 * 60000)).toEqual('10m')
  expect(left(65_500)).toEqual('1m06s')
  expect(left(-5000)).toEqual('0m00s')
  expect(bar(0)).toEqual('▱▱▱▱▱')
  expect(bar(100)).toEqual('▰▰▰▰▰')
  expect([tone(49), tone(50), tone(80)]).toEqual(['success', 'warning', 'error'])
})

test('no readings gives no windows', () => {
  expect(toReading([]).windows).toEqual([])
})

test('an empty reading keeps the last windows but takes the new cost', () => {
  const prev = toReading([{ kind: 'five_hour', percentUsed: 90 }], { usd: 0.3 })
  const r = merge(prev, toReading([], { usd: 0.5 }))
  expect(r.windows.map(w => w.kind)).toEqual(['five_hour'])
  expect(r.usd).toEqual(0.5)
  expect(merge(null, toReading([])).windows).toEqual([])
})

const R5 = '2026-12-05T01:00:00Z'
const R7 = '2026-12-08T04:28:00Z'

test('a prompt waits for the next first response, then takes the points each window moved', () => {
  const base = toReading([{ kind: 'five_hour', percentUsed: 40, resetsAt: R5 }, { kind: 'seven_day', percentUsed: 10, resetsAt: R7 }])
  const next = toReading([{ kind: 'five_hour', percentUsed: 45.5, resetsAt: R5 }, { kind: 'seven_day', percentUsed: 11, resetsAt: R7 }])
  const t = toTurn({ base, usdBefore: 1, model: 'claude-sonnet-5-5', effort: 'medium', prompt: 'hi' }, 1.25, AT)
  expect([t.d5h, t.d7d, t.usd, t.base != null]).toEqual([null, null, 0.25, true])
  expect(settle(t, toReading([]))).toEqual(t)
  const s = settle(t, next)
  expect([s.d5h, s.d7d, 'base' in s]).toEqual([5.5, 1, false])
  expect(settle(s, base)).toEqual(s)
})

test('a prompt with no first reading never waits', () => {
  const t = toTurn({ base: null, usdBefore: null, model: 'm', effort: '-', prompt: '' }, 2, AT)
  expect(['base' in t, t.usd]).toEqual([false, null])
})

test('a window that reset counts from 0, an unknown one is null', () => {
  const before = toReading([{ kind: 'five_hour', percentUsed: 98, resetsAt: R5 }])
  const after = toReading([{ kind: 'five_hour', percentUsed: 3, resetsAt: '2026-12-05T06:00:00Z' }])
  expect(delta(before, after, 'five_hour')).toEqual(3)
  expect(delta(before, after, 'seven_day')).toEqual(null)
  expect(delta(before, toReading([]), 'five_hour')).toEqual(null)
})

test('summary averages each model and effort pair', () => {
  const turn = (model: string, d5h: number | null) => ({ at: AT, model, effort: 'medium', d5h, d7d: 1, usd: 0.1, prompt: '' })
  const s = summarize([turn('opus', 10), turn('sonnet', 4), turn('sonnet', 6), turn('sonnet', null)])
  expect(s.map(x => [x.key, x.n, x.avg5h])).toEqual([['sonnet medium', 3, 5], ['opus medium', 1, 10]])
})

test('a long prompt is cut to one line with an ellipsis', () => {
  expect(clip('short', 10)).toEqual('short')
  expect(clip('a  b\nc', 10)).toEqual('a b c')
  expect(clip('abcdefghijkl', 10)).toEqual('abcdefghi…')
})

const MIN = 60_000

test('pace forecast: 10 points in 20 minutes from 50% runs out in 100 minutes', () => {
  const xs = [{ at: AT, pct: 50, resetsAt: 1 }, { at: AT + 20 * MIN, pct: 60, resetsAt: 1 }]
  expect(forecast(xs, AT + 20 * MIN)).toEqual(80 * MIN)
  expect(forecast(xs, AT + 30 * MIN)).toEqual(70 * MIN)
  expect(forecast([{ at: AT, pct: 50, resetsAt: 1 }, { at: AT + 2 * MIN, pct: 60, resetsAt: 1 }], AT)).toEqual(null)
  expect(forecast([{ at: AT, pct: 50, resetsAt: 1 }, { at: AT + 20 * MIN, pct: 50, resetsAt: 1 }], AT)).toEqual(null)
})

test('samples keep the last hour of the same window only', () => {
  const xs = [{ at: AT, pct: 10, resetsAt: 1 }, { at: AT + 30 * MIN, pct: 20, resetsAt: 1 }]
  expect(addSample(xs, { at: AT + 70 * MIN, pct: 30, resetsAt: 1 }).map(x => x.pct)).toEqual([20, 30])
  expect(addSample(xs, { at: AT + 40 * MIN, pct: 1, resetsAt: 2 }).map(x => x.pct)).toEqual([1])
})

test('alerts fire once per threshold, highest crossed first', () => {
  expect(crossed(undefined, 79)).toEqual(null)
  expect(crossed(undefined, 81)).toEqual(80)
  expect(crossed(80, 90)).toEqual(null)
  expect(crossed(80, 96)).toEqual(95)
  expect(crossed(undefined, 97)).toEqual(95)
  expect(crossed(95, 99)).toEqual(null)
})

test('the cache expiry survives a reading that has none', () => {
  const prev = toReading([], undefined, { isWarm: true, expiresAt: AT, ttl: '5m' })
  expect(merge(prev, toReading([])).cacheAt).toEqual(AT)
  expect(merge(prev, toReading([], undefined, { isWarm: true, expiresAt: AT + 1, ttl: '5m' })).cacheAt).toEqual(AT + 1)
})
