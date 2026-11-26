import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { invoke } from '@tauri-apps/api/core';
import { AnalysisQueue, analysisKey, type AnalysisItem } from '../lib/analysisQueue';
import type { FileAdvice } from '../lib/ai';
import { useAiStore } from './ai';
// This store is intentionally memory-only. A new app process starts a fresh session.
export const useAnalysisStore = defineStore('scan-analysis-session', () => {
  const ai = useAiStore();
  const version = ref(0);
  // Full paths cross only local IPC; Rust removes them before model requests/logging
  // unless the user opts in, and derives fixed directory hints on this machine.
  const queue = new AnalysisQueue(async (items, source) => invoke<FileAdvice[]>('analyze_ai_files', {
    source,
    files: items.map((item, index) => ({ ...item, id: String(index), path: item.path })),
  }), () => version.value++);
  watch(() => ai.revision, () => { queue.enable(false); queue.reset(); });
  watch(() => ai.ready, value => queue.enable(value), { immediate: true });
  function status(scope: string) { void version.value; return queue.status(scope); }
  function advice(item: AnalysisItem) { void version.value; return queue.cache.get(analysisKey(item)); }
  const activeScope = computed(() => { void version.value; return queue.activeScope; });
  return { status, advice, activeScope, update: (scope: string, items: AnalysisItem[]) => queue.update(scope, items), pause: (scope: string) => queue.pause(scope), resume: (scope: string) => queue.resume(scope) };
});
