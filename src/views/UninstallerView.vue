<script setup lang="ts">

import { watch, computed, onMounted, onUnmounted, ref } from "vue";
import {
  formatBytes,
  invokeOrDemo,
  type CleanReport,
  type FileInfo,
  type InstalledApp,
} from "../lib/demoData";
import { useDiskStore } from "../stores/disk";
import { uninstallFeedback, type UninstallIssue } from "../lib/uninstallFeedback";
import AppIcon from "../components/AppIcon.vue";
import { compareApps, formatLastOpened, uniqueAppsTotalSize, type AppSort } from "../lib/appOccupancy";

type FacetKind = "status" | "source" | "platform" | "vendor";
type FileGroupId =
  | "binary"
  | "support"
  | "cache"
  | "preferences"
  | "logs"
  | "login"
  | "container"
  | "userData";

interface FacetItem {
  id: string;
  label: string;
  kind: FacetKind;
  count: number;
  muted?: boolean;
}

interface RelatedGroup {
  id: FileGroupId;
  label: string;
  files: FileInfo[];
  size: number;
}

const diskStore = useDiskStore();
const apps = ref<InstalledApp[]>([]);
const isLoading = ref(true);
const inspectingAppPath = ref<string | null>(null);
const isUninstalling = ref(false);
const isConfirmingUninstall = ref(false);
const permanentAcknowledged = ref(false);
const query = ref("");
const sortBy = ref<AppSort>("size");
const activeFacet = ref("status:all");
const selectedAppPaths = ref<Set<string>>(new Set());
const failedIconPaths = ref<Set<string>>(new Set());
const expandedAppPaths = ref<Set<string>>(new Set());
const isAutoScanning = ref(false);
const inspectedPaths = ref<Set<string>>(new Set());

const emit = defineEmits<{ scanning: [active: boolean];  }>();
watch(() => isLoading.value || isAutoScanning.value, (active) => emit("scanning", active), { immediate: true });

const autoScanCompletedCount = ref(0);
const notice = ref<string | null>(null);
const uninstallIssues = ref<UninstallIssue[]>([]);
const uninstallingAppName = ref("");
const uninstallReport = ref<CleanReport | null>(null);
const dataSource = ref<"native" | "unavailable">("unavailable");
let isUnmounted = false;
const inspectionPromises = new Map<string, Promise<InstalledApp | null>>();

const filteredApps = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return apps.value
    .filter((app) => matchesFacet(app, activeFacet.value))
    .filter((app) => {
      if (!keyword) return true;
      return (
        app.name.toLowerCase().includes(keyword) ||
        app.bundle_id.toLowerCase().includes(keyword) ||
        app.app_path.toLowerCase().includes(keyword)
      );
    })
    .sort((a, b) => compareApps(a, b, sortBy.value));
});

const selectedApps = computed(() =>
  apps.value.filter((app) => !app.is_system_app && selectedAppPaths.value.has(app.app_path)),
);

const selectedTotal = computed(() => uniqueAppsTotalSize(selectedApps.value));

const filteredTotalSize = computed(() => uniqueAppsTotalSize(filteredApps.value));

const listSizeLabel = computed(() => {
  if (filteredTotalSize.value <= 0) return "";
  return ` · ${formatBytes(filteredTotalSize.value)}`;
});

const scanProgressLabel = computed(() => {
  if (!isAutoScanning.value) return "";
  return ` · 正在统计 ${autoScanCompletedCount.value}/${apps.value.length}`;
});

const facetSections = computed(() => {
  const appStoreCount = apps.value.filter((app) => appSource(app) === "app_store").length;
  const macCount = apps.value.filter((app) => appPlatform(app) === "mac").length;
  const ipadCount = apps.value.filter((app) => appPlatform(app) === "ipad").length;
  const vendors = ["Apple", "Microsoft", "Google", "Adobe", "MacPaw", "其他"].map((vendor) => ({
    id: `vendor:${vendor}`,
    label: vendor,
    kind: "vendor" as const,
    count: apps.value.filter((app) => appVendor(app) === vendor).length,
  }));

  return [
    {
      title: "",
      items: [
        { id: "status:all", label: "所有应用程序", kind: "status" as const, count: apps.value.length },
        { id: "status:unused", label: "未使用（90 天）", kind: "status" as const, count: unusedApps.value.length },
        { id: "status:leftovers", label: "含关联数据", kind: "status" as const, count: leftoverApps.value.length },
        { id: "status:unknown", label: "暂无打开记录", kind: "status" as const, count: unknownUsageApps.value.length },
        { id: "status:selected", label: "已选中", kind: "status" as const, count: selectedAppPaths.value.size },
      ],
    },
    {
      title: "商店",
      items: [
        { id: "source:app_store", label: "App Store", kind: "source" as const, count: appStoreCount },
        { id: "source:other", label: "其他", kind: "source" as const, count: apps.value.length - appStoreCount },
      ],
    },
    {
      title: "平台",
      items: [
        { id: "platform:mac", label: "Mac 应用", kind: "platform" as const, count: macCount },
        { id: "platform:ipad", label: "iPhone 和 iPad 应用", kind: "platform" as const, count: ipadCount },
      ],
    },
    { title: "供应商", items: vendors },
  ];
});

const unusedApps = computed(() =>
  apps.value.filter((app) => app.last_opened_at != null && Number.isFinite(app.last_opened_at)
    && app.last_opened_at > 0 && app.last_opened_at < Date.now() / 1000 - 90 * 86400),
);
const leftoverApps = computed(() => apps.value.filter((app) => app.related_size > 0));
const unknownUsageApps = computed(() => apps.value.filter(app =>
  inspectedPaths.value.has(app.app_path) && (app.last_opened_at == null || !Number.isFinite(app.last_opened_at) || app.last_opened_at <= 0)));


const isInspecting = computed(() => (appPath: string) => inspectingAppPath.value === appPath);

function appTotalSize(app: InstalledApp): number {
  return app.app_size + app.related_size;
}

function appSizeLabel(app: InstalledApp): string {
  if (isInspecting.value(app.app_path)) return "统计中...";
  const size = appTotalSize(app);
  return size > 0 ? formatBytes(size) : "待统计";
}

function appInitial(app: InstalledApp): string {
  return app.name.trim().charAt(0).toUpperCase();
}

function appIconSrc(app: InstalledApp): string | null {
  const source = app.icon_data_url || app.icon_path;
  if (!source || failedIconPaths.value.has(source)) return null;
  return source;
}

