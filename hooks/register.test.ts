import { expect, test } from 'claude-code/testing'

import { bar, clip, delta, left, merge, segment, summarize, toReading, toTurn, tone } from './register'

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
  expect(segment(r.windows[0]!, AT)).toEqual('5h ▰▰▰▰▱ 90% · 32m left')
  expect(segment(r.windows[1]!, AT)).toEqual('7d ▰▰▱▱▱ 45% · 3d 4h00m left')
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

test('a prompt takes the points each window moved and the cost it added', () => {
  const before = toReading([{ kind: 'five_hour', percentUsed: 40, resetsAt: R5 }, { kind: 'seven_day', percentUsed: 10, resetsAt: R7 }], { usd: 1 })
  const after = toReading([{ kind: 'five_hour', percentUsed: 45.5, resetsAt: R5 }, { kind: 'seven_day', percentUsed: 11, resetsAt: R7 }], { usd: 1.25 })
  const t = toTurn({ before, model: 'claude-sonnet-5-5', effort: 'medium', prompt: 'hi' }, after, AT)
  expect([t.d5h, t.d7d, t.usd]).toEqual([5.5, 1, 0.25])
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
