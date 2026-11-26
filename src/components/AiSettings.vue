<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { useAiStore } from '../stores/ai';
import { aiEndpointError, defaultAiConfig, type AiProvider } from '../lib/ai';
import { formatBytes } from '../lib/demoData';
const ai = useAiStore();
const draft = ref(defaultAiConfig());
const clearKey = ref(false);
const dirty = ref(false);
const validation = computed(() => aiEndpointError(draft.value));
const percent = computed(() => ai.progress.total ? Math.min(100, Math.round(ai.progress.completed / ai.progress.total * 100)) : undefined);
const options: { id: AiProvider; title: string; subtitle: string; icon: string }[] = [
  { id: 'managed', title: '应用内本地模型', subtitle: 'MiniCPM5-2B · 离线分析', icon: 'disk' },
  { id: 'local', title: '已有本地服务', subtitle: 'Ollama / LM Studio', icon: 'code' },
  { id: 'online', title: '在线大模型', subtitle: 'OpenAI 兼容 API', icon: 'apps' },
];
onMounted(async () => { await ai.initialize(); draft.value = { ...ai.config }; await nextTick(); dirty.value = false; });
watch(draft, () => { dirty.value = true; }, { deep: true });
function choose(provider: AiProvider) {
  if (draft.value.provider === provider) return;
  draft.value = { ...defaultAiConfig(), provider, endpoint: provider === 'local' ? 'http://127.0.0.1:11434/v1' : provider === 'online' ? 'https://api.openai.com/v1' : defaultAiConfig().endpoint, model: provider === 'managed' ? 'openbmb/minicpm5-2b' : '' };
  clearKey.value = true;
  ai.error = ""; ai.notice = "";
}
async function connect() { if (await ai.connect(draft.value, clearKey.value)) { draft.value = { ...ai.config }; await nextTick(); dirty.value = false; clearKey.value = false; } }
</script>