function markIconFailed(app: InstalledApp) {
  const source = app.icon_data_url || app.icon_path;
  if (!source) return;
  failedIconPaths.value = new Set([...failedIconPaths.value, source]);
}

function iconTone(app: InstalledApp): string {
  const tones = ["#6dd5fa", "#5a8dee", "#7f8cff", "#18c3a3", "#ffb457", "#ff6f91"];
  let hash = 0;
  for (const char of app.bundle_id) hash += char.charCodeAt(0);
  return tones[hash % tones.length];
}

function appVendor(app: InstalledApp): string {
  const id = app.bundle_id.toLowerCase();
  if (id.startsWith("com.apple.")) return "Apple";
  if (id.startsWith("com.microsoft.")) return "Microsoft";
  if (id.startsWith("com.google.")) return "Google";
  if (id.startsWith("com.adobe.")) return "Adobe";
  if (id.startsWith("com.macpaw.")) return "MacPaw";
  return "其他";
}

function appSource(app: InstalledApp): "app_store" | "other" {
  return app.is_app_store === true ? "app_store" : "other";
}

function appPlatform(app: InstalledApp): "mac" | "ipad" {
  return app.is_ios_app === true ? "ipad" : "mac";
}

function matchesFacet(app: InstalledApp, facet: string): boolean {
  const [kind, value] = facet.split(":");
  if (kind === "status") {
    if (value === "all") return true;
    if (value === "unused") return unusedApps.value.some((item) => item.app_path === app.app_path);
    if (value === "leftovers") return app.related_size > 0;
    if (value === "unknown") return unknownUsageApps.value.some(item => item.app_path === app.app_path);
    if (value === "selected") return selectedAppPaths.value.has(app.app_path);
  }
  if (kind === "source") return appSource(app) === value;
  if (kind === "platform") return appPlatform(app) === value;
  if (kind === "vendor") return appVendor(app) === value;
  return false;
}

function classifyFile(file: FileInfo): FileGroupId {
  const path = file.path.toLowerCase();
  if (path.includes("caches")) return "cache";
  if (path.includes("preferences") || path.endsWith(".plist")) return "preferences";
  if (path.includes("logs")) return "logs";
  if (path.includes("launchagents") || path.includes("loginitems")) return "login";
  if (path.includes("containers")) return "container";
  if (path.includes("application support")) return "support";
  return "userData";
}

function fileGroups(app: InstalledApp): RelatedGroup[] {
  const groupMap = new Map<FileGroupId, RelatedGroup>([
    [
      "binary",
      {
        id: "binary",
        label: "应用本体",
        files: [{ path: app.app_path, size: app.app_size }],
        size: app.app_size,
      },
    ],
    ["support", { id: "support", label: "支持文件", files: [], size: 0 }],
    ["cache", { id: "cache", label: "缓存", files: [], size: 0 }],
    ["preferences", { id: "preferences", label: "偏好设置", files: [], size: 0 }],
    ["logs", { id: "logs", label: "日志", files: [], size: 0 }],
    ["login", { id: "login", label: "登录项", files: [], size: 0 }],
    ["container", { id: "container", label: "容器", files: [], size: 0 }],
    ["userData", { id: "userData", label: "用户数据", files: [], size: 0 }],
  ]);

  for (const file of app.related_files) {
    const group = groupMap.get(classifyFile(file));
    if (!group) continue;
    group.files.push(file);
    group.size += file.size;
  }

  return Array.from(groupMap.values()).filter((group) => group.files.length > 0 || group.id === "binary");
}

function groupIcon(groupId: FileGroupId): string {
  const icons: Record<FileGroupId, string> = {
    binary: "▣",
    support: "▰",
    cache: "▤",
    preferences: "◷",
    logs: "≡",
    login: "⏻",
    container: "□",
    userData: "▥",
  };
  return icons[groupId];
}

onMounted(async () => {
  document.addEventListener("keydown", handleDialogKeydown);
  const result = await invokeOrDemo<InstalledApp[]>("list_installed_apps", [], undefined, 15000);
  if (result.source === "error") {
    notice.value = "暂时无法读取应用列表，请重新打开应用管理后再试。";
    isLoading.value = false;
    return;
  }
  if (result.source === "demo") {
    apps.value = [];
    notice.value = "请从 CleanMacProAI 的 macOS 桌面应用打开卸载器；浏览器预览无法卸载应用。";
    isLoading.value = false;
    return;
  }
  apps.value = result.data;
  dataSource.value = "native";
  selectedAppPaths.value = new Set();
  expandedAppPaths.value = new Set();
  notice.value = result.source === "empty" ? "没有找到可卸载的应用。" : null;
  isLoading.value = false;
  void scanAppsInDisplayOrder(result.data);
});

onUnmounted(() => {
  isUnmounted = true;
  document.removeEventListener("keydown", handleDialogKeydown);
});

async function scanAppsInDisplayOrder(appList: InstalledApp[]) {
  isAutoScanning.value = true;
  autoScanCompletedCount.value = 0;
  const queue = [...appList].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));

  try {
    for (const app of queue) {
      if (isUnmounted) return;
      await inspectApp(app.app_path);
      if (isUnmounted) return;
      autoScanCompletedCount.value += 1;
    }
  } finally {
    isAutoScanning.value = false;
  }
}

async function inspectApp(appPath: string) {
  if (!appPath) return null;

  const pending = inspectionPromises.get(appPath);
  if (pending) return pending;

  const request = inspectAppOnce(appPath);
  inspectionPromises.set(appPath, request);
  try {
    return await request;
  } finally {
    if (inspectionPromises.get(appPath) === request) {
      inspectionPromises.delete(appPath);
    }
  }
}

async function inspectAppOnce(appPath: string) {

  const current = apps.value.find((app) => app.app_path === appPath);
  if (!current) return null;
  if (inspectedPaths.value.has(appPath)) return current;

  inspectingAppPath.value = appPath;
  const result = await invokeOrDemo<InstalledApp>(
    "inspect_installed_app",
    current,
    {
      bundleId: current.bundle_id,
      appPath: current.app_path,
    },
  );

  if (result.source === "error") {
    if (!isUninstalling.value) notice.value = `暂时无法读取 ${current.name} 的详情，已保留应用列表。可稍后展开重试。`;
    if (inspectingAppPath.value === appPath) inspectingAppPath.value = null;
    return null;
  }
  inspectedPaths.value = new Set([...inspectedPaths.value, appPath]);
  apps.value = apps.value.map((app) => (app.app_path === appPath ? result.data : app));
  if (result.source === "demo") {
    notice.value = "当前环境无法读取该应用详情，已保留快速列表数据。";
  }
  if (inspectingAppPath.value === appPath) {
    inspectingAppPath.value = null;
  }
  return result.data;
}

