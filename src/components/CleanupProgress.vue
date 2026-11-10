<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { formatBytes } from '../lib/demoData';
const props = defineProps<{
  active: boolean;
  phase: string;
  preview: boolean;
  count: number;
  bytes: number;
}>();
const dialog = ref<HTMLDialogElement | null>(null);
watch(
  () => props.active,
  async (active) => {
    await nextTick();
    if (active && props.active && !dialog.value?.open)
      dialog.value?.showModal();
    else if (!props.active) dialog.value?.close();
  },
  { immediate: true },
);
</script>
<template>
  <dialog
    ref="dialog"
    class="cleanup-progress"
    aria-labelledby="cleanup-progress-title"
    aria-describedby="cleanup-progress-description"
    @cancel.prevent
  >
    <div class="cleanup-illustration" aria-hidden="true">
      <span class="cleanup-orbit" /><span class="cleanup-folder"
        ><AppIcon name="folder" :size="36" /></span
      ><i /><i /><i />
    </div>
    <h3 id="cleanup-progress-title">
      {{ preview ? '清理动画演示' : '正在清理所选内容' }}
    </h3>
    <p id="cleanup-progress-description">
      {{ count }} 个目录 · 约 {{ formatBytes(bytes) }}
    </p>
    <div class="cleanup-sweep" aria-hidden="true"><span /></div>
    <p class="cleanup-phase" role="status" aria-live="polite">{{ phase }}</p>
    <small>{{
      preview
        ? '仅展示操作过程，不会删除任何文件'
        : '保留项目源码和配置，请稍候'
    }}</small>
  </dialog>
</template>
<style scoped>
.cleanup-progress {
  box-sizing: border-box;
  width: min(400px, calc(100vw - 40px));
  border: 1px solid var(--border);
  border-radius: 20px;
  background: var(--surface);
  color: var(--text);
  padding: 34px 30px 30px;
  text-align: center;
  box-shadow: var(--shadow);
}
.cleanup-progress:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.cleanup-progress::backdrop {
  background: rgb(30 26 22 / 38%);
  backdrop-filter: blur(4px);
}
.cleanup-illustration {
  position: relative;
  display: grid;
  place-items: center;
  width: 104px;
  height: 104px;
  margin: 0 auto 22px;
}
.cleanup-folder {
  display: grid;
  place-items: center;
  width: 70px;
  height: 70px;
  border-radius: 22px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  animation: cleanup-float 1.8s ease-in-out infinite;
}
.cleanup-orbit {
  position: absolute;
  inset: 0;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: cleanup-spin 1.7s linear infinite;
}
.cleanup-illustration i {
  position: absolute;
  width: 6px;
  height: 6px;
  border-radius: 2px;
  background: var(--accent);
  left: 26px;
  top: 25px;
  animation: cleanup-particle 1.8s ease-out infinite;
}
.cleanup-illustration i:nth-of-type(2) {
  left: 70px;
  top: 60px;
  animation-delay: 0.6s;
}
.cleanup-illustration i:nth-of-type(3) {
  left: 46px;
  top: 70px;
  animation-delay: 1.2s;
}
h3 {
  margin: 0 0 10px;
  font-size: 19px;
}
p {
  margin: 0;
  color: var(--text-soft);
  font-size: 12px;
}
small {
  display: block;
  color: var(--text-soft);
  font-size: 11px;
  margin-top: 9px;
}
.cleanup-phase {
  color: var(--text);
  font-size: 13px;
  min-height: 20px;
}
.cleanup-sweep {
  height: 4px;
  margin: 23px 10px 19px;
  border-radius: 4px;
  overflow: hidden;
  background: var(--accent-soft);
}
.cleanup-sweep span {
  display: block;
  height: 100%;
  width: 35%;
  border-radius: inherit;
  background: var(--accent);
  animation: cleanup-sweep 1.6s ease-in-out infinite;
}
@keyframes cleanup-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes cleanup-float {
  50% {
    transform: translateY(-3px);
  }
}
@keyframes cleanup-particle {
  from {
    opacity: 0;
    transform: translateY(5px) scale(0.5);
  }
  25% {
    opacity: 1;
  }
  to {
    opacity: 0;
    transform: translateY(-32px) scale(0.3);
  }
}
@keyframes cleanup-sweep {
  from {
    transform: translateX(-110%);
  }
  to {
    transform: translateX(390%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cleanup-progress *,
  .cleanup-progress *::before {
    animation: none;
  }
  .cleanup-illustration i {
    display: none;
  }
  .cleanup-sweep span {
    width: 100%;
    opacity: 0.55;
  }
}
</style>
