export type Window = { kind: string; pct: number; resetsAt: number | null }
export type Reading = { windows: Window[]; usd: number | null }
// What stood when a prompt started, and the model/effort its requests went out with
export type Pending = { before: Reading; model: string; effort: string; prompt: string }
// One finished prompt: how many points of each window and how many dollars it took
export type Turn = {
  at: number
  model: string
  effort: string
  d5h: number | null
  d7d: number | null
  usd: number | null
  prompt: string
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { reading: Reading | null; now: number; pending: Pending | null; details: boolean }
  }
}
