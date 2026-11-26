<script setup lang="ts">
import ScanAiPanel from '../components/ScanAiPanel.vue';
import AiFileTip from '../components/AiFileTip.vue';
import { analysisItem } from '../lib/analysisQueue';

import { computed, nextTick, ref, watch } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import AppIcon from '../components/AppIcon.vue';
import PythonEnvironments from '../components/PythonEnvironments.vue';
import CleanupProgress from '../components/CleanupProgress.vue';
import { useDeveloperStore } from '../stores/developer';
import { formatBytes } from '../lib/demoData';
import {
  ageDays,
  batchProjects,
  groupProjects,
  cleanableBytes,
  projectBytes,
  filterProjects,
  selectableIds,
  type DevProject,
  type DevItem,
} from '../lib/developerProjects';

const store = useDeveloperStore();
const aiItems = computed(() => [
  ...store.projects.filter(project => project.complete).flatMap(project => [analysisItem(project.path, 0, `${project.name} · ${project.ecosystems.join(" / ")} 项目`, true), ...project.items.map(item => analysisItem(item.path, item.bytes, item.label, true))]),
  ...store.environments.map(env => analysisItem(env.path, env.bytes, `Python环境 ${env.name}`, true)),
]);
const emit = defineEmits<{ scanning: [active: boolean]; configureAi: [] }>();
watch(
  () => store.scanning,
  (active) => emit('scanning', active),
  { immediate: true },
);
const query = ref('');
const sort = ref('size');
const selectionAge = ref(0);
const selectionRanges = [
  { days: 0, label: '全部' },
  { days: 365, label: '1 年以前' },
  { days: 180, label: '半年以前' },
  { days: 90, label: '3 个月以前' },
];
const searchOpen = ref(false);
const searchInput = ref<HTMLInputElement | null>(null);
const searchButton = ref<HTMLButtonElement | null>(null);
async function openSearch() {
  searchOpen.value = true;
  await nextTick();
  searchInput.value?.focus();
}
async function closeSearch() {
  query.value = '';
  searchOpen.value = false;
  await nextTick();
  searchButton.value?.focus();
}
const environmentTab = ref(false);
const collapsedGroups = ref(new Set<string>());
function toggleGroup(path: string) {
  if (collapsedGroups.value.has(path)) collapsedGroups.value.delete(path);
  else collapsedGroups.value.add(path);
}
const expanded = ref(new Set<string>());
const locations = ref<HTMLDialogElement | null>(null);
const confirmation = ref<HTMLDialogElement | null>(null);
const rootDraft = ref('');
const exclusionDraft = ref('');
const pendingItems = ref<DevItem[]>([]);
const pendingProjectCount = ref(0);
const visible = computed(() =>
  filterProjects(store.projects, { query: query.value, sort: sort.value }),
);
const groups = computed(() => groupProjects(visible.value, sort.value));
const activeProjects = computed(() => store.projects);
const total = computed(() =>
  activeProjects.value.reduce((n, p) => n + cleanableBytes(p), 0),
);
const oldCount = computed(
  () => activeProjects.value.filter((p) => (ageDays(p) ?? -1) > 90).length,
);
const selectedBytes = computed(() =>
  store.selectedItems.reduce((n, i) => n + i.bytes, 0),
);
const hiddenCount = computed(
  () =>
    store.selectedProjects.filter(
      (p) => environmentTab.value || !visible.value.some((v) => v.id === p.id),
    ).length,
);
const batchTargets = computed(() =>
  batchProjects(visible.value, selectionAge.value),
);
const visibleIds = computed(() => selectableIds(batchTargets.value));
const eligibleCount = computed(
  () => batchTargets.value.filter((p) => selectableIds([p]).length).length,
);
const allChecked = computed(
  () =>
    visibleIds.value.length > 0 &&
    visibleIds.value.every((id) => store.selected.has(id)),
);
const someChecked = computed(
  () =>
    !allChecked.value && visibleIds.value.some((id) => store.selected.has(id)),
);
const reportCounts = computed(() => ({
  success: store.report.filter((r) => r.status === 'success').length,
  skipped: store.report.filter((r) => r.status === 'skipped').length,
  failed: store.report.filter((r) => r.status === 'failed').length,
}));
function selectedState(p: DevProject) {
  const ids = selectableIds([p]);
  return {
    all: ids.length > 0 && ids.every((id) => store.selected.has(id)),
    some: ids.some((id) => store.selected.has(id)),
    disabled: !ids.length,
  };
}
function selectRange(days: number) {
  if (store.busy) return;
  selectionAge.value = days;
  store.toggle(selectableIds(batchProjects(visible.value, days)), true);
}
function toggleExpanded(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id);
  else expanded.value.add(id);
}
function toggleSort(column: 'size' | 'modified') {
  if (column === 'size')
    sort.value = sort.value === 'size' ? 'size-asc' : 'size';
  else sort.value = sort.value === 'modified' ? 'modified-desc' : 'modified';
}
function shortDate(p: DevProject) {
  return p.modified_at === null
    ? '未获取到修改时间'
    : new Date(p.modified_at * 1000).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
}
function modified(p: DevProject) {
  const days = ageDays(p);
  return days === null ? '时间未知' : days === 0 ? '今天' : `${days} 天前`;
}
function exactTime(p: DevProject) {
  return p.modified_at === null
    ? '无法完整统计源码修改时间'
    : new Date(p.modified_at * 1000).toLocaleString('zh-CN');
}
function openLocations() {
  rootDraft.value = store.roots.join('\n');
  exclusionDraft.value = store.exclusions.join('\n');
  locations.value?.showModal();
}
function lines(value: string) {
  return [
    ...new Set(
      value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}
function saveLocations() {
  store.roots = lines(rootDraft.value);
  if (!store.roots.length) store.roots = ['~'];
  store.exclusions = lines(exclusionDraft.value);
  store.persist();
  locations.value?.close();
}
async function chooseDirectory(exclude: boolean) {
  if (store.preview) {
    store.notice = '浏览器预览可填写示例路径；桌面版支持系统文件夹选择器。';
    return;
  }
  try {
    const path = await invoke<string | null>('choose_space_map_directory');
    if (path) {
      if (exclude)
        exclusionDraft.value = [...lines(exclusionDraft.value), path].join(
          '\n',
        );
      else rootDraft.value = [...lines(rootDraft.value), path].join('\n');
    }
  } catch (e) {
    store.error = String(e);
  }
}
async function reveal(path: string) {
  if (store.preview) {
    store.notice = '演示路径不会在 Finder 中打开。';
    return;
  }
  try {
    await invoke('open_in_finder', { path });
  } catch (e) {
    store.error = String(e);
  }
}
async function copyHint(p: DevProject) {
  try {
    await navigator.clipboard.writeText(p.restore_hint);
    store.notice = '已复制恢复说明。';
  } catch {
    store.error = '复制失败，请手动选择恢复说明。';
  }
}
function requestClean() {
  pendingItems.value = store.selectedItems.map((i) => ({ ...i }));
  pendingProjectCount.value = store.selectedProjects.length;
  confirmation.value?.showModal();
}
async function confirmClean() {
  confirmation.value?.close();
  await store.clean(pendingItems.value.map((i) => i.id));
}
</script>

<template>
  <section class="developer-page" aria-label="开发项目清理">
    <p v-if="store.preview" class="dev-notice">
      当前为交互演示，项目和占用均为示例，不会访问或删除本机文件。
    </p>
    <p v-if="store.error" class="dev-error" role="alert">{{ store.error }}</p>
    <p v-if="store.notice" class="dev-notice" role="status">
      {{ store.notice }}
    </p>
    <div v-if="store.scanning" class="scan-status" role="status">
      <span class="scan-dot" />
      <div>
        <strong
          >正在查找开发项目 · 已发现 {{ store.projects.length }} 个 ·
          已统计可清理占用 {{ formatBytes(total) }}</strong
        ><small>{{ store.scan?.current_path || '正在准备扫描…' }}</small>
      </div>
    </div>
    <p v-else-if="store.scan?.status === 'cancelled'" class="dev-notice">
      扫描已停止，以下是已发现的部分结果。未完成统计的项目不可清理。
    </p>

    <ScanAiPanel scope="开发项目" :items="aiItems" :scanning="store.scanning" :cached="!!store.scan" @configure="emit('configureAi')" />
    <div class="workspace-controls">
      <div
        v-if="store.scan"
        class="dev-tabs"
        role="group"
        aria-label="扫描结果类型"
      >
        <button
          :class="{ active: !environmentTab }"
          :aria-pressed="!environmentTab"
          @click="environmentTab = false"
        >
          项目清理
        </button>
        <button
          :class="{ active: environmentTab }"
          :aria-pressed="environmentTab"
          @click="environmentTab = true"
        >
          Python 虚拟环境 {{ store.environments.length }}
        </button>
      </div>
      <span v-else class="workspace-caption">依赖与构建缓存</span>
      <div class="scan-actions">
        <span class="scope-label"
          >{{
            store.roots.length === 1 && store.roots[0] === '~'
              ? '当前用户目录'
              : `${store.roots.length} 个扫描位置`
          }}<template v-if="store.exclusions.length">
            · 排除 {{ store.exclusions.length }} 项</template
          ></span
        >
        <button
          class="dev-secondary"
          :disabled="store.busy"
          @click="openLocations"
        >
          <AppIcon name="folder" :size="15" />扫描位置
        </button>
        <button
          v-if="!store.scanning"
          class="dev-primary"
          :disabled="store.busy"
          @click="store.start"
        >
          <AppIcon name="scan" :size="16" />{{
            store.scan ? '重新扫描' : '扫描开发项目'
          }}
        </button>
        <button v-else class="dev-secondary" @click="store.stop">
          停止扫描
        </button>
      </div>
    </div>
    <template v-if="store.scan">
      <PythonEnvironments
        v-if="environmentTab"
        :environments="store.environments"
        :scanning="store.scanning"
        @reveal="reveal"
      />
      <template v-else>
        <div class="results-heading">
          <div>
            <h4>
              发现 {{ activeProjects.length }} 个项目
              <span>· 可清理内容约 {{ formatBytes(total) }}</span>
            </h4>
            <p>
              按父目录分组，仅显示大于 50 MB 的目录项。其中
              {{ oldCount }} 个项目超过 90 天未修改。
            </p>
          </div>
          <span class="estimate-tag">占用估算</span>
        </div>
        <div class="selection-tools">
          <div class="batch-controls">
            <label
              ><input
                type="checkbox"
                aria-label="选择当前范围"
                :checked="allChecked"
                :indeterminate="someChecked"
                :disabled="store.busy || !visibleIds.length"
                @change="store.toggle(visibleIds)"
              />全选</label
            >
            <div
              class="selection-ranges"
              role="group"
              aria-label="批量选择时间范围"
            >
              <button
                v-for="range in selectionRanges"
                :key="range.days"
                :aria-pressed="selectionAge === range.days"
                :class="{ active: selectionAge === range.days }"
                :title="
                  range.days
                    ? `最近源码修改超过 ${range.days} 天`
                    : '当前搜索结果中的全部可清理项目'
                "
                :disabled="store.busy"
                @click="selectRange(range.days)"
              >
                {{ range.label }}
              </button>
            </div>
          </div>
          <span role="status"
            >{{
              selectionAge ? `源码超过 ${selectionAge} 天未修改 · ` : ''
            }}可选 {{ eligibleCount }} 个项目</span
          >
        </div>
        <div class="project-list">
          <div class="project-columns">
            <div class="project-search-heading">
              <template v-if="!searchOpen"
                ><span>项目 / 路径</span
                ><button
                  ref="searchButton"
                  class="search-toggle"
                  aria-label="展开项目搜索"
                  :aria-expanded="false"
                  @click="openSearch"
                >
                  <AppIcon name="search" :size="15" /></button
              ></template>
              <div v-else class="column-search">
                <AppIcon name="search" :size="14" /><input
                  ref="searchInput"
                  v-model="query"
                  aria-label="搜索项目名称或路径"
                  placeholder="搜索名称或路径"
                  @keydown.esc.stop="closeSearch"
                /><button
                  class="search-toggle"
                  aria-label="关闭并清空项目搜索"
                  @click="closeSearch"
                >
                  ×
                </button>
              </div>
            </div>
            <span class="ecosystem-heading">技术类型</span>
            <button
              class="sort-heading"
              :class="{ active: sort.startsWith('modified') }"
              :aria-label="`按最近源码修改排序，${sort === 'modified' ? '当前从旧到新' : sort === 'modified-desc' ? '当前从新到旧' : '点击从旧到新'}`"
              @click="toggleSort('modified')"
            >
              最近源码修改
              <span aria-hidden="true">{{
                sort === 'modified' ? '↑' : sort === 'modified-desc' ? '↓' : '↕'
              }}</span>
            </button>
            <button
              class="sort-heading"
              :class="{ active: sort.startsWith('size') }"
              :aria-label="`按占用大小排序，${sort === 'size' ? '当前从大到小' : sort === 'size-asc' ? '当前从小到大' : '点击从大到小'}`"
              @click="toggleSort('size')"
            >
              依赖 / 缓存占用
              <span aria-hidden="true">{{
                sort === 'size' ? '↓' : sort === 'size-asc' ? '↑' : '↕'
              }}</span></button
            ><span />
          </div>
          <section
            v-for="group in groups"
            :key="group.path"
            class="workspace-group"
          >
            <button
              class="workspace-heading"
              :aria-expanded="!collapsedGroups.has(group.path)"
              @click="toggleGroup(group.path)"
            >
              <AppIcon name="folder" :size="16" /><strong>{{
                group.path
              }}</strong
              ><span
                >{{ group.projects.length }} 个项目 · 占用
                {{ formatBytes(group.bytes) }}</span
              ><span>{{
                collapsedGroups.has(group.path) ? '展开' : '收起'
              }}</span>
            </button>
            <template v-if="!collapsedGroups.has(group.path)">
              <article
                v-for="project in group.projects"
                :key="project.id"
                class="project-row"
                :class="{ 'is-expanded': expanded.has(project.id) }"
              >
                <div class="project-summary">
                  <div class="project-name">
                    <input
                      type="checkbox"
                      :aria-label="`选择项目 ${project.name}`"
                      :checked="selectedState(project).all"
                      :indeterminate="
                        selectedState(project).some &&
                        !selectedState(project).all
                      "
                      :disabled="store.busy || selectedState(project).disabled"
                      @change="store.toggle(selectableIds([project]))"
                    /><span class="project-folder"
                      ><AppIcon name="folder" :size="20"
                    /></span>
                    <div>
                      <button
                        class="name-button"
                        :aria-expanded="expanded.has(project.id)"
                        @click="toggleExpanded(project.id)"
                      >
                        {{ project.name }}</button
                      ><AiFileTip :item="analysisItem(project.path, 0, `${project.name} · ${project.ecosystems.join(' / ')} 项目`, true)" /><small :title="project.path">{{ project.path }}</small>
                    </div>
                  </div>
                  <div class="project-ecosystems">
                    <span v-for="e in project.ecosystems" :key="e">{{
                      e
                    }}</span>
                  </div>
                  <div
                    class="modified-cell"
                    :class="{
                      'old-project': (ageDays(project) ?? 0) > 90,
                      'unknown-time': project.modified_at === null,
                    }"
                  >
                    <time
                      :datetime="
                        project.modified_at === null
                          ? undefined
                          : new Date(project.modified_at * 1000).toISOString()
                      "
                      :title="exactTime(project)"
                      >{{ modified(project) }}</time
                    >
                    <small>{{ shortDate(project) }}</small>
                  </div>
                  <strong class="project-size"
                    >{{ formatBytes(projectBytes(project))
                    }}<small v-if="!project.complete">统计未完成</small
                    ><small v-else-if="project.items.some((i) => !i.selectable)"
                      >含已保护内容</small
                    ></strong
                  >
                  <button
                    class="dev-text"
                    :aria-expanded="expanded.has(project.id)"
                    @click="toggleExpanded(project.id)"
                  >
                    {{ expanded.has(project.id) ? '收起' : '查看详情' }}
                  </button>
                </div>
                <div v-if="expanded.has(project.id)" class="project-details">
                  <div class="detail-heading">
                    <span>{{ exactTime(project) }}</span>
                    <div>
                      <button class="dev-text" @click="reveal(project.path)">
                        在 Finder 中查看
                      </button>
                    </div>
                  </div>
                  <div
                    v-for="item in project.items"
                    :key="item.id"
                    class="dependency-row"
                  >
                    <label
                      ><input
                        type="checkbox"
                        :aria-label="`选择 ${project.name} 的 ${item.label}`"
                        :checked="store.selected.has(item.id)"
                        :disabled="
                          store.busy || !item.selectable || !project.complete
                        "
                        @change="store.toggle([item.id])"
                      /><code>{{ item.label }}</code><AiFileTip :item="analysisItem(item.path, item.bytes, item.label, true)" /></label
                    ><span>{{ item.kind }}</span
                    ><strong>{{
                      item.bytes
                        ? formatBytes(item.bytes)
                        : item.selectable
                          ? '0 B'
                          : '未完整统计'
                    }}</strong
                    ><small
                      >{{ item.evidence
                      }}<em v-if="item.reason">{{ item.reason }}</em></small
                    >
                  </div>
                  <p v-if="!project.items.length" class="detail-note">
                    未发现可处理的依赖或构建缓存。
                  </p>
                  <div class="restore-note">
                    <AppIcon name="shield" :size="17" />
                    <div>
                      <strong>保留源码、项目配置、锁文件和 Git 记录</strong>
                      <p>
                        {{ project.restore_hint }}
                        <button class="dev-text" @click="copyHint(project)">
                          复制说明
                        </button>
                      </p>
                    </div>
                  </div>
                </div>
              </article>
            </template>
          </section>
          <div v-if="!visible.length" class="dev-empty">
            <AppIcon name="folder" :size="32" />
            <h4>没有匹配的大于 50 MB 的项目</h4>
            <p>
              {{
                store.scanning
                  ? '扫描仍在继续，发现项目后会显示在这里。'
                  : '可调整搜索或扫描位置后重试。'
              }}
            </p>
          </div>
        </div>
      </template>
      <p v-if="!environmentTab" class="estimate-note">
        占用按本地文件估算。pnpm
        硬链接、共享文件及文件系统快照可能使实际释放空间更小。
      </p>
      <details v-if="store.scan.skipped_count" class="scan-warnings">
        <summary>
          已跳过 {{ store.scan.skipped_count }} 处无法读取或云端占位内容
        </summary>
        <p v-for="(warning, index) in store.scan.warnings" :key="index">
          {{ warning }}
        </p>
        <small v-if="store.scan.skipped_count > store.scan.warnings.length"
          >仅展示前
          {{ store.scan.warnings.length }} 条，扫描结果不代表全部目录。</small
        >
      </details>
    </template>
    <div v-else class="first-scan">
      <AppIcon name="shield" :size="24" />
      <div>
        <h4>按项目整理，不删除项目本身</h4>
        <p>
          支持 Node.js、Python、Rust、Java / Kotlin、.NET、Swift、Dart /
          Flutter。<br />自动跳过共享依赖仓库与系统数据；不能可靠识别的内容会锁定。
        </p>
      </div>
    </div>
    <details v-if="store.report.length" open class="cleanup-report">
      <summary>
        处理结果：成功 {{ reportCounts.success }} 项 · 跳过
        {{ reportCounts.skipped }} 项 · 失败 {{ reportCounts.failed }} 项
      </summary>
      <p v-for="result in store.report" :key="result.id">
        <strong>{{
          result.status === 'success'
            ? '已删除'
            : result.status === 'skipped'
              ? '已跳过'
              : '失败'
        }}</strong>
        {{ result.message }}<small>{{ result.id }}</small>
      </p>
    </details>
    <div
      v-if="store.scan && (!environmentTab || store.selectedItems.length)"
      class="dev-actionbar"
    >
      <div>
        <strong
          >已选 {{ store.selectedProjects.length }} 个项目
          <span
            >· {{ store.selectedItems.length }} 项 · 约
            {{ formatBytes(selectedBytes) }}</span
          ></strong
        ><small v-if="hiddenCount"
          >其中 {{ hiddenCount }} 个已选项目被当前筛选隐藏</small
        ><small v-else>仅清理选中的依赖和缓存，永久删除前还会再次确认</small>
      </div>
      <button
        class="dev-primary"
        :disabled="store.busy || !store.selectedItems.length"
        @click="requestClean"
      >
        {{ store.cleaning ? '正在清理…' : '清理所选内容' }}
      </button>
    </div>

    <CleanupProgress
      :active="store.cleaning"
      :phase="store.cleanPhase"
      :preview="store.preview"
      :count="pendingItems.length"
      :bytes="pendingItems.reduce((n, i) => n + i.bytes, 0)"
    />
    <dialog
      ref="locations"
      class="dev-dialog"
      aria-labelledby="locations-title"
    >
      <form @submit.prevent="saveLocations">
        <h3 id="locations-title">扫描位置</h3>
        <p>自动递归查找项目。每行一个绝对路径，也支持 ~。</p>
        <label
          >扫描目录<textarea
            v-model="rootDraft"
            rows="4"
            placeholder="~"
          /></label
        ><button type="button" class="dev-text" @click="chooseDirectory(false)">
          ＋ 选择文件夹</button
        ><label
          >排除目录<textarea
            v-model="exclusionDraft"
            rows="3"
            placeholder="例如 ~/code/important-project"
          /></label
        ><button type="button" class="dev-text" @click="chooseDirectory(true)">
          ＋ 选择排除位置
        </button>
        <p class="detail-note">
          系统数据、共享依赖仓库、符号链接和云端占位内容始终跳过。设置将在下次扫描生效。
        </p>
        <div class="dialog-actions">
          <button
            type="button"
            class="dev-secondary"
            @click="locations?.close()"
          >
            取消</button
          ><button class="dev-primary" type="submit">保存位置</button>
        </div>
      </form>
    </dialog>
    <dialog
      ref="confirmation"
      class="dev-dialog"
      aria-labelledby="confirm-title"
    >
      <h3 id="confirm-title">
        永久删除这 {{ pendingProjectCount }} 个项目中的依赖和缓存？
      </h3>
      <p>
        将处理 {{ pendingItems.length }} 个目录，合计约
        {{ formatBytes(pendingItems.reduce((n, i) => n + i.bytes, 0)) }}。
      </p>
      <div class="confirm-warning">
        项目源码和配置将保留。再次开发需要重新下载依赖或构建；所选依赖和构建目录中的手工修改会丢失，无法从废纸篓恢复。
      </div>
      <details>
        <summary>查看全部目标路径（{{ pendingItems.length }}）</summary>
        <ul>
          <li v-for="item in pendingItems" :key="item.id">
            <code>{{ item.path }}</code>
          </li>
        </ul>
      </details>
      <div class="dialog-actions">
        <button class="dev-secondary" autofocus @click="confirmation?.close()">
          取消</button
        ><button class="dev-danger" @click="confirmClean">永久删除</button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
*:has(> .file-ai-tip:hover), *:has(> .file-ai-tip:focus), .directory-table:has(.file-ai-tip:hover), .directory-table:has(.file-ai-tip:focus), .table-shell:has(.file-ai-tip:hover), .table-shell:has(.file-ai-tip:focus), .inline-detail:has(.file-ai-tip:hover), .inline-detail:has(.file-ai-tip:focus), .project-list:has(.file-ai-tip:hover), .project-list:has(.file-ai-tip:focus), .startup-list:has(.file-ai-tip:hover), .startup-list:has(.file-ai-tip:focus), .file-tree:has(.file-ai-tip:hover), .file-tree:has(.file-ai-tip:focus) { overflow:visible; }

.workspace-heading {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  border-block: 1px solid var(--border);
  padding: 14px 18px;
  background: var(--surface-soft);
  color: var(--text);
  text-align: left;
  font-size: 12px;
  flex-wrap: wrap;
}
.workspace-heading strong {
  overflow-wrap: anywhere;
  flex: 1;
}
.workspace-heading span {
  font-size: 11px;
  color: var(--text-soft);
}
.workspace-group .project-summary {
  padding-left: 28px;
}

.developer-page {
  max-width: 1240px;
  margin: 24px auto 0;
  min-width: 0;
  display: grid;
  gap: 16px;
  padding-bottom: 10px;
}
button,
input,
select,
textarea {
  font: inherit;
}
button {
  cursor: pointer;
}
button:disabled {
  cursor: default;
  opacity: 0.45;
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.dev-primary,
.dev-secondary,
.dev-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border-radius: 9px;
  padding: 11px 16px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--border);
  white-space: nowrap;
}
.dev-primary {
  background: var(--accent-strong);
  color: #fff;
}
.dev-secondary {
  background: var(--surface);
  color: var(--text);
}
.dev-danger {
  background: var(--danger);
  color: #fff;
}
.dev-notice,
.dev-error {
  margin: 0;
  padding: 12px 15px;
  border-radius: 9px;
  background: var(--surface-soft);
  font-size: 12px;
  line-height: 1.6;
}
.dev-error {
  color: var(--danger);
  border: 1px solid var(--danger);
}
.scan-status {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px;
  background: var(--accent-soft);
  border-radius: 10px;
  font-size: 12px;
  min-width: 0;
}
.scan-status div {
  min-width: 0;
}
.scan-status small {
  display: block;
  margin-top: 5px;
  overflow-wrap: anywhere;
}
.scan-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--accent);
  animation: breathe 1.3s infinite alternate;
}
@keyframes breathe {
  to {
    opacity: 0.3;
  }
}
.results-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
}
.results-heading h4 {
  margin: 0 0 7px;
  font-size: 16px;
}
.results-heading h4 span {
  font-weight: 500;
  color: var(--text-soft);
}
.results-heading p {
  margin: 0;
  font-size: 11px;
  color: var(--text-soft);
}
.estimate-tag {
  flex-shrink: 0;
  padding: 5px 9px;
  background: var(--surface-soft);
  border-radius: 5px;
  font-size: 10px;
  color: var(--text-soft);
}
.dev-tabs {
  display: flex;
  background: var(--surface-soft);
  padding: 3px;
  border-radius: 8px;
}
.dev-tabs button {
  border: 0;
  background: transparent;
  color: var(--text-soft);
  border-radius: 6px;
  padding: 8px 11px;
  font-size: 11px;
}
.dev-tabs button.active {
  background: var(--surface);
  color: var(--accent-strong);
  box-shadow: var(--shadow-soft);
}
.workspace-controls,
.scan-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.workspace-controls {
  justify-content: space-between;
}
.workspace-caption {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-soft);
}
.scope-label {
  color: var(--text-soft);
  font-size: 11px;
  margin-right: 5px;
}
.scan-actions .dev-primary,
.scan-actions .dev-secondary {
  padding: 9px 12px;
}
.selection-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  color: var(--text-soft);
  font-size: 11px;
}
.batch-controls {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.batch-controls label {
  display: flex;
  gap: 8px;
  align-items: center;
  color: var(--text);
  font-weight: 600;
}
.selection-ranges {
  display: flex;
  gap: 3px;
  border: 1px solid var(--border);
  background: var(--surface-soft);
  padding: 3px;
  border-radius: 9px;
}
.selection-ranges button {
  border: 0;
  padding: 6px 10px;
  border-radius: 6px;
  color: var(--text-soft);
  background: transparent;
  font-size: 11px;
  transition:
    background 0.15s,
    color 0.15s;
}
.selection-ranges button.active {
  background: var(--accent-strong);
  color: white;
}
.selection-ranges button:hover:not(.active) {
  background: var(--surface);
  color: var(--text);
}
.project-search-heading,
.column-search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.project-search-heading {
  padding-left: 10px;
}
.search-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--accent-strong);
  font-size: 18px;
}
.search-toggle:hover {
  background: var(--accent-soft);
}
.column-search {
  width: 100%;
  padding-left: 8px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 7px;
}
.column-search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.column-search input:focus,
.column-search input:focus-visible {
  outline: none;
}
.column-search input {
  min-width: 0;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text);
  padding: 5px 0;
  font-size: 11px;
}
input[type='checkbox'] {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  flex-shrink: 0;
  cursor: pointer;
}
input:disabled {
  cursor: default;
}
.project-list {
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  background: var(--surface);
}
.project-columns,
.project-summary {
  display: grid;
  grid-template-columns:
    minmax(180px, 2.4fr) minmax(90px, 1fr)
    125px 115px 65px;
  gap: 12px;
  align-items: center;
  padding: 18px;
}
.project-columns {
  background: var(--surface-soft);
  padding-block: 12px;
  color: var(--text-soft);
  font-size: 10px;
}
.project-columns > span:first-child {
  padding-left: 27px;
}
.project-row + .project-row {
  border-top: 1px solid var(--border);
}
.project-name {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.project-name > div {
  min-width: 0;
}
.project-folder {
  display: grid;
  place-items: center;
  width: 32px;
  height: 34px;
  background: var(--accent-soft);
  color: var(--accent);
  border-radius: 8px;
  flex-shrink: 0;
}
.name-button {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text);
  font-size: 13px;
  font-weight: 650;
  text-align: left;
  overflow-wrap: anywhere;
}
.project-name small {
  display: block;
  margin-top: 5px;
  font:
    10px ui-monospace,
    monospace;
  color: var(--text-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.project-ecosystems {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.project-ecosystems span {
  font-size: 10px;
  color: var(--text-soft);
  background: var(--surface-soft);
  padding: 4px 6px;
  border-radius: 4px;
}
.modified-cell {
  display: grid;
  justify-items: start;
  gap: 6px;
}
.modified-cell time {
  font-size: 13px;
  font-weight: 650;
  color: var(--text);
  background: var(--surface-soft);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 5px 8px;
  white-space: nowrap;
}
.modified-cell.old-project time {
  background: var(--accent-soft);
  color: var(--accent-strong);
  border-color: transparent;
}
.modified-cell small {
  font-size: 10px;
  color: var(--text-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.modified-cell.unknown-time time {
  font-weight: 500;
  color: var(--text-soft);
}
.sort-heading {
  border: 0;
  background: none;
  color: var(--text-soft);
  padding: 0;
  text-align: left;
  font: inherit;
  line-height: 1.5;
}
.sort-heading.active {
  color: var(--accent-strong);
  font-weight: 700;
}
.sort-heading span {
  margin-left: 4px;
}
.project-size {
  font:
    600 13px ui-monospace,
    monospace;
}
.project-size small {
  display: block;
  font: 10px sans-serif;
  color: var(--text-soft);
  margin-top: 5px;
}
.dev-text {
  border: 0;
  background: none;
  color: var(--accent-strong);
  padding: 4px;
  font-size: 11px;
}
.dev-text:hover {
  text-decoration: underline;
}
.project-details {
  padding: 0 22px 20px 58px;
  background: var(--surface);
}
.detail-heading {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 10px;
  color: var(--text-soft);
  align-items: center;
  padding-bottom: 12px;
}
.dependency-row {
  display: grid;
  grid-template-columns: minmax(130px, 1fr) 80px 100px;
  gap: 8px 12px;
  padding: 12px;
  border-top: 1px solid var(--border);
  font-size: 11px;
  background: var(--surface-soft);
}
.dependency-row label {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.dependency-row code {
  overflow-wrap: anywhere;
}
.dependency-row > strong {
  text-align: right;
}
.dependency-row > small {
  grid-column: 1/-1;
  padding-left: 27px;
  color: var(--text-soft);
  overflow-wrap: anywhere;
}
.dependency-row em {
  display: block;
  color: var(--warning);
  font-style: normal;
  margin-top: 5px;
}
.restore-note {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  color: var(--success);
  font-size: 11px;
}
.restore-note svg {
  flex-shrink: 0;
}
.restore-note p {
  color: var(--text-soft);
  font-weight: 400;
  margin: 5px 0 0;
  line-height: 1.7;
}
.detail-note,
.estimate-note {
  font-size: 11px;
  color: var(--text-soft);
  line-height: 1.8;
  margin: 0;
}
.dev-empty {
  padding: 44px 24px;
  text-align: center;
  color: var(--text-soft);
}
.dev-empty h4 {
  font-size: 14px;
  margin: 10px 0;
}
.dev-empty p {
  font-size: 12px;
}
.first-scan {
  display: flex;
  gap: 14px;
  padding: 24px;
  border: 1px dashed var(--border-strong);
  border-radius: 12px;
  color: var(--text-soft);
}
.first-scan h4 {
  margin: 0 0 9px;
  font-size: 13px;
  color: var(--text);
}
.first-scan p {
  margin: 0;
  font-size: 12px;
  line-height: 1.9;
}
.scan-warnings,
.cleanup-report {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  font-size: 11px;
  background: var(--surface);
}
.scan-warnings p,
.cleanup-report p {
  overflow-wrap: anywhere;
  line-height: 1.7;
}
.cleanup-report small {
  display: block;
  color: var(--text-soft);
}
summary {
  cursor: pointer;
}
.dev-actionbar {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-soft);
  border-radius: 12px;
  padding: 15px 20px;
}
.dev-actionbar strong {
  font-size: 13px;
}
.dev-actionbar strong span {
  font-weight: 500;
}
.dev-actionbar small {
  display: block;
  color: var(--text-soft);
  font-size: 10px;
  margin-top: 6px;
}
.dev-dialog {
  width: min(540px, calc(100vw - 48px));
  box-sizing: border-box;
  max-height: 85vh;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 28px;
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow);
}
.dev-dialog::backdrop {
  background: rgba(30, 26, 22, 0.38);
  backdrop-filter: blur(3px);
}
.dev-dialog h3 {
  font-size: 19px;
  margin: 0 0 16px;
  line-height: 1.5;
}
.dev-dialog p {
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-soft);
}
.dev-dialog label {
  display: block;
  font-size: 12px;
  margin-top: 16px;
}
.dev-dialog textarea {
  display: block;
  width: 100%;
  box-sizing: border-box;
  margin-top: 7px;
  padding: 10px;
  resize: vertical;
  background: var(--surface-soft);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 12px;
}
.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 9px;
  margin-top: 24px;
}
.confirm-warning {
  background: var(--surface-soft);
  color: var(--text);
  font-size: 12px;
  line-height: 1.9;
  padding: 15px;
  border-radius: 9px;
  margin: 16px 0;
}
.dev-dialog details {
  font-size: 12px;
}
.dev-dialog li {
  overflow-wrap: anywhere;
  margin-block: 8px;
}
@media (max-width: 1100px) {
  .project-columns,
  .project-summary {
    grid-template-columns: minmax(150px, 2fr) minmax(70px, 1fr) 110px 95px 58px;
    gap: 8px;
    padding-inline: 12px;
  }
  .project-folder {
    display: none;
  }
  .project-details {
    padding-left: 18px;
  }
}
@media (max-width: 900px) {
  .project-columns {
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 12px;
  }
  .project-columns > .ecosystem-heading,
  .project-columns > span:last-child {
    display: none;
  }
  .project-search-heading {
    padding-left: 0;
  }
  .workspace-controls {
    gap: 12px;
  }
  .scope-label {
    display: none;
  }
  .project-summary {
    grid-template-columns: 1fr auto;
    gap: 12px;
  }
  .project-name {
    grid-column: 1/-1;
  }
  .project-ecosystems {
    grid-column: 1;
  }
  .project-size {
    grid-column: 1;
  }
  .project-summary .dev-text {
    grid-column: 2;
  }
  .results-heading h4 span {
    display: block;
    margin-top: 6px;
  }
  .dev-actionbar {
    padding: 12px;
    flex-wrap: wrap;
  }
  .dev-actionbar > button {
    width: 100%;
  }
  .detail-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .dependency-row {
    grid-template-columns: 1fr auto;
  }
  .dependency-row > span {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .scan-dot {
    animation: none;
  }
}
</style>