function setFacet(item: FacetItem) {
  activeFacet.value = item.id;
}

function toggleExpanded(app: InstalledApp) {
  const next = new Set(expandedAppPaths.value);
  if (next.has(app.app_path)) {
    next.delete(app.app_path);
  } else {
    next.add(app.app_path);
    void inspectApp(app.app_path);
  }
  expandedAppPaths.value = next;
}

function toggleSelected(appPath: string) {
  if (isUninstalling.value || apps.value.find(app => app.app_path === appPath)?.is_system_app) return;
  isConfirmingUninstall.value = false;
  const next = new Set(selectedAppPaths.value);
  if (next.has(appPath)) {
    next.delete(appPath);
  } else {
    next.add(appPath);
  }
  selectedAppPaths.value = next;
  uninstallReport.value = null;
}

async function openAppDirectory(app: Pick<InstalledApp, "name" | "app_path">) {
  const result = await invokeOrDemo<void>("open_in_finder", undefined, { path: app.app_path });
  if (result.source === "error") {
    notice.value = `暂时无法在 Finder 中显示 ${app.name}，请确认应用仍在原位置。`;
  }
}

const selectableVisible = computed(() => filteredApps.value.filter(app => !app.is_system_app));
const allVisibleSelected = computed(() => selectableVisible.value.length > 0 && selectableVisible.value.every(app => selectedAppPaths.value.has(app.app_path)));
const someVisibleSelected = computed(() => selectableVisible.value.some(app => selectedAppPaths.value.has(app.app_path)));
function selectAllVisible() {
  if (isUninstalling.value) return;
  isConfirmingUninstall.value = false;
  const next = new Set(selectedAppPaths.value);
  for (const app of selectableVisible.value) {
    if (allVisibleSelected.value) next.delete(app.app_path); else next.add(app.app_path);
  }
  selectedAppPaths.value = next;
}

async function uninstallSelected() {
  if (!isConfirmingUninstall.value || selectedApps.value.length === 0 || isUninstalling.value || dataSource.value !== "native") return;
  const mode = "permanent";
  if (!permanentAcknowledged.value) return;
  isConfirmingUninstall.value = false;
  isUninstalling.value = true;
  uninstallReport.value = null;
  const targets = [...selectedApps.value];
  let attemptedNativeUninstall = false;
  const removedIds = new Set<string>();
  const failedIds = new Set<string>();
  const issues: UninstallIssue[] = [];
  uninstallIssues.value = [];
  notice.value = null;
  let authorizationCancelled = false;
  const addIssue = (app: InstalledApp, reason: string, path = app.app_path) => {
    const feedback = uninstallFeedback(reason);
    issues.push({ name: app.name, path, ...feedback });
    if (feedback.cancelled) authorizationCancelled = true;
  };
  const aggregate: CleanReport = { cleaned_count: 0, freed_bytes: 0, processed_bytes: 0, deletion_mode: mode, skipped_count: 0, errors: [] };

  try {
    for (const app of targets) {
      if (authorizationCancelled) {
        failedIds.add(app.app_path);
        issues.push({ name: app.name, path: app.app_path, message: "本次卸载已停止，此应用尚未处理。" });
        continue;
      }
      uninstallingAppName.value = app.name;
      attemptedNativeUninstall = true;
      const result = await invokeOrDemo<CleanReport>("uninstall_app", {
        cleaned_count: 0,
        freed_bytes: 0,
        skipped_count: 0,
        errors: [],
      }, {
        bundleId: app.bundle_id,
        appPath: app.app_path,
        mode,
        permanentConfirmed: permanentAcknowledged.value,
      });
      if (result.source === "error") {
        failedIds.add(app.app_path);
        addIssue(app, result.error);
        continue;
      }
      if (result.source !== "native") {
        failedIds.add(app.app_path);
        addIssue(app, "未执行");
        continue;
      }
      aggregate.cleaned_count += result.data.cleaned_count;
      aggregate.freed_bytes += result.data.freed_bytes;
      aggregate.processed_bytes = (aggregate.processed_bytes ?? 0) + (result.data.processed_bytes ?? result.data.freed_bytes);
      aggregate.skipped_count += result.data.skipped_count;
      aggregate.errors.push(...result.data.errors);
      for (const error of result.data.errors) {
        if (normalizePath(error.path) !== normalizePath(app.app_path)) addIssue(app, error.reason, error.path);
      }
      const appRemovalError = result.data.errors.find(
        (error) => normalizePath(error.path) === normalizePath(app.app_path),
      );
      if (appRemovalError) {
        failedIds.add(app.app_path);
        addIssue(app, appRemovalError.reason);
        continue;
      }
      removedIds.add(app.app_path);
    }

    uninstallIssues.value = issues;
    if (removedIds.size > 0) {
      uninstallReport.value = aggregate;
      apps.value = apps.value.filter((item) => !removedIds.has(item.app_path));
    }
    selectedAppPaths.value = failedIds;
    expandedAppPaths.value = new Set(
      [...expandedAppPaths.value].filter((appPath) => !removedIds.has(appPath)),
    );

    if (removedIds.size === targets.length && aggregate.errors.length === 0) {
      notice.value = `已将 ${removedIds.size} 个应用及关联残留永久删除，无法从废纸篓恢复。`;
    } else if (removedIds.size === targets.length) {
      notice.value = `已将 ${removedIds.size} 个应用永久删除；${aggregate.errors.length} 个关联残留未能处理。`;
    } else if (removedIds.size > 0) {
      notice.value = `已卸载 ${removedIds.size} 个应用，${failedIds.size} 个应用未完成。未完成的应用仍保持勾选，可查看下方原因后重试。`;
    } else {
      notice.value = authorizationCancelled ? "已停止本次卸载。剩余应用仍保持勾选，可稍后重新尝试。" : "所选应用暂未能卸载。请查看下方说明，处理后可重新尝试。";
    }
  } finally {
    // Re-read actual disk space even if deletion partially fails or a later call errors.
    try {
      if (attemptedNativeUninstall) await diskStore.refreshDiskInfo();
    } finally {
      isUninstalling.value = false;
      uninstallingAppName.value = "";
      permanentAcknowledged.value = false;
    }
  }
}