<template>
  <section class="ai-settings" aria-labelledby="ai-settings-title">
    <header class="ai-header">
      <span class="ai-mark"><AppIcon name="code" :size="23" /></span>
      <div><p class="ai-kicker">可选拓展 · AI 分析</p><h2 id="ai-settings-title">给大文件，多一份判断依据。</h2><p>用简短标签解释文件用途，悬停查看判断依据。选择适合你的模型接入方式。</p></div>
      <span class="connection-state" :class="{ ready: ai.ready }"><i />{{ ai.ready ? '已连接' : '未启用' }}</span>
    </header>
    <div class="provider-options" role="group" aria-label="AI 接入方式">
      <button v-for="option in options" :key="option.id" type="button" :disabled="ai.testing || ai.installing" :class="{ selected: draft.provider === option.id }" :aria-pressed="draft.provider === option.id" @click="choose(option.id)">
        <AppIcon :name="option.icon" :size="20" /><span><strong>{{ option.title }}</strong><small>{{ option.subtitle }}</small></span><b>{{ draft.provider === option.id ? '✓' : '' }}</b>
      </button>
    </div>
    <fieldset :disabled="ai.testing || ai.installing">
      <div v-if="draft.provider === 'managed'" class="managed-model">
        <div><span class="model-mono">MiniCPM5</span><h3>小模型，在你的 Mac 上思考。</h3><p>首次下载约 1.6 GB 模型及 Ollama 运行环境。应用独立管理运行环境与模型，不需要终端命令。下载完成后可离线使用。</p><small>建议至少 8 GB 内存、4 GB 可用磁盘空间；首次启动可能稍慢。</small></div>
        <button type="button" class="ai-secondary" @click="ai.install"><AppIcon name="download" :size="16" />下载 / 修复模型</button>
      </div>
      <div v-else class="connection-fields">
        <label>服务地址 <input v-model.trim="draft.endpoint" type="url" spellcheck="false" :placeholder="draft.provider === 'local' ? 'http://127.0.0.1:11434/v1' : 'https://api.example.com/v1'"><small>{{ draft.provider === 'local' ? 'Ollama 默认端口 11434，LM Studio 默认 1234；地址包含 /v1。' : '使用兼容 Chat Completions 的 HTTPS 接口，地址通常以 /v1 结尾。' }}</small></label>
        <label>模型名称 <input v-model.trim="draft.model" spellcheck="false" placeholder="填写服务中已安装或可用的模型 ID"><small>模型需要支持聊天与 JSON 文本输出。</small></label>
        <label>API 密钥 <input v-model="draft.api_key" type="password" autocomplete="off" :placeholder="ai.config.provider === draft.provider && ai.config.endpoint === draft.endpoint && !clearKey ? '留空保留已保存密钥（如有）' : '本地服务通常可留空'"><small>密钥仅存入本机应用的私有配置目录，不进入浏览器存储。</small></label>
        <label class="check-option"><input v-model="clearKey" type="checkbox">清除已保存密钥（填写新密钥时将替换）</label>
      </div>
      <label class="privacy-choice"><input v-model="draft.share_paths" type="checkbox"><span><strong>附带完整文件路径</strong><small>默认发送文件名、大小、类型与本机识别的目录类别，不含完整路径。开启后会附带路径，可能包含用户名与项目名称。</small></span></label>
    </fieldset>
    <div v-if="ai.installing" class="install-progress" role="status" aria-live="polite">
      <div><strong>{{ ai.progress.stage }}</strong><span>{{ percent !== undefined ? `${percent}% · ${formatBytes(ai.progress.completed)} / ${formatBytes(ai.progress.total)}` : '准备中，请稍候' }}</span></div>
      <progress :value="percent" max="100" aria-label="模型下载进度" /><button type="button" @click="ai.cancelInstall">取消下载</button>
    </div>
    <p v-if="ai.error" class="ai-message error" role="alert">{{ ai.error }}</p>
    <p v-if="ai.notice" class="ai-message success" role="status">{{ ai.notice }}</p>
    <p v-if="validation" class="ai-message error">{{ validation }}</p>
    <footer class="ai-footer">
      <p>{{ draft.provider === 'online' ? '在线分析会将所选元数据发送到你配置的服务，可能产生 API 费用。' : '本地分析在这台 Mac 内进行；下载运行环境和模型需要联网。' }}<br>只在点击分析时发送。AI 可能判断错误，删除仍需你手动确认。</p>
      <button v-if="ai.ready" type="button" class="ai-secondary" :disabled="ai.testing || ai.installing" @click="ai.invalidate">停用 AI</button>
      <button type="button" class="ai-primary" :disabled="!!validation || ai.testing || ai.installing" @click="connect">{{ ai.testing ? '正在进行推理检测…' : dirty || !ai.ready ? '检测并启用' : '重新检测连接' }}</button>
    </footer>
    <p v-if="!ai.native" class="preview-note">当前为浏览器预览，下载和连接功能需在桌面应用内使用。</p>
  </section>
</template>

