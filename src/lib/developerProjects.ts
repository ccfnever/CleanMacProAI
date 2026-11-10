export const MIN_DISPLAY_BYTES = 50 * 1024 * 1024;
export interface PythonEnvironment {
  name: string;
  path: string;
  kind: string;
  bytes: number;
  created_at: number | null;
}
export function largeProjects(projects: DevProject[]): DevProject[] {
  return projects
    .map((p) => ({
      ...p,
      items: p.items.filter((i) => i.bytes > MIN_DISPLAY_BYTES),
    }))
    .filter((p) => p.items.length > 0);
}
export function largeEnvironments(
  environments: PythonEnvironment[],
): PythonEnvironment[] {
  return environments.filter((e) => e.bytes > MIN_DISPLAY_BYTES);
}
export function groupProjects(projects: DevProject[], sort = 'size') {
  const groups = new Map<string, DevProject[]>();
  for (const p of projects) {
    const directory = p.path.slice(0, p.path.lastIndexOf('/')) || '/';
    const group = groups.get(directory) ?? [];
    group.push(p);
    groups.set(directory, group);
  }
  return [...groups]
    .map(([path, projects]) => ({
      path,
      projects,
      bytes: projects.reduce((n, p) => n + projectBytes(p), 0),
      modified_at: projects.reduce<number | null>(
        (latest, p) =>
          p.modified_at === null
            ? latest
            : Math.max(latest ?? 0, p.modified_at),
        null,
      ),
    }))
    .sort((a, b) =>
      sort === 'size' || sort === 'size-asc'
        ? (b.bytes - a.bytes) * (sort === 'size' ? 1 : -1)
        : compareDates(a.modified_at, b.modified_at, sort === 'modified-desc'),
    );
}
export interface DevItem {
  id: string;
  path: string;
  label: string;
  kind: string;
  bytes: number;
  selectable: boolean;
  reason: string | null;
  evidence: string;
}
export interface DevProject {
  id: string;
  name: string;
  path: string;
  ecosystems: string[];
  modified_at: number | null;
  complete: boolean;
  items: DevItem[];
  restore_hint: string;
}
export interface ProjectScan {
  task_id: string;
  status: 'scanning' | 'completed' | 'cancelled';
  current_path: string;
  projects: DevProject[];
  environments: PythonEnvironment[];
  warnings: string[];
  skipped_count: number;
}
export interface ProjectCleanResult {
  id: string;
  status: 'success' | 'skipped' | 'failed';
  message: string;
  processed_bytes: number;
  remaining_bytes?: number | null;
}
export interface ProjectFilter {
  query: string;
  ecosystem: string;
  age: string;
  sort: string;
  ignored: boolean;
}
export function projectBytes(project: DevProject) {
  return project.items
    .filter((i) => i.bytes > MIN_DISPLAY_BYTES)
    .reduce((n, i) => n + i.bytes, 0);
}
export function cleanableBytes(project: DevProject) {
  return project.items
    .filter((i) => i.selectable && i.bytes > MIN_DISPLAY_BYTES)
    .reduce((n, i) => n + i.bytes, 0);
}
export function ageDays(project: DevProject, now = Date.now()) {
  return project.modified_at === null
    ? null
    : Math.max(0, Math.floor((now - project.modified_at * 1000) / 86_400_000));
}
// Unknown dates remain last in both directions.
export function compareDates(
  a: number | null,
  b: number | null,
  newestFirst: boolean,
) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return newestFirst ? b - a : a - b;
}
export function filterProjects(
  projects: DevProject[],
  filter: ProjectFilter,
  ignored: string[],
  now = Date.now(),
) {
  const keyword = filter.query.trim().toLowerCase();
  return largeProjects(projects)
    .filter((p) => {
      const days = ageDays(p, now);
      return (
        ignored.includes(p.path) === filter.ignored &&
        (!keyword || `${p.name} ${p.path}`.toLowerCase().includes(keyword)) &&
        (filter.ecosystem === 'all' ||
          p.ecosystems.includes(filter.ecosystem)) &&
        (filter.age === 'all' ||
          (filter.age === 'unknown'
            ? days === null
            : days !== null && days > Number(filter.age)))
      );
    })
    .sort((a, b) =>
      filter.sort === 'size' || filter.sort === 'size-asc'
        ? (projectBytes(b) - projectBytes(a)) *
          (filter.sort === 'size' ? 1 : -1)
        : compareDates(
            a.modified_at,
            b.modified_at,
            filter.sort === 'modified-desc',
          ),
    );
}
export function selectableIds(projects: DevProject[]) {
  return projects.flatMap((p) =>
    p.complete
      ? p.items
          .filter((i) => i.selectable && i.bytes > MIN_DISPLAY_BYTES)
          .map((i) => i.id)
      : [],
  );
}
export function developerPreview(): ProjectScan {
  const examples = [
    [
      'shop-admin',
      'Node.js',
      186,
      [
        ['node_modules', 2.1, true],
        ['.next/cache', 0.3, true],
      ],
    ],
    ['data-tools', 'Python', 112, [['src/__pycache__', 0.08, true]]],
    ['desktop-app', 'Rust', 3, [['target', 4.1, true]]],
    [
      'billing-service',
      'Java / Kotlin',
      95,
      [
        ['target', 0.72, true],
        ['build', 0.14, false],
      ],
    ],
    [
      'legacy-api',
      '.NET',
      null,
      [
        ['obj', 0.38, true],
        ['bin', 0.6, false],
      ],
    ],
    ['swift-toolkit', 'Swift', 43, [['.build', 0.85, true]]],
    [
      'travel-app',
      'Dart / Flutter',
      204,
      [
        ['.dart_tool', 0.12, true],
        ['build', 1.4, true],
      ],
    ],
  ] as const;
  return {
    environments: [
      {
        name: '.venv',
        path: '~/code/data-tools/.venv',
        kind: 'venv / virtualenv',
        bytes: Math.round(1.8 * 1024 ** 3),
        created_at: Math.floor(Date.now() / 1000) - 220 * 86400,
      },
      {
        name: 'ml-research',
        path: '~/miniconda3/envs/ml-research',
        kind: 'Conda',
        bytes: Math.round(3.6 * 1024 ** 3),
        created_at: null,
      },
    ],
    task_id: 'preview',
    status: 'completed',
    current_path: '',
    warnings: [],
    skipped_count: 0,
    projects: examples.map(([name, ecosystem, days, entries]) => ({
      id: name,
      name,
      path: `~/code/${name}`,
      ecosystems: name === 'desktop-app' ? ['Rust', 'Node.js'] : [ecosystem],
      modified_at:
        days === null ? null : Math.floor(Date.now() / 1000) - days * 86400,
      complete: true,
      restore_hint:
        '根据项目 README 和锁文件重新安装依赖，再使用原来的构建命令。此处不会运行项目脚本。',
      items: entries.map(([label, size, selectable]) => ({
        id: `${name}:${label}`,
        label,
        path: `~/code/${name}/${label}`,
        kind: label === 'node_modules' ? '安装依赖' : '构建缓存',
        bytes: Math.round(size * 1024 ** 3),
        selectable,
        reason: selectable
          ? null
          : '包含 Git 跟踪文件或缺少可靠生成标记，需手动检查',
        evidence: `${ecosystem} 项目清单 + 工具生成结构（演示）`,
      })),
    })),
  };
}
