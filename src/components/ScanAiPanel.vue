<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useAiStore } from '../stores/ai';
import { useAnalysisStore } from '../stores/analysis';
import type { AnalysisItem } from '../lib/analysisQueue';
import AiConversationLog from './AiConversationLog.vue';
import AiFileTip from './AiFileTip.vue';
const props = defineProps<{ scope: string; items: AnalysisItem[]; scanning: boolean; cached?: boolean }>();
const emit = defineEmits<{ configure: [] }>();
const ai = useAiStore();
const analysis = useAnalysisStore();
const logs = ref(false);
watch(() => props.items, items => analysis.update(props.scope, items), { immediate: true });
const state = computed(() => analysis.status(props.scope));
const label = computed(() => !ai.ready ? '配置模型后自动解读' : state.value.paused ? 'AI 已暂停' : state.value.error ? 'AI 暂未完成' : state.value.active ? 'AI 正在分批解读' : state.value.remaining ? 'AI 已排队' : !state.value.total ? '等待扫描数据' : props.scanning ? '等待新扫描结果' : 'AI 解读已完成');
</script>
<template>
  <aside class="scan-ai-panel" :aria-label="`${scope} AI 自动解读`">
    <div class="scan-ai-main"><span class="scan-ai-dot" :class="{ active: state.active }" /><div><strong>{{ label }} <small>{{ ai.ready ? ai.label : '尚未启用' }}</small></strong><p>{{ ai.ready ? `${ai.config.provider === 'online' ? '自动发送到在线模型' : '本机分析'} · ${ai.config.share_paths ? '含完整路径' : '名称、大小、类型与目录类别'} · 每批 5 项，全局串行` : '仅启用并检测通过的模型可分析；扫描可以正常进行。' }}</p><p class="session-note">{{ scanning ? '扫描与解读同时进行' : cached ? '本次扫描结果已暂存' : '扫描后自动解读' }} · 切换页面保留，重启软件清空</p></div></div>
    <div class="scan-ai-actions"><span v-if="ai.ready" role="status">{{ state.completed }} / {{ state.total }} 项</span><button v-if="!ai.ready" type="button" disabled>等待模型配置</button><button v-else-if="state.paused || state.error" type="button" @click="analysis.resume(scope)">{{ state.error ? '重试剩余项' : '继续 AI' }}</button><button v-else type="button" :disabled="!scanning && !state.remaining" @click="analysis.pause(scope)">暂停 AI</button><button type="button" @click="logs = true">对话日志</button><button type="button" @click="emit('configure')">{{ ai.ready ? '管理模型' : '配置 AI' }}</button></div>
    <p v-if="state.error" class="scan-ai-error" role="alert">{{ state.error }}。扫描不受影响，已完成的解读保留。</p>
    <p v-else-if="state.paused" class="session-note">已暂停后续排队，当前批次完成后停止。扫描继续，稍后可以继续 AI。</p>
    <div v-if="scanning && items.length" class="scan-ai-preview"><span v-for="item in items.slice(-3)" :key="item.path"><span>{{ item.name }}</span><AiFileTip :item="item" /></span></div>
    <AiConversationLog v-if="logs" @close="logs = false" />
  </aside>
</template>
<style scoped>
.scan-ai-panel { position:relative; display:flex; flex-wrap:wrap; align-items:center; gap:12px 20px; margin:16px 0; padding:16px 18px; border:1px solid var(--border); border-radius:13px; color:var(--text); background:var(--surface); }.scan-ai-main { display:flex; flex:1 1 340px; gap:10px; align-items:flex-start; }.scan-ai-dot { width:7px; height:7px; margin-top:6px; border-radius:50%; background:var(--text-faint); }.scan-ai-dot.active { background:var(--accent); animation:ai-pulse 1.4s infinite; }.scan-ai-main strong { font-size:13px; }.scan-ai-main strong small { font-weight:400; color:var(--text-faint); margin-left:8px; font-size:10px; }.scan-ai-main p { margin:4px 0 0; font-size:11px; color:var(--text-soft); }.session-note { margin:0; color:var(--text-faint) !important; font-size:10px !important; }.scan-ai-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }.scan-ai-actions > span { color:var(--accent); font-size:11px; font-variant-numeric:tabular-nums; }.scan-ai-actions button { padding:6px 9px; border:1px solid var(--border); border-radius:7px; color:var(--text-soft); background:var(--surface-soft); font-size:11px; }.scan-ai-actions button:disabled { cursor:default; opacity:.5; }.scan-ai-error { width:100%; font-size:11px; color:var(--danger); margin:0; }.scan-ai-preview { display:flex; flex-wrap:wrap; gap:8px 16px; width:100%; border-top:1px solid var(--border); padding-top:10px; font-size:10px; color:var(--text-soft); }.scan-ai-preview > span { display:flex; align-items:center; gap:4px; }.scan-ai-preview > span > span { max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }@keyframes ai-pulse { 50% { opacity:.35; } }
</style>
