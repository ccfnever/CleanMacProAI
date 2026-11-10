import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  developerPreview,
  largeProjects,
  largeEnvironments,
  selectableIds,
  type ProjectScan,
  type ProjectCleanResult,
} from '../lib/developerProjects';
import { useDiskStore } from './disk';

function stored(key: string, fallback: string[]): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? value
      : fallback;
  } catch {
    return fallback;
  }
}
export const useDeveloperStore = defineStore('developer-projects', () => {
  const preview = !isTauri();
  const scan = ref<ProjectScan | null>(null);
  const selected = ref(new Set<string>());
  const roots = ref(stored('dev-project-roots', ['~']));
  const exclusions = ref(stored('dev-project-exclusions', []));
  const ignored = ref(stored('dev-project-ignored', []));
  const starting = ref(false);
  const cleaning = ref(false);
  const cleanPhase = ref('');
  const error = ref('');
  const notice = ref('');
  const report = ref<ProjectCleanResult[]>([]);
  const scanning = computed(
    () => starting.value || scan.value?.status === 'scanning',
  );
  const busy = computed(() => scanning.value || cleaning.value);
  const projects = computed(() => largeProjects(scan.value?.projects ?? []));
  const environments = computed(() =>
    largeEnvironments(scan.value?.environments ?? []),
  );
  const selectedItems = computed(() =>
    projects.value.flatMap((p) =>
      ignored.value.includes(p.path)
        ? []
        : p.items.filter(
            (i) => i.selectable && p.complete && selected.value.has(i.id),
          ),
    ),
  );
  const selectedProjects = computed(() =>
    projects.value.filter((p) =>
      p.items.some((i) => selectedItems.value.some((s) => s.id === i.id)),
    ),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let demoCancelled = false;
  function persist() {
    try {
      localStorage.setItem('dev-project-roots', JSON.stringify(roots.value));
      localStorage.setItem(
        'dev-project-exclusions',
        JSON.stringify(exclusions.value),
      );
      localStorage.setItem(
        'dev-project-ignored',
        JSON.stringify(ignored.value),
      );
    } catch {
      notice.value = '设置未能保存到本机存储，本次仍然有效。';
    }
  }
  async function poll(taskId: string) {
    try {
      const next = await invoke<ProjectScan>('get_project_scan', { taskId });
      if (scan.value?.task_id !== taskId) return;
      scan.value = next;
      if (error.value.startsWith('读取扫描进度失败')) error.value = '';
      if (next.status === 'scanning')
        timer = setTimeout(() => {
          void poll(taskId);
        }, 500);
      else
        selected.value = new Set(
          [...selected.value].filter((id) =>
            selectableIds(next.projects).includes(id),
          ),
        );
    } catch (e) {
      error.value = `读取扫描进度失败：${String(e)}。正在重试，可停止扫描。`;
      if (scan.value?.task_id === taskId && scan.value.status === 'scanning')
        timer = setTimeout(() => {
          void poll(taskId);
        }, 1500);
    }
  }
  async function start() {
    if (busy.value) return;
    clearTimeout(timer);
    error.value = '';
    notice.value = '';
    report.value = [];
    selected.value = new Set();
    starting.value = true;
    try {
      if (preview) {
        demoCancelled = false;
        const data = developerPreview();
        scan.value = {
          ...data,
          status: 'scanning',
          projects: [],
          environments: [],
          current_path: '~/code',
        };
        for (const project of data.projects) {
          await new Promise((resolve) => setTimeout(resolve, 180));
          if (demoCancelled) break;
          scan.value.projects.push(project);
          scan.value.current_path = project.path;
        }
        if (!demoCancelled) scan.value.environments = data.environments;
        scan.value.status = demoCancelled ? 'cancelled' : 'completed';
        scan.value.current_path = '';
      } else {
        const taskId = await invoke<string>('start_project_scan', {
          roots: roots.value,
          exclusions: exclusions.value,
        });
        scan.value = {
          task_id: taskId,
          status: 'scanning',
          projects: [],
          environments: [],
          current_path: '',
          warnings: [],
          skipped_count: 0,
        };
        void poll(taskId);
      }
    } catch (e) {
      error.value = `无法开始扫描：${String(e)}`;
    } finally {
      starting.value = false;
    }
  }
  async function stop() {
    if (preview) {
      demoCancelled = true;
      return;
    }
    if (!scan.value) return;
    try {
      await invoke('cancel_project_scan', { taskId: scan.value.task_id });
      notice.value = '正在停止扫描，已完成结果会保留。';
    } catch (e) {
      error.value = `停止失败：${String(e)}`;
    }
  }
  function toggle(ids: string[]) {
    if (busy.value) return;
    const valid = new Set(
      selectableIds(
        projects.value.filter((p) => !ignored.value.includes(p.path)),
      ),
    );
    ids = ids.filter((id) => valid.has(id));
    const all = ids.length > 0 && ids.every((id) => selected.value.has(id));
    const next = new Set(selected.value);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    selected.value = next;
  }
  function ignore(path: string) {
    if (busy.value) return;
    ignored.value = ignored.value.includes(path)
      ? ignored.value.filter((p) => p !== path)
      : [...ignored.value, path];
    for (const project of projects.value.filter((p) => p.path === path))
      for (const item of project.items) selected.value.delete(item.id);
    persist();
  }
  async function clean(ids: string[]) {
    if (busy.value || !scan.value || !ids.length) return;
    error.value = '';
    notice.value = '';
    cleaning.value = true;
    report.value = [];
    cleanPhase.value = preview
      ? '动画演示，不会删除文件'
      : '正在校验并清理所选目录';
    const animationStarted = Date.now();
    try {
      if (preview) {
        notice.value =
          '演示模式不会执行删除。请在 macOS App 中扫描真实项目后清理。';
        return;
      }
      report.value = await invoke<ProjectCleanResult[]>('clean_project_items', {
        taskId: scan.value.task_id,
        itemIds: ids,
        permanentConfirmed: true,
      });
      selected.value = new Set();
      // Apply known outcomes even if the follow-up refresh fails.
      for (const result of report.value)
        for (const project of scan.value.projects) {
          if (result.status === 'success')
            project.items = project.items.filter((i) => i.id !== result.id);
          else {
            const item = project.items.find((i) => i.id === result.id);
            if (item) {
              item.selectable = false;
              item.bytes = result.remaining_bytes ?? 0;
              item.reason = `${result.message}；请重新扫描`;
            }
          }
        }
      cleanPhase.value = '正在更新磁盘容量';
      await useDiskStore().refreshDiskInfo();
      cleanPhase.value = '正在更新项目列表';
      scan.value = await invoke<ProjectScan>('get_project_scan', {
        taskId: scan.value.task_id,
      });
    } catch (e) {
      cleanPhase.value = '操作未完成';
      error.value = `清理或结果刷新失败：${String(e)}。请重新扫描核对剩余内容。`;
    } finally {
      // Let short operations show a calm, readable transition; no invented percentage.
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, 700 - (Date.now() - animationStarted))),
      );
      cleaning.value = false;
      cleanPhase.value = '';
    }
  }
  return {
    preview,
    scan,
    projects,
    environments,
    selected,
    roots,
    exclusions,
    ignored,
    scanning,
    cleaning,
    cleanPhase,
    busy,
    error,
    notice,
    report,
    selectedItems,
    selectedProjects,
    persist,
    start,
    stop,
    toggle,
    ignore,
    clean,
  };
});
