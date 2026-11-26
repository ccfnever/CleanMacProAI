<script setup lang="ts">
import { computed } from 'vue';
import { useAnalysisStore } from '../stores/analysis';
import type { AnalysisItem } from '../lib/analysisQueue';
const props = defineProps<{ item: AnalysisItem; pending?: boolean }>();
const analysis = useAnalysisStore();
const result = computed(() => analysis.advice(props.item));
</script>
<template>
  <span v-if="result" class="file-ai-tip" tabindex="0" :aria-label="`${result.kind}：${result.reason}`">
    <span class="file-ai-kind">{{ result.kind }}</span><span class="file-ai-detail" role="tooltip"><strong>{{ result.kind }}</strong><span>{{ result.reason }}</span><small>AI 根据元数据推测 · 未读取正文</small></span>
  </span>
  <span v-else-if="pending" class="pending-tip">待解读</span>
</template>
<style scoped>
.pending-tip { font-size:10px; color:var(--text-faint); }
.file-ai-tip { position:relative; display:inline-flex; vertical-align:middle; margin:3px 5px; cursor:help; font-size:11px; font-weight:400; }.file-ai-kind { padding:3px 8px; border-radius:6px; color:var(--accent); background:color-mix(in srgb, var(--accent) 10%, var(--surface)); white-space:nowrap; }.file-ai-detail { display:none; position:absolute; z-index:50; bottom:calc(100% + 7px); left:0; width:240px; max-width:55vw; padding:13px; border:1px solid var(--border-strong); border-radius:10px; color:var(--text); background:var(--surface); box-shadow:var(--shadow); font-size:12px; line-height:1.7; pointer-events:none; }.file-ai-detail > span { display:block; margin:5px 0; }.file-ai-detail small { color:var(--text-faint); font-size:10px; }.file-ai-tip:hover .file-ai-detail, .file-ai-tip:focus .file-ai-detail { display:block; }
</style>
