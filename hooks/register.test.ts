import { expect, test } from 'claude-code/testing'

import { bar, left, segment, toReading, tone } from './register'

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
