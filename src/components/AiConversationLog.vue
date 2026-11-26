<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import type { AiConversation } from '../lib/ai';
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const logs = ref<AiConversation[]>([]);
const error = ref('');
let refreshing = false;
let timer: ReturnType<typeof setInterval>;
function pretty(value: string) { try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; } }
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try { logs.value = await invoke<AiConversation[]>('get_ai_conversations'); error.value = ''; }
  catch { error.value = '无法读取对话日志，请在桌面应用中查看。'; }
  finally { refreshing = false; }
}
async function clear() {
  try { await invoke('clear_ai_conversations'); await refresh(); }
  catch { error.value = '清空失败，请重试。'; }
}
onMounted(() => { dialog.value?.showModal(); void refresh(); timer = setInterval(() => void refresh(), 1000); });
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <dialog ref="dialog" class="ai-log-dialog" aria-labelledby="ai-log-title" @close="emit('close')" @click="event => { if (event.target === dialog) dialog?.close(); }">
    <header><div><p class="eyebrow">AI / 对话记录</p><h2 id="ai-log-title">模型对话日志</h2></div><button type="button" class="secondary-button" @click="dialog?.close()">关闭</button></header>
    <p class="log-note">每批 5 个文件 · 串行请求 · 最近 30 批，仅在本次应用运行期间保留。包含实际发送的文件元数据，不含密钥；关闭应用后清除。</p>
    <div class="log-toolbar"><span>{{ logs.length }} 条记录 · 自动刷新</span><button type="button" class="secondary-button" :disabled="!logs.length" @click="clear">清空日志</button></div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!logs.length" class="log-empty">暂无对话。点击「AI 分析文件」后，可在这里查看提示词、文件列表和模型回复。</p>
    <details v-for="log in [...logs].reverse()" :key="log.id" class="log-record">
      <summary><span>{{ new Date(log.timestamp).toLocaleTimeString() }} · {{ log.source || '文件分析' }} · {{ log.model }}</span><span>{{ log.status === 'running' ? '请求中' : log.status === 'completed' ? '已完成' : '未完成' }}<small v-if="log.status !== 'running'"> · {{ (log.elapsed_ms / 1000).toFixed(1) }}s</small></span></summary>
      <div class="log-body"><p class="log-note">{{ log.provider }} · temperature 0.1 · 非流式回复。以下为请求与回复记录，不代表模型内部思考过程。</p><h3>System · 提示词</h3><pre>{{ log.system }}</pre><h3>User · 文件列表</h3><pre>{{ pretty(log.user) }}</pre><h3>Assistant · 原始回复</h3><pre>{{ pretty(log.response) || (log.status === 'running' ? '等待模型回复…' : '未收到文本回复') }}</pre><p v-if="log.error" role="alert">{{ log.error }}</p></div>
    </details>
  </dialog>
</template>

<style scoped>
.ai-log-dialog { width:min(840px, calc(100vw - 64px)); max-height:80vh; padding:26px; border:1px solid var(--border-strong); border-radius:18px; color:var(--text); background:var(--surface); box-shadow:var(--shadow); }
.ai-log-dialog::backdrop { background:rgb(0 0 0 / .4); backdrop-filter:blur(4px); }
.secondary-button { padding:8px 13px; border:1px solid var(--border-strong); border-radius:8px; color:var(--text); background:var(--surface); cursor:pointer; font:inherit; font-size:12px; }.secondary-button:hover { background:var(--surface-soft); }.secondary-button:disabled { opacity:.4; cursor:default; }
header, .log-toolbar, summary { display:flex; justify-content:space-between; align-items:center; gap:16px; }
h2 { margin:6px 0 14px; font-size:23px; } .eyebrow { color:var(--accent); font-size:11px; margin:0; letter-spacing:1px; }
.log-note { font-size:12px; color:var(--text-soft); line-height:1.8; }.log-toolbar { padding:12px 0; color:var(--text-faint); font-size:12px; border-bottom:1px solid var(--border); }.log-empty { padding:40px 16px; text-align:center; color:var(--text-soft); font-size:13px; }
.log-record { border-bottom:1px solid var(--border); } summary { padding:16px 4px; cursor:pointer; font-size:12px; } summary span:first-child { overflow-wrap:anywhere; } summary span:last-child { flex-shrink:0; color:var(--accent); }.log-body { padding:0 4px 18px; } h3 { font-size:11px; color:var(--text-soft); margin:16px 0 8px; } pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:12px; line-height:1.8; padding:14px; margin:0; border-radius:8px; background:var(--surface-soft); user-select:text; } [role=alert] { color:var(--danger); font-size:12px; }
</style>
