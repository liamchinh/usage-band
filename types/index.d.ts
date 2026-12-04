export type Window = { kind: string; pct: number; resetsAt: number | null }
export type Reading = { windows: Window[]; usd: number | null }

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { reading: Reading | null; now: number }
  }
}