function requestUninstall() {
  if (selectedApps.value.length === 0 || isUninstalling.value || dataSource.value !== "native") return;
  permanentAcknowledged.value = false;
  isConfirmingUninstall.value = true;
}

function handleDialogKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && !isUninstalling.value) {
    isConfirmingUninstall.value = false;
  }
}

function normalizePath(path: string): string {
  return path.replace(/\/$/, "");
}
</script>

<template>
  <section class="uninstaller-page">
    <div class="uninstaller-body">
      <aside class="facet-panel" aria-label="应用归类">
        <div
          v-for="section in facetSections"
          :key="section.title || 'status'"
          class="facet-section"
        >
          <p v-if="section.title">{{ section.title }}</p>
          <button
            v-for="item in section.items"
            :key="item.id"
            type="button"
            :class="['facet-item', { active: activeFacet === item.id, muted: item.count === 0 }]"
            @click="setFacet(item)"
          >
            <span>{{ item.label }}</span>
            <strong>{{ item.count }}</strong>
          </button>
        </div>
      </aside>

      <main class="apps-panel">
        <div class="apps-head">
          <div>
            <p class="section-kicker">应用与关联文件</p>
            <h1>卸载之前，先把它留下的东西看清楚。</h1>
            <p>总占用包含应用本体与关联数据；展开可查看缓存、容器和用户数据的具体来源。</p>
          </div>
          <div class="apps-head-actions">
            <label class="search-box">
              <AppIcon name="search" :size="15" />
              <input v-model="query" type="search" placeholder="搜索名称、Bundle ID 或路径" />
            </label>
            <label class="select-visible"><input type="checkbox" aria-label="全选当前筛选结果" :checked="allVisibleSelected" :indeterminate="someVisibleSelected && !allVisibleSelected" :disabled="isUninstalling || !selectableVisible.length" @change="selectAllVisible" />{{ allVisibleSelected ? '取消全选' : '全选当前列表' }}</label>
          </div>
        </div>

        <section v-if="notice || uninstallIssues.length" class="uninstall-feedback" aria-live="polite">
          <p v-if="notice" class="notice">{{ notice }}</p>
          <details v-if="uninstallIssues.length" class="uninstall-issues" open>
            <summary>查看 {{ uninstallIssues.length }} 个未完成项目</summary>
            <ul>
              <li v-for="(issue, index) in uninstallIssues" :key="`${issue.path}-${index}`">
                <div><strong>{{ issue.name }}</strong><span>{{ issue.message }}</span><small :title="issue.path">{{ issue.path }}</small></div>
                <button type="button" @click="openAppDirectory({ name: issue.name, app_path: issue.path })">在 Finder 中查看</button>
              </li>
            </ul>
            <button v-if="selectedApps.length && !isUninstalling" type="button" class="retry-uninstall" @click="requestUninstall">重新尝试未完成的应用</button>
          </details>
        </section>

        <p v-if="activeFacet === 'status:unused' || activeFacet === 'status:unknown'" class="filter-explanation">{{ activeFacet === 'status:unused' ? '仅显示有打开记录且超过 90 天未打开的应用；暂无记录不代表未使用。' : '仅显示已检查但系统未提供打开记录的应用，不能据此判断是否使用过。' }}{{ isAutoScanning ? ' 正在补充打开记录，结果会实时更新。' : '' }}</p>
        <div v-if="!isLoading && !filteredApps.length" class="filter-explanation">当前分类与搜索条件下没有符合的应用。</div>
        <div class="list-toolbar">
          <span class="list-count">
            {{ filteredApps.length }} 个应用程序{{ listSizeLabel }}{{ scanProgressLabel }}
            <span v-if="isAutoScanning" class="scan-spinner" aria-label="正在统计"></span>
          </span>
          <label class="app-sort">排序方式
            <select v-model="sortBy" aria-label="应用排序方式">
              <option value="size">占用大小 · 从大到小</option>
              <option value="opened">上次打开 · 最近优先</option>
              <option value="name">名称 · A–Z</option>
            </select>
          </label>
        </div>

        <div v-if="isLoading" class="loading-state">正在读取应用列表...</div>

        <div v-else class="app-tree">
          <article
            v-for="app in filteredApps"
            :key="app.app_path"
            :class="['app-node', { expanded: expandedAppPaths.has(app.app_path) }]"
          >
            <div class="app-main">
              <button
                type="button"
                :class="['selection-dot', { checked: selectedAppPaths.has(app.app_path) }]"
                :aria-label="app.is_system_app ? `${app.name} 受系统保护，无法卸载` : `选择 ${app.name}`"
                :disabled="app.is_system_app || isUninstalling"
                :title="app.is_system_app ? '此应用受保护，无法卸载；仍可展开查看详情' : undefined"
                @click="toggleSelected(app.app_path)"
              >
                <span>✓</span>
              </button>
              <button type="button" class="expand-hit" :title="app.app_path" :aria-expanded="expandedAppPaths.has(app.app_path)" @click="toggleExpanded(app)">
                <span class="app-icon-wrap">
                  <img
                    v-if="appIconSrc(app)"
                    class="app-logo"
                    :src="appIconSrc(app) || undefined"
                    :alt="`${app.name} 图标`"
                    @error="markIconFailed(app)"
                  />
                  <span
                    v-else
                    class="app-icon"
                    :style="{ background: `linear-gradient(135deg, ${iconTone(app)}, #294f93)` }"
                  >
                    {{ appInitial(app) }}
                  </span>
                </span>
                <span class="app-identity">
                  <strong>{{ app.name }} <span v-if="app.is_system_app" class="protected-label">受保护</span></strong>
                  <small>{{ appVendor(app) }} · {{ app.bundle_id }}</small>
                  <small>上次打开：{{ formatLastOpened(app.last_opened_at) }}</small>
                </span>
              </button>
              <button type="button" class="chevron" :aria-label="`${expandedAppPaths.has(app.app_path) ? '收起' : '展开'} ${app.name} 的关联文件`" :aria-expanded="expandedAppPaths.has(app.app_path)" @click="toggleExpanded(app)">{{ expandedAppPaths.has(app.app_path) ? "⌄" : "›" }}</button>
              <div class="row-size" :title="app.app_path">
                <strong>{{ appSizeLabel(app) }}<small v-if="appTotalSize(app) > 0"> 总占用</small></strong>
                <small v-if="appTotalSize(app) > 0">本体 {{ formatBytes(app.app_size) }} · 数据 {{ formatBytes(app.related_size) }}</small>
              </div>
              <button
                type="button"
                class="open-app-button"
                :aria-label="`打开 ${app.name} 的应用目录`"
                :title="`在 Finder 中打开 ${app.name} 的应用目录`"
                @click.stop="openAppDirectory(app)"
              >
                  <AppIcon name="folder" :size="15" />
              </button>
            </div>

            <div v-if="expandedAppPaths.has(app.app_path)" class="file-tree">
              <section v-for="group in fileGroups(app)" :key="group.id" class="file-group">
                <div class="group-row">
                  <span class="group-icon">{{ groupIcon(group.id) }}</span>
                  <strong>{{ group.label }}</strong>
                  <span class="group-size">{{ formatBytes(group.size) }}</span>
                </div>
                <div v-for="file in group.files" :key="file.path" class="file-row" :title="file.path">
                  <span class="file-icon">▰</span>
                  <span>{{ file.path }}</span>
                  <strong>{{ formatBytes(file.size) }}</strong>
                </div>
              </section>
            </div>
          </article>

          <div v-if="filteredApps.length === 0" class="empty-row">
            没有匹配的应用
          </div>
        </div>
      </main>
    </div>

    <footer :class="['bottom-bar', { confirming: isConfirmingUninstall }]">
      <template v-if="!isConfirmingUninstall">
        <div class="selection-summary">
          <strong>{{ selectedAppPaths.size }} 个应用</strong>
          <span>{{ selectedTotal > 0 ? `待处理大小 ${formatBytes(selectedTotal)}` : "勾选应用后可继续" }}</span>
        </div>
        <button type="button" class="uninstall-orb" :title="dataSource !== 'native' ? '请在 macOS 桌面应用中执行卸载' : undefined" :disabled="selectedAppPaths.size === 0 || isUninstalling || dataSource !== 'native'" @click="requestUninstall">
          <AppIcon name="trash" :size="16" /> {{ isUninstalling ? `正在处理 ${uninstallingAppName}` : "准备卸载" }}
        </button>
      </template>
      <template v-else>
        <div class="confirm-symbol" aria-hidden="true">!</div>
        <div class="confirm-copy">
          <strong>确认将 {{ selectedApps.length }} 个应用及关联文件永久删除？</strong>
          <span>数据大小 {{ formatBytes(selectedTotal) }}。文件将直接删除，无法从废纸篓恢复。共享容器数据会保留；应用本体需要额外权限时，会弹出 macOS 管理员授权窗口。取消授权会停止后续卸载。</span>
          <label class="permanent-ack"><input v-model="permanentAcknowledged" type="checkbox" /> 我理解永久删除无法从废纸篓恢复</label>
        </div>
        <div class="confirm-actions">
          <button type="button" class="confirm-cancel" @click="isConfirmingUninstall = false">取消</button>
          <button type="button" class="confirm-submit" :disabled="!permanentAcknowledged" @click="uninstallSelected">确认永久删除</button>
        </div>
      </template>
    </footer>

    <div v-if="uninstallReport" class="report-panel">
      <span>✓</span>
      <p>
        已处理 {{ formatBytes(uninstallReport.processed_bytes ?? uninstallReport.freed_bytes) }}，处理
        {{ uninstallReport.cleaned_count.toLocaleString() }} 个项目。{{ uninstallReport.deletion_mode === 'permanent' ? '项目已永久删除，无法从废纸篓恢复。' : '项目已移入废纸篓；清空后才会释放空间。' }}
      </p>
    </div>

  </section>
