export type Window = { kind: string; pct: number; resetsAt: number | null }
// cacheAt: when the prompt cache expires unless read again
export type Reading = { windows: Window[]; usd: number | null; cacheAt: number | null }
// one 5h reading, for the pace forecast
export type Sample = { at: number; pct: number; resetsAt: number | null }
// The prompt running now: the windows its first response reported (null until then),
// the cost before it, and the model/effort its requests went out with
export type Pending = { base: Reading | null; usdBefore: number | null; model: string; effort: string; prompt: string }
// One finished prompt: how many points of each window and how many dollars it took
export type Turn = {
  at: number
  model: string
  effort: string
  d5h: number | null
  d7d: number | null
  usd: number | null
  prompt: string
  // present while its points wait for the next prompt's first response
  base?: Reading
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': {
      reading: Reading | null
      now: number
      pending: Pending | null
      details: boolean
      samples: Sample[]
    }
  }
}