<style scoped>
.ai-settings { margin-top: 16px; padding: 26px; border: 1px solid var(--border); border-radius: 18px; background: var(--surface); box-shadow: var(--shadow-soft); }
.ai-header { display: flex; gap: 14px; align-items: flex-start; margin-bottom: 24px; }
.ai-mark { display: grid; place-items: center; width: 46px; height: 46px; flex-shrink: 0; color: var(--accent); background: var(--accent-soft); border-radius: 13px; }
.ai-header h2 { margin: 2px 0 6px; font-size: 22px; font-weight: 650; letter-spacing: -.035em; }
.ai-header p { margin: 0; color: var(--text-soft); font-size: 12px; }
.ai-header .ai-kicker { font-size: 10px; font-weight: 700; color: var(--accent); }
.connection-state { display: flex; align-items: center; gap: 6px; margin-left: auto; padding: 5px 9px; color: var(--text-faint); background: var(--surface-soft); border-radius: 6px; white-space: nowrap; font-size: 11px; }
.connection-state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }.connection-state.ready { color: var(--success); }
.provider-options { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.provider-options button { display: flex; align-items: center; gap: 10px; min-height: 78px; padding: 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text-soft); text-align: left; transition: 160ms; }
.provider-options button.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent-soft) 40%, var(--surface)); color: var(--accent-strong); }
.provider-options strong, .provider-options small { display: block; }.provider-options strong { font-size: 12px; }.provider-options small { margin-top: 5px; font-size: 10px; color: var(--text-faint); }.provider-options b { margin-left: auto; }
fieldset { padding: 0; margin: 20px 0 0; border: 0; min-width: 0; }
.managed-model { display: flex; align-items: center; gap: 24px; padding: 22px; border-radius: 12px; background: var(--surface-soft); }.managed-model > div { flex: 1; }.model-mono { font-family: monospace; font-size: 12px; letter-spacing: .05em; color: var(--accent); }.managed-model h3 { margin: 9px 0; font-size: 18px; font-weight: 600; }.managed-model p { max-width: 620px; margin: 0 0 10px; color: var(--text-soft); font-size: 12px; line-height: 1.8; }.managed-model small { color: var(--text-faint); font-size: 11px; }
.connection-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }.connection-fields label { display: flex; flex-direction: column; gap: 7px; font-size: 12px; font-weight: 600; }.connection-fields label:first-child { grid-column: 1 / -1; }.connection-fields input:not([type=checkbox]) { width: 100%; min-height: 40px; padding: 9px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); }.connection-fields small { font-size: 10px; color: var(--text-faint); font-weight: 400; }.connection-fields .check-option { flex-direction: row; align-items: center; font-weight: 400; }
.privacy-choice { display: flex; align-items: flex-start; gap: 9px; padding: 18px 0; margin-top: 4px; border-bottom: 1px solid var(--border); }.privacy-choice input { margin-top: 4px; accent-color: var(--accent); }.privacy-choice strong, .privacy-choice small { display: block; }.privacy-choice strong { font-size: 12px; font-weight: 550; }.privacy-choice small { margin-top: 4px; color: var(--text-faint); font-size: 11px; }
.ai-footer { display: flex; align-items: center; gap: 10px; margin-top: 18px; }.ai-footer p { flex: 1; margin: 0; color: var(--text-soft); font-size: 11px; line-height: 1.7; }.ai-primary, .ai-secondary { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 39px; padding: 0 15px; border: 1px solid var(--border); border-radius: 9px; font-size: 12px; font-weight: 600; white-space: nowrap; transition: 160ms; }.ai-primary { background: var(--accent); color: white; border-color: var(--accent); }.ai-secondary { background: var(--surface); color: var(--text); }button:disabled { opacity: .5; cursor: not-allowed; }button:not(:disabled):hover { filter: brightness(.97); }button:not(:disabled):active { transform: translateY(1px); }
.ai-message { padding: 11px 13px; border-radius: 8px; font-size: 12px; overflow-wrap: anywhere; }.error { color: var(--danger); background: color-mix(in srgb, var(--danger) 8%, var(--surface)); }.success { color: var(--success); background: color-mix(in srgb, var(--success) 8%, var(--surface)); }.preview-note { margin: 16px 0 0; color: var(--text-faint); font-size: 11px; }
.install-progress { margin-top: 16px; padding: 14px; border-radius: 10px; background: var(--surface-soft); }.install-progress > div { display: flex; justify-content: space-between; gap: 12px; font-size: 11px; }.install-progress span { color: var(--text-soft); font-variant-numeric: tabular-nums; }.install-progress progress { width: 100%; height: 7px; accent-color: var(--accent); margin-top: 10px; }.install-progress button { margin-top: 7px; border: 0; color: var(--accent); background: transparent; font-size: 11px; }
@media(max-width:1080px) { .provider-options { gap: 7px; }.provider-options button { padding: 10px; gap: 7px; }.provider-options button > svg { display:none; }.managed-model { align-items: flex-start; flex-direction: column; }.ai-footer { flex-wrap: wrap; }.ai-footer p { flex-basis: 100%; }.ai-header h2 { font-size: 20px; } }
</style>