</template>

<style scoped>
*:has(> .file-ai-tip:hover), *:has(> .file-ai-tip:focus), .directory-table:has(.file-ai-tip:hover), .directory-table:has(.file-ai-tip:focus), .table-shell:has(.file-ai-tip:hover), .table-shell:has(.file-ai-tip:focus), .inline-detail:has(.file-ai-tip:hover), .inline-detail:has(.file-ai-tip:focus), .project-list:has(.file-ai-tip:hover), .project-list:has(.file-ai-tip:focus), .startup-list:has(.file-ai-tip:hover), .startup-list:has(.file-ai-tip:focus), .file-tree:has(.file-ai-tip:hover), .file-tree:has(.file-ai-tip:focus) { overflow:visible; }

.permanent-ack { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; }
.confirm-submit:disabled { opacity: .45; cursor: not-allowed; }

.uninstaller-page {
  position: relative;
  min-height: 100vh;
  margin: 0;
  padding: 0 0 64px;
  overflow: hidden;
  border-left: 1px solid rgba(207, 228, 247, 0.18);
  border-radius: 0;
  background:
    linear-gradient(180deg, rgba(92, 166, 207, 0.94), rgba(65, 70, 132, 0.98)),
    #4d7ca9;
  color: #eaf6ff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 30px 80px rgba(36, 61, 92, 0.22);
}

.uninstaller-top {
  display: grid;
  grid-template-columns: 32px 1fr auto 264px 104px;
  align-items: center;
  gap: 14px;
  height: 48px;
  padding: 7px 18px 0 24px;
  color: rgba(233, 247, 255, 0.76);
  font-size: 13px;
  font-weight: 800;
}

.uninstaller-top strong {
  justify-self: center;
  margin-right: 130px;
  color: rgba(238, 249, 255, 0.82);
  font-size: 14px;
}

.back-button {
  width: 28px;
  height: 28px;
  border: 0;
  background: transparent;
  color: #d8edf8;
  font-size: 32px;
  line-height: 1;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 34px;
  padding: 0 16px;
  border-radius: 10px;
  background: rgba(39, 80, 112, 0.54);
  color: rgba(239, 250, 255, 0.86);
}

.search-box input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #fff;
  font-weight: 800;
}

.search-box input::placeholder {
  color: rgba(235, 247, 255, 0.62);
}

.assistant-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 32px;
  border: 0;
  border-radius: 999px;
  background: rgba(35, 79, 111, 0.68);
  color: #ddf3ff;
  font-weight: 900;
}

