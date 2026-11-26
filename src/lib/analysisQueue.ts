import type { FileAdvice } from './ai';
export interface AnalysisItem { name: string; path: string; size: number; is_dir: boolean }
export function analysisItem(path: string, size = 0, name?: string, is_dir = false): AnalysisItem {
  return { path, size, name: name || path.split('/').filter(Boolean).pop() || path, is_dir };
}
export function analysisKey(item: AnalysisItem): string { return JSON.stringify([item.path, item.name, item.size, item.is_dir]); }
type Scope = { items: AnalysisItem[]; paused: boolean; error: string };
export class AnalysisQueue {
  readonly cache = new Map<string, FileAdvice>();
  readonly scopes = new Map<string, Scope>();
  activeScope = '';
  enabled = false;
  private running = false;
  private epoch = 0;
  private cursor = 0;
  constructor(private request: (items: AnalysisItem[], scope: string) => Promise<FileAdvice[]>, private changed: () => void) {}
  update(scope: string, items: AnalysisItem[]) {
    const previous = this.scopes.get(scope);
    this.scopes.set(scope, { items: [...new Map(items.map(item => [analysisKey(item), item])).values()], paused: previous?.paused ?? false, error: previous?.error ?? '' });
    this.changed(); this.kick();
  }
  enable(value: boolean) { this.enabled = value; this.changed(); this.kick(); }
  reset() { this.epoch++; this.cache.clear(); for (const scope of this.scopes.values()) scope.error = ''; this.changed(); }
  pause(scope: string) { const state = this.scopes.get(scope); if (state) state.paused = true; this.changed(); }
  resume(scope: string) { const state = this.scopes.get(scope); if (state) { state.paused = false; state.error = ''; } this.changed(); this.kick(); }
  status(scope: string) {
    const state = this.scopes.get(scope);
    const total = state?.items.length ?? 0;
    const completed = state?.items.filter(item => this.cache.has(analysisKey(item))).length ?? 0;
    return { total, completed, remaining: total - completed, paused: state?.paused ?? false, error: state?.error ?? '', active: this.activeScope === scope };
  }
  private kick() { if (!this.running) { this.running = true; void Promise.resolve().then(() => this.drain()); } }
  private async drain() {
    try {
      while (this.enabled) {
        const scopes = [...this.scopes.entries()];
        let selected: [string, Scope] | undefined;
        let batch: AnalysisItem[] = [];
        for (let offset = 0; offset < scopes.length; offset++) {
          const index = (this.cursor + offset) % scopes.length;
          const [name, state] = scopes[index];
          if (state.paused || state.error) continue;
          batch = state.items.filter(item => !this.cache.has(analysisKey(item))).slice(0, 5);
          if (batch.length) { selected = [name, state]; this.cursor = index + 1; break; }
        }
        if (!selected) break;
        const [name] = selected;
        const epoch = this.epoch;
        this.activeScope = name; this.changed();
        try {
          const rows = await this.request(batch, name);
          if (epoch !== this.epoch) continue;
          if (rows.length !== batch.length || new Set(rows.map(row => row.id)).size !== batch.length || rows.some(row => !batch[Number(row.id)])) throw new Error('模型返回的批次不完整');
          for (const row of rows) this.cache.set(analysisKey(batch[Number(row.id)]), row);
        } catch (error) {
          if (epoch === this.epoch) { const current = this.scopes.get(name); if (current) current.error = String(error); }
        } finally { this.activeScope = ''; this.changed(); }
      }
    } finally { this.running = false; this.changed(); }
  }
}
