import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { invoke } from '@tauri-apps/api/core';
import { defaultAiConfig, type AiConfig, type AiProgress } from '../lib/ai';
export const useAiStore = defineStore('ai', () => {
  const config = ref<AiConfig>(defaultAiConfig());
  const ready = ref(false);
  const initialized = ref(false);
  const testing = ref(false);
  const installing = ref(false);
  const error = ref('');
  const notice = ref('');
  const revision = ref(0);
  const progress = ref<AiProgress>({ busy: false, stage: '', completed: 0, total: 0, error: '' });
  const native = Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
  const label = computed(() => ready.value ? config.value.model : '尚未启用');
  let initPromise: Promise<void> | undefined;
  function initialize() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try { if (native) { const saved = await invoke<AiConfig>('get_ai_config'); if (saved.provider) { config.value = saved; if (saved.enabled) await connect(saved, false); } } }
      catch { error.value = '无法读取 AI 配置，请重新设置'; }
      initialized.value = true;
    })();
    return initPromise;
  }
  async function invalidate() { ready.value = false; revision.value++; if (native) await invoke('disable_ai'); }
  async function connect(value: AiConfig, clearKey: boolean) {
    if (testing.value || installing.value) return false;
    testing.value = true; error.value = ''; notice.value = ''; ready.value = false; revision.value++;
    try {
      if (!native) throw new Error('浏览器预览仅展示界面，请在桌面应用中连接真实模型');
      config.value = await invoke<AiConfig>('test_and_save_ai', { config: value, clearKey });
      ready.value = true; notice.value = '推理检测通过，已保存并启用 AI 分析'; return true;
    } catch (e) { error.value = String(e instanceof Error ? e.message : e); return false; }
    finally { testing.value = false; }
  }
  async function install() {
    if (installing.value || testing.value) return;
    installing.value = true; error.value = ''; notice.value = ''; progress.value = { busy: true, stage: '准备下载…', completed: 0, total: 0, error: '' };
    let polling = false;
    const timer = window.setInterval(async () => {
      if (polling) return; polling = true;
      try { progress.value = await invoke<AiProgress>('get_ai_install_progress'); } catch { /* Main command reports errors. */ } finally { polling = false; }
    }, 500);
    try {
      if (!native) throw new Error('请在桌面应用中下载模型');
      await invalidate();
      await invoke('install_managed_ai'); notice.value = '模型已下载，点击“检测并启用”即可开始使用';
      progress.value = await invoke<AiProgress>('get_ai_install_progress');
    } catch (e) { error.value = String(e instanceof Error ? e.message : e); }
    finally { window.clearInterval(timer); installing.value = false; }
  }
  async function cancelInstall() { await invoke('cancel_ai_install'); }
  return { config, ready, initialized, testing, installing, error, notice, progress, native, revision, label, initialize, invalidate, connect, install, cancelInstall };
});