.assistant-pill span {
  width: 18px;
  height: 8px;
  border-radius: 999px;
  background: radial-gradient(circle at 4px 4px, #91e5ff 0 3px, transparent 4px),
    radial-gradient(circle at 14px 4px, #91e5ff 0 3px, transparent 4px);
}

.uninstaller-body {
  display: grid;
  grid-template-columns: minmax(210px, 282px) minmax(500px, 1fr);
  gap: clamp(20px, 3.2vw, 54px);
  padding: 6px 34px 0 26px;
}

.facet-panel {
  color: rgba(233, 247, 255, 0.72);
}

.facet-section {
  display: grid;
  gap: 2px;
  margin-bottom: 13px;
}

.facet-section p {
  margin: 0 0 4px 12px;
  color: rgba(211, 232, 246, 0.46);
  font-size: 12px;
  font-weight: 900;
}

.facet-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 29px;
  padding: 0 10px;
  border: 0;
  border-radius: 18px;
  background: transparent;
  color: inherit;
  text-align: left;
  font-size: 13px;
  font-weight: 850;
}

.facet-item.active {
  background: rgba(54, 101, 139, 0.62);
  color: #fff;
}

.facet-item.muted {
  opacity: 0.55;
}

.facet-item strong {
  font-size: 12px;
}

.apps-panel {
  min-width: 520px;
}

.apps-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-top: 10px;
}

.apps-head h1 {
  margin: 0;
  color: #fff;
  font-size: 28px;
  line-height: 1.1;
  letter-spacing: 0;
}

.apps-head p {
  margin: 8px 0 0;
  color: rgba(235, 248, 255, 0.74);
  font-size: 13px;
  font-weight: 750;
}

.select-visible,
.list-toolbar button {
  min-height: 30px;
  border: 0;
  border-radius: 999px;
  background: rgba(39, 80, 112, 0.35);
  color: rgba(239, 250, 255, 0.78);
  font-size: 12px;
  font-weight: 850;
}

.select-visible {
  padding: 0 14px;
}

.notice {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 12px;
  background: rgba(255, 215, 92, 0.18);
  color: #fff4bf;
  font-size: 12px;
  font-weight: 800;
}

.list-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 24px 0 10px;
  color: rgba(235, 248, 255, 0.64);
  font-size: 12px;
  font-weight: 850;
}

.list-count {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.scan-spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background:
    conic-gradient(from 0deg, #53d8d1, #9ae6ff, rgba(154, 230, 255, 0.12), #53d8d1);
  mask: radial-gradient(circle, transparent 48%, #000 52%);
  animation: scan-spin 780ms linear infinite;
}

.list-toolbar button {
  padding: 0 2px;
  background: transparent;
}

.loading-state,
.empty-row {
  padding: 50px;
  color: rgba(235, 248, 255, 0.68);
  text-align: center;
  font-weight: 850;
}

.app-tree {
  max-height: calc(100vh - 190px);
  padding-right: 14px;
  overflow: auto;
}

.app-node {
  border-radius: 14px;
}

.app-main {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) 22px 92px 34px;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  color: rgba(245, 251, 255, 0.93);
  font-weight: 900;
}

.expand-hit {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  font-weight: 900;
}

.expand-hit strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-icon-wrap,
.app-icon,
.app-logo {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
}

.app-icon-wrap {
  display: grid;
  place-items: center;
}

.app-icon,
.app-logo {
  display: grid;
  place-items: center;
  border-radius: 8px;
}

.app-icon {
  color: #fff;
  font-weight: 950;
  box-shadow: 0 10px 22px rgba(22, 44, 74, 0.18);
}

.app-logo {
  object-fit: contain;
  filter: drop-shadow(0 10px 18px rgba(22, 44, 74, 0.22));
}

.selection-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 2px solid rgba(221, 239, 251, 0.58);
  border-radius: 50%;
  background: transparent;
  color: transparent;
  font-size: 10px;
  line-height: 1;
  font-weight: 950;
  transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}

.selection-dot span {
  display: block;
  transform: translateY(-0.5px);
  line-height: 1;
}

.selection-dot.checked {
  border-color: #53d8d1;
  background: #35c8c0;
  color: #fff;
  box-shadow: 0 0 0 3px rgba(53, 200, 192, 0.16);
}

.selection-dot.small {
  width: 16px;
  height: 16px;
  border-width: 1.5px;
  font-size: 10px;
}

.selection-dot.tiny {
  width: 14px;
  height: 14px;
  border-width: 1.5px;
  font-size: 9px;
}

.chevron,
.row-size {
  justify-self: end;
}

.open-app-button {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid rgba(215, 239, 255, 0.2);
  border-radius: 7px;
  background: rgba(22, 78, 111, 0.28);
  color: rgba(239, 250, 255, 0.78);
  font-size: 17px;
  line-height: 1;
}

.open-app-button:hover {
  border-color: rgba(215, 239, 255, 0.45);
  background: rgba(22, 78, 111, 0.5);
  color: #fff;
}

.chevron {
  color: rgba(235, 248, 255, 0.78);
  font-size: 22px;
}

.row-size {
  color: rgba(235, 248, 255, 0.74);
  font-size: 13px;
}

.file-tree {
  margin: -2px 0 8px 62px;
}

.file-group {
  display: grid;
  gap: 4px;
  margin: 6px 0 8px;
}

.group-row,
.file-row {
  display: grid;
  align-items: center;
  gap: 10px;
  min-height: 28px;
}

.group-row {
  grid-template-columns: 24px 1fr 82px;
  color: rgba(246, 252, 255, 0.92);
  font-size: 12px;
  font-weight: 900;
}

.file-row {
  grid-template-columns: 24px 1fr 82px;
  padding-left: 30px;
  color: rgba(238, 249, 255, 0.86);
  font-size: 12px;
  font-weight: 850;
}

.file-row span:nth-child(2) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-icon,
.file-icon {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: linear-gradient(180deg, #47d2ff, #0792d9);
  color: #dff9ff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.38);
}

.file-icon {
  background: linear-gradient(180deg, #3ad0fa, #0a83c6);
  font-size: 10px;
}

.group-size,
.file-row strong {
  justify-self: end;
  color: rgba(239, 250, 255, 0.7);
}

.bottom-bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 260px;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  height: 64px;
  background: rgba(49, 53, 122, 0.45);
  color: rgba(230, 242, 255, 0.76);
  font-size: 14px;
  font-weight: 850;
  backdrop-filter: blur(14px);
}

.uninstall-orb {
  width: 64px;
  height: 64px;
  margin-top: -18px;
  border: 3px solid #ff6f9f;
  border-radius: 50%;
  background: rgba(116, 146, 190, 0.86);
  color: #fff;
  font-size: 14px;
  font-weight: 950;
  box-shadow: 0 0 0 4px rgba(255, 117, 166, 0.22), 0 18px 42px rgba(28, 32, 78, 0.32);
}

.uninstall-orb:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}

.confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(20, 29, 57, 0.58);
  backdrop-filter: blur(12px);
}

.confirm-dialog {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  gap: 18px;
  width: min(480px, 100%);
  padding: 24px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 8px;
  background: rgba(235, 246, 255, 0.97);
  color: #22314d;
  box-shadow: 0 28px 80px rgba(16, 25, 55, 0.42);
}

.confirm-symbol {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: #ffe2e9;
  color: #bd3158;
  font-size: 25px;
  font-weight: 900;
}

.confirm-copy p {
  margin: 1px 0 6px;
  color: #bd3158;
  font-size: 12px;
  font-weight: 850;
}

.confirm-copy h2 {
  margin: 0;
  color: #1e2c46;
  font-size: 20px;
  line-height: 1.35;
}

.confirm-copy span {
  display: block;
  margin-top: 10px;
  color: #5c6b82;
  font-size: 13px;
  line-height: 1.6;
}

.confirm-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 4px;
}

.confirm-actions button {
  min-height: 40px;
  padding: 0 17px;
  border-radius: 7px;
  font-weight: 800;
}

.confirm-cancel {
  border: 1px solid #b7c5d7;
  background: #fff;
  color: #42526b;
}

.confirm-submit {
  border: 1px solid #c7355e;
  background: #c7355e;
  color: #fff;
}

.confirm-submit:hover {
  background: #a9274c;
}

.report-panel {
  position: absolute;
  right: 28px;
  bottom: 76px;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 520px;
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(18, 52, 79, 0.56);
  color: #ecf9ff;
  font-size: 13px;
  font-weight: 800;
}

.report-panel p {
  margin: 0;
}

@media (max-width: 1180px) {
  .uninstaller-body {
    grid-template-columns: 250px 1fr;
    gap: 36px;
    padding-right: 24px;
    padding-left: 24px;
  }

  .bottom-bar {
    left: 260px;
  }
}

@keyframes scan-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>

<style scoped>
.uninstall-feedback { border-bottom: 1px solid var(--border); background: var(--surface-soft); }
.uninstall-feedback .notice { margin: 0; border: 0; background: transparent; }
.uninstall-issues { padding: 0 20px 16px; color: var(--text); }
.uninstall-issues summary { cursor: pointer; font-size: 12px; font-weight: 600; }
.uninstall-issues ul { padding: 0; margin: 10px 0; list-style: none; }
.uninstall-issues li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; border-top: 1px solid var(--border); }
.uninstall-issues li div { display: grid; gap: 4px; min-width: 0; }
.uninstall-issues strong { font-size: 12px; }
.uninstall-issues span { font-size: 12px; color: var(--text-soft); line-height: 1.6; }
.uninstall-issues small { overflow: hidden; font-size: 10px; color: var(--text-faint); text-overflow: ellipsis; white-space: nowrap; }
.uninstall-issues button { flex-shrink: 0; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; color: var(--accent); background: var(--surface); cursor: pointer; font-size: 11px; }
.select-visible { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; white-space: nowrap; }
.select-visible input { accent-color: var(--accent); width: 15px; height: 15px; }
.filter-explanation { padding: 12px 20px; margin: 0; color: var(--text-soft); font-size: 11px; line-height: 1.6; }
.protected-label { margin-left: 6px; color: var(--text-faint); font-size: 9px; font-weight: 500; }
.selection-dot:disabled { cursor: not-allowed; opacity: .4; }
button.chevron { display: grid; place-items: center; min-width: 32px; min-height: 36px; padding: 0; border: 0; border-radius: 8px; background: transparent; cursor: pointer; }
button.chevron:hover, button.chevron:focus-visible { color: var(--accent); background: var(--accent-soft); outline-offset: 2px; }
.permanent-ack { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; }
.confirm-submit:disabled { opacity: .45; cursor: not-allowed; }

