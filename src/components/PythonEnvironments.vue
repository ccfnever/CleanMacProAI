<script setup lang="ts">
import AiFileTip from './AiFileTip.vue';
import { analysisItem } from '../lib/analysisQueue';
import { computed, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { formatBytes } from '../lib/demoData';
import {
  largeEnvironments,
  compareDates,
  type PythonEnvironment,
} from '../lib/developerProjects';
const props = defineProps<{
  environments: PythonEnvironment[];
  scanning: boolean;
}>();
const emit = defineEmits<{ reveal: [path: string] }>();
const query = ref('');
const sort = ref('size');
const visible = computed(() =>
  largeEnvironments(props.environments)
    .filter((e) =>
      `${e.name} ${e.path}`
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort.value === 'size' || sort.value === 'size-asc'
        ? (b.bytes - a.bytes) * (sort.value === 'size' ? 1 : -1)
        : compareDates(a.created_at, b.created_at, sort.value === 'created'),
    ),
);
const total = computed(() => visible.value.reduce((n, e) => n + e.bytes, 0));
function created(env: PythonEnvironment) {
  return env.created_at === null
    ? '无法获取'
    : new Date(env.created_at * 1000).toLocaleString('zh-CN');
}
</script>
<template>
  <section class="environment-panel" aria-label="Python 虚拟环境列表">
    <header>
      <div>
        <h4>
          {{ visible.length }} 个虚拟环境
          <span>· 占用约 {{ formatBytes(total) }}</span>
        </h4>
        <p>
          仅显示大于 50 MB
          的完整环境，不展开内部安装包。创建时间来自文件系统，无法获取时不作推测。
        </p>
      </div>
    </header>
    <div class="environment-tools">
      <label
        ><AppIcon name="search" :size="16" /><input
          v-model="query"
          aria-label="搜索虚拟环境名称或路径"
          placeholder="搜索环境名称或路径" /></label
      ><select v-model="sort" aria-label="虚拟环境排序">
        <option value="size">占用从大到小</option>
        <option value="size-asc">占用从小到大</option>
        <option value="created">创建时间从新到旧</option>
        <option value="created-asc">创建时间从旧到新</option>
      </select>
    </div>
    <div class="environment-table">
      <table v-if="visible.length">
        <thead>
          <tr>
            <th scope="col">环境 / 位置</th>
            <th scope="col">类型</th>
            <th scope="col">磁盘占用</th>
            <th scope="col">创建时间</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="env in visible" :key="env.path">
            <td>
              <AiFileTip :item="analysisItem(env.path, env.bytes, `Python环境 ${env.name}`, true)" /><strong>{{ env.name }}</strong
              ><small>{{ env.path }}</small>
            </td>
            <td>{{ env.kind }}</td>
            <td class="env-size">{{ formatBytes(env.bytes) }}</td>
            <td>{{ created(env) }}</td>
            <td>
              <button
                :aria-label="`在 Finder 中查看 ${env.name}`"
                @click="emit('reveal', env.path)"
              >
                在 Finder 中查看
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="environment-empty">
        <AppIcon name="folder" :size="30" />
        <h4>没有匹配的大于 50 MB 的虚拟环境</h4>
        <p>
          {{
            scanning
              ? '扫描仍在继续，发现完整环境后会显示在这里。'
              : '可调整搜索或扫描位置。较小环境不在列表中显示。'
          }}
        </p>
      </div>
    </div>
    <p class="environment-note">
      按整个环境统计，不展开安装包；Conda
      子环境单独显示，占用不重复计入。共享文件可能使实际释放空间低于占用估算。
    </p>
  </section>
</template>
<style scoped>
*:has(> .file-ai-tip:hover), *:has(> .file-ai-tip:focus), .directory-table:has(.file-ai-tip:hover), .directory-table:has(.file-ai-tip:focus), .table-shell:has(.file-ai-tip:hover), .table-shell:has(.file-ai-tip:focus), .inline-detail:has(.file-ai-tip:hover), .inline-detail:has(.file-ai-tip:focus), .project-list:has(.file-ai-tip:hover), .project-list:has(.file-ai-tip:focus), .startup-list:has(.file-ai-tip:hover), .startup-list:has(.file-ai-tip:focus), .file-tree:has(.file-ai-tip:hover), .file-tree:has(.file-ai-tip:focus) { overflow:visible; }

.environment-panel {
  display: grid;
  gap: 16px;
  min-width: 0;
}
h4 {
  margin: 0 0 8px;
  font-size: 16px;
}
h4 span {
  color: var(--text-soft);
  font-weight: 500;
}
p {
  margin: 0;
  color: var(--text-soft);
  font-size: 12px;
  line-height: 1.8;
}
.environment-tools {
  display: flex;
  gap: 12px;
}
.environment-tools label {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  padding: 10px;
  border-radius: 8px;
}
.environment-tools input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 12px;
}
select {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  padding: 8px;
  font-size: 12px;
}
.environment-table {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: 12px;
}
th {
  background: var(--surface-soft);
  padding: 13px 16px;
  color: var(--text-soft);
  font-weight: 500;
  white-space: nowrap;
}
td {
  padding: 18px 16px;
  border-top: 1px solid var(--border);
}
td:first-child {
  min-width: 140px;
  max-width: 320px;
}
td small {
  display: block;
  margin-top: 7px;
  color: var(--text-soft);
  font:
    11px/1.6 ui-monospace,
    monospace;
  overflow-wrap: anywhere;
}
.env-size {
  font-family: ui-monospace, monospace;
  font-weight: 600;
  white-space: nowrap;
}
button {
  border: 0;
  color: var(--accent-strong);
  background: none;
  cursor: pointer;
  font: inherit;
}
button:hover {
  text-decoration: underline;
}
input:focus-visible,
button:focus-visible,
select:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.environment-empty {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-soft);
}
.environment-empty h4 {
  margin-top: 12px;
  font-size: 14px;
}
.environment-note {
  font-size: 11px;
}
</style>