/* v4 table layout: native discovery, inspection and uninstall calls remain unchanged. */
.uninstaller-page {
  position: relative;
  min-height: 0;
  margin: 20px auto 0;
  padding: 0 0 78px;
  overflow: visible;
  border: 0;
  border-radius: 0;
  color: var(--text);
  background: transparent;
  box-shadow: none;
  max-width: 1240px;
}
.uninstaller-body { grid-template-columns: 180px minmax(0, 1fr); gap: 12px; min-height: 0; padding: 0; }
.facet-panel { position: sticky; top: 96px; height: fit-content; padding: 14px 10px; border: 1px solid var(--border); border-radius: 15px; color: var(--text-soft); background: color-mix(in srgb, var(--surface) 78%, transparent); box-shadow: var(--shadow-soft); }
.facet-section { padding: 0; }
.facet-section + .facet-section { margin-top: 14px; }
.facet-section p { padding: 0 9px; color: var(--text-faint); font-size: 9px; letter-spacing: .08em; }
.facet-item { min-height: 31px; padding: 0 9px; border-radius: 8px; color: var(--text-soft); font-size: 10px; }
.facet-item:hover { background: var(--surface-soft); }
.facet-item.active { color: var(--accent-strong); background: var(--accent-soft); }
.facet-item strong { color: inherit; }
.apps-panel { min-width: 0; padding: 0; }
.apps-head { align-items: end; padding: 24px 26px; border: 1px solid var(--border); border-radius: 18px 18px 0 0; background: var(--surface); }
.apps-head .section-kicker { margin: 0 0 7px; color: var(--accent); font-size: 9px; font-weight: 850; letter-spacing: .09em; text-transform: uppercase; }
.apps-head h1 { max-width: 610px; margin: 0; color: var(--text); font-family: var(--font-ui); font-size: 26px; font-weight: 600; line-height: 1.2; }
.apps-head p:not(.section-kicker) { max-width: 600px; margin: 8px 0 0; color: var(--text-soft); font-size: 10px; line-height: 1.55; }
.apps-head-actions { display: flex; align-items: center; gap: 8px; }
.search-box { display: flex; align-items: center; gap: 7px; width: 238px; height: 34px; padding: 0 10px; border: 1px solid var(--border); border-radius: 10px; color: var(--text-faint); background: var(--surface-soft); }
.search-box input { width: 100%; border: 0; outline: 0; color: var(--text); background: transparent; font-size: 10px; }
.search-box input::placeholder { color: var(--text-faint); }
.select-visible, .list-toolbar button { border-color: var(--border); color: var(--accent); background: var(--surface-soft); }
.select-visible { height: 34px; padding: 0 11px; border: 1px solid var(--border); border-radius: 10px; font-size: 10px; font-weight: 800; }
.notice { margin: 0; border: 1px solid color-mix(in srgb, var(--warning) 23%, transparent); border-top: 0; border-radius: 0; color: var(--text); background: color-mix(in srgb, var(--warning) 8%, var(--surface)); }
.list-toolbar { margin: 0; padding: 11px 14px; border: 1px solid var(--border); border-top: 0; color: var(--text-soft); background: var(--surface-soft); }
.list-toolbar button { color: var(--text-soft); background: transparent; }
.scan-spinner { border-color: color-mix(in srgb, var(--accent) 25%, transparent); border-top-color: var(--accent); background: none; }
.loading-state, .empty-row { border: 1px solid var(--border); border-top: 0; color: var(--text-soft); background: var(--surface); }
.app-tree { max-height: none; overflow: visible; border: 1px solid var(--border); border-top: 0; border-radius: 0 0 18px 18px; background: var(--surface); box-shadow: var(--shadow-soft); }
.app-node { border-bottom-color: var(--border); }
.app-node:last-child { border-bottom: 0; }
.app-node.expanded { background: color-mix(in srgb, var(--accent-soft) 18%, var(--surface)); }
.app-main { grid-template-columns: 25px minmax(0, 1fr) 18px 175px 34px; min-height: 56px; padding: 6px 13px; color: var(--text); }
.expand-hit { gap: 10px; color: var(--text); }
.app-icon-wrap, .app-icon, .app-logo { width: 34px; height: 34px; border-radius: 9px; }
.app-identity { display: block; min-width: 0; }
.expand-hit .app-identity strong { display: block; overflow: hidden; color: var(--text); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.app-identity small { display: block; overflow: hidden; margin-top: 3px; color: var(--text-faint); font-size: 8px; text-overflow: ellipsis; white-space: nowrap; }
.selection-dot { border-color: var(--border-strong); }
.selection-dot.checked { border-color: var(--accent); color: #fff; background: var(--accent); }
.chevron, .row-size { color: var(--text-soft); }
.open-app-button { border-color: var(--border); color: var(--accent); background: var(--surface-soft); }
.open-app-button:hover { border-color: var(--border-strong); color: var(--accent-strong); background: var(--accent-soft); }
.file-tree { margin: 0 12px 12px 50px; overflow: hidden; border: 1px solid var(--border); border-radius: 11px; background: var(--surface-soft); }
.file-group + .file-group { border-top-color: var(--border); }
.group-row, .file-row { padding-right: 11px; }
.group-row { color: var(--text); background: color-mix(in srgb, var(--surface-strong) 58%, transparent); }
.file-row { color: var(--text-soft); }
.file-row span:nth-child(2) { color: var(--text-soft); }
.group-icon, .file-icon { color: var(--accent); background: var(--accent-soft); }
.group-size, .file-row strong { color: var(--text-soft); }
.bottom-bar {
  position: sticky;
  z-index: 15;
  bottom: 12px;
  left: auto;
  display: flex;
  justify-content: space-between;
  width: calc(100% - 192px);
  height: auto;
  min-height: 62px;
  margin: 12px 0 0 auto;
  padding: 10px 12px 10px 16px;
  border: 1px solid var(--border-strong);
  border-radius: 15px;
  color: var(--text);
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  box-shadow: 0 14px 34px rgba(36, 34, 31, .14);
  backdrop-filter: blur(18px);
}
.selection-summary { display: grid; gap: 3px; }
.selection-summary strong { font-size: 11px; }
.selection-summary span { color: var(--text-soft); font-size: 9px; }
.uninstall-orb { display: flex; align-items: center; justify-content: center; gap: 7px; width: auto; min-width: 116px; height: 40px; margin: 0; padding: 0 14px; border: 0; border-radius: 10px; color: #fff; background: var(--accent); box-shadow: none; font-size: 11px; }
.uninstall-orb:hover:not(:disabled) { background: var(--accent-strong); }
.uninstall-orb:disabled { border: 0; color: var(--text-faint); background: var(--surface-strong); box-shadow: none; opacity: .72; }
.bottom-bar.confirming { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 11px; }
.confirm-symbol { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; color: var(--warning); background: color-mix(in srgb, var(--warning) 12%, transparent); font-weight: 900; }
.confirm-copy { min-width: 0; }
.confirm-copy strong { display: block; color: var(--text); font-size: 11px; }
.confirm-copy span { display: block; margin-top: 4px; color: var(--text-soft); font-size: 9px; }
.confirm-actions { display: flex; align-items: center; gap: 7px; }
.confirm-actions button { min-height: 34px; padding: 0 12px; border-radius: 9px; font-size: 10px; font-weight: 800; }
.confirm-cancel { border: 1px solid var(--border); color: var(--text-soft); background: var(--surface-soft); }
.confirm-submit { border: 0; color: #fff; background: var(--danger); }
.report-panel { position: static; width: calc(100% - 192px); margin: 10px 0 0 auto; border-color: color-mix(in srgb, var(--success) 22%, var(--border)); color: var(--text); background: color-mix(in srgb, var(--success) 8%, var(--surface)); }

@media (max-width: 1400px) {
  .apps-head { display: grid; gap: 16px; }
  .apps-head h1 { max-width: none; }
  .apps-head-actions { justify-content: space-between; }
  .search-box { flex: 1; width: auto; }
  .select-visible { white-space: nowrap; }
}

@media (max-width: 1120px) {
  .uninstaller-body { grid-template-columns: 150px minmax(0, 1fr); }
  .apps-head { display: grid; gap: 18px; }
  .apps-head-actions { justify-content: space-between; }
  .search-box { flex: 1; width: auto; }
  .bottom-bar, .report-panel { width: calc(100% - 162px); }
}

.row-size { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.row-size > strong { color: var(--text-soft); font-size: 12px; }
.row-size small { color: var(--text-faint); font-size: 9px; font-weight: 400; white-space: nowrap; }
.app-sort { display: flex; align-items: center; gap: 7px; color: var(--text-soft); font-size: 10px; }
.app-sort select { padding: 5px 7px; border: 1px solid var(--border); border-radius: 7px; color: var(--text); background: var(--surface); font-size: 10px; }
</style>
