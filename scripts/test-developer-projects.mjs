import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import ts from 'typescript';

const temp = await mkdtemp(
  fileURLToPath(new URL('.developer-test-', import.meta.url)),
);
const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, value),
  removeItem: (key) => memory.delete(key),
};
try {
  for (const [source, name] of [
    ['src/lib/developerProjects.ts', 'models'],
    ['src/stores/developer.ts', 'store'],
  ]) {
    const input = await readFile(
      new URL(`../${source}`, import.meta.url),
      'utf8',
    );
    const { outputText } = ts.transpileModule(input, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ES2022,
      },
    });
    await writeFile(
      join(temp, `${name}.mjs`),
      outputText
        .replaceAll("'@tauri-apps/api/core'", "'./boundary.mjs'")
        .replaceAll("'../lib/developerProjects'", "'./models.mjs'")
        .replaceAll("'./disk'", "'./boundary.mjs'"),
    );
  }
  await writeFile(
    join(temp, 'boundary.mjs'),
    `
    export function isTauri() { return globalThis.nativeDev; }
    export async function invoke(command, args) { globalThis.devCalls.push({ command, args }); return globalThis.devResponder(command, args); }
    export function useDiskStore() { return { async refreshDiskInfo() { globalThis.diskRefreshes++; } }; }
  `,
  );
  const {
    filterProjects,
    batchProjects,
    selectableIds,
    developerPreview,
    cleanableBytes,
    ageDays,
    MIN_DISPLAY_BYTES,
    largeProjects,
    largeEnvironments,
    groupProjects,
    projectBytes,
    compareDates,
  } = await import(pathToFileURL(join(temp, 'models.mjs')));
  const { useDeveloperStore } = await import(
    pathToFileURL(join(temp, 'store.mjs'))
  );
  const demo = developerPreview();
  const base = {
    query: '',
    sort: 'size',
  };
  assert.equal(filterProjects(demo.projects, base).length, 7);
  assert.equal(
    filterProjects(demo.projects, { ...base, query: 'SHOP' })[0].name,
    'shop-admin',
  );
  assert.equal(batchProjects(demo.projects, 90).length, 4);
  assert.equal(batchProjects(demo.projects, 180).length, 2);
  assert.equal(batchProjects(demo.projects, 365).length, 0);
  assert.equal(batchProjects(demo.projects, 0).length, 7);
  const now = Date.now();
  const dated = [null, 90, 91, 180, 181, 365, 366].map((days, index) => ({
    ...demo.projects[0],
    id: String(index),
    modified_at: days === null ? null : (now - days * 86400000) / 1000,
  }));
  assert.deepEqual(
    batchProjects(dated, 365, now).map((p) => p.id),
    ['6'],
  );
  assert.deepEqual(
    batchProjects(dated, 180, now).map((p) => p.id),
    ['4', '5', '6'],
  );
  assert.deepEqual(
    batchProjects(dated, 90, now).map((p) => p.id),
    ['2', '3', '4', '5', '6'],
  );
  assert.equal(
    batchProjects([{ ...dated[6], complete: false }], 90, now).length,
    0,
  );
  assert.equal(
    filterProjects(demo.projects, { ...base, sort: 'modified' }).at(-1)
      .modified_at,
    null,
  );
  for (const [sort, first] of [
    ['size', 'desktop-app'],
    ['size-asc', 'data-tools'],
    ['modified', 'travel-app'],
    ['modified-desc', 'desktop-app'],
  ]) {
    const sorted = filterProjects(demo.projects, { ...base, sort });
    assert.equal(sorted[0].name, first);
    if (sort.startsWith('modified'))
      assert.equal(sorted.at(-1).modified_at, null);
  }
  assert.ok(compareDates(null, 20, true) > 0);
  assert.ok(compareDates(null, 20, false) > 0);
  assert.ok(compareDates(10, 20, true) > 0);
  assert.ok(compareDates(10, 20, false) < 0);
  assert.equal(ageDays({ modified_at: null }), null);
  const locked = demo.projects.find((p) => p.name === 'legacy-api');
  assert.equal(selectableIds([locked]).length, 1);
  assert.equal(cleanableBytes(locked), locked.items[0].bytes);
  assert.deepEqual(selectableIds([{ ...locked, complete: false }]), []);
  const boundary = {
    ...demo.projects[0],
    items: [
      {
        ...demo.projects[0].items[0],
        id: 'below',
        bytes: MIN_DISPLAY_BYTES - 1,
      },
      { ...demo.projects[0].items[0], id: 'equal', bytes: MIN_DISPLAY_BYTES },
      {
        ...demo.projects[0].items[0],
        id: 'above',
        bytes: MIN_DISPLAY_BYTES + 1,
      },
    ],
  };
  assert.deepEqual(
    largeProjects([boundary])[0].items.map((i) => i.id),
    ['above'],
  );
  assert.deepEqual(selectableIds([boundary]), ['above']);
  assert.equal(projectBytes(boundary), MIN_DISPLAY_BYTES + 1);
  assert.equal(cleanableBytes(boundary), MIN_DISPLAY_BYTES + 1);
  assert.equal(
    largeProjects([{ ...boundary, items: boundary.items.slice(0, 2) }]).length,
    0,
  );
  assert.equal(
    largeEnvironments([{ ...demo.environments[0], bytes: MIN_DISPLAY_BYTES }])
      .length,
    0,
  );
  assert.equal(
    largeEnvironments([
      { ...demo.environments[0], bytes: MIN_DISPLAY_BYTES + 1 },
    ]).length,
    1,
  );
  assert.equal(demo.environments.length, 2);
  assert.equal(demo.environments[1].created_at, null);
  const grouped = groupProjects([
    demo.projects[0],
    { ...demo.projects[1], path: '~/other/data-tools' },
  ]);
  assert.deepEqual(
    grouped.map((g) => g.path),
    ['~/code', '~/other'],
  );
  assert.equal(grouped[0].bytes, projectBytes(demo.projects[0]));
  const groupedFixtures = [
    {
      ...demo.projects[0],
      path: '~/a/one',
      modified_at: 10,
      items: [{ ...demo.projects[0].items[0], bytes: MIN_DISPLAY_BYTES * 2 }],
    },
    {
      ...demo.projects[0],
      path: '~/a/two',
      modified_at: 20,
      items: [{ ...demo.projects[0].items[0], bytes: MIN_DISPLAY_BYTES * 2 }],
    },
    {
      ...demo.projects[0],
      path: '~/b/one',
      modified_at: 30,
      items: [{ ...demo.projects[0].items[0], bytes: MIN_DISPLAY_BYTES * 3 }],
    },
  ];
  assert.deepEqual(
    groupProjects(groupedFixtures, 'size').map((g) => g.path),
    ['~/a', '~/b'],
  );
  assert.deepEqual(
    groupProjects(groupedFixtures, 'size-asc').map((g) => g.path),
    ['~/b', '~/a'],
  );
  assert.deepEqual(
    groupProjects(groupedFixtures, 'modified').map((g) => g.path),
    ['~/a', '~/b'],
  );
  assert.deepEqual(
    groupProjects(groupedFixtures, 'modified-desc').map((g) => g.path),
    ['~/b', '~/a'],
  );
  function setup(native) {
    globalThis.nativeDev = native;
    globalThis.devCalls = [];
    globalThis.diskRefreshes = 0;
    setActivePinia(createPinia());
    return useDeveloperStore();
  }
  memory.set('dev-project-ignored', JSON.stringify([demo.projects[0].path]));
  let store = setup(false);
  assert.equal(memory.has('dev-project-ignored'), false);
  store.scan = structuredClone(demo);
  assert.equal(store.selected.size, 0);
  assert.equal(store.environments.length, 2);
  assert.ok(
    !store.projects.some((p) => p.items.some((i) => i.label === '.venv')),
  );
  const shop = store.projects[0];
  const rust = store.projects[2];
  store.toggle(selectableIds([shop]));
  assert.equal(store.selectedItems.length, 2);
  store.toggle(selectableIds([rust]));
  store.toggle(selectableIds([shop]));
  assert.equal(store.selectedItems.length, 1);
  store.toggle(selectableIds([rust]));
  assert.equal(store.selectedItems.length, 0);
  store.toggle(selectableIds([shop]), true);
  store.toggle(selectableIds([shop]), true);
  assert.equal(
    store.selectedItems.length,
    2,
    'explicit selection is idempotent',
  );
  store.toggle(selectableIds([shop]), false);
  assert.equal(store.selectedItems.length, 0);
  store.persist();
  store.toggle(['unknown', ...locked.items.map((i) => i.id)]);
  assert.equal(store.selectedItems.length, 1);
  await store.clean(store.selectedItems.map((i) => i.id));
  assert.equal(globalThis.devCalls.length, 0);
  assert.equal(store.projects.length, 7);
  assert.match(store.notice, /不会执行删除/);
  const scanning = store.start();
  await new Promise((r) => setTimeout(r, 220));
  await store.stop();
  await scanning;
  assert.equal(store.scan.status, 'cancelled');
  assert.ok(store.projects.length > 0 && store.projects.length < 7);
  assert.equal(store.scanning, false);
  store.roots = ['~/work'];
  store.exclusions = ['~/work/keep'];
  store.persist();
  store = setup(true);
  assert.deepEqual(store.roots, ['~/work']);
  assert.deepEqual(store.exclusions, ['~/work/keep']);
  assert.equal(store.ignored, undefined);
  let scanReads = 0;
  globalThis.devResponder = async (command) => {
    if (command === 'start_project_scan') return 'native-test';
    if (command === 'get_project_scan') {
      scanReads++;
      return { ...structuredClone(demo), task_id: 'native-test' };
    }
    throw new Error(command);
  };
  await store.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(scanReads, 1);
  assert.equal(store.scanning, false);
  assert.equal(store.selectedItems.length, 0);
  store.toggle(selectableIds([store.projects[0]]));
  const ids = store.selectedItems.map((i) => i.id);
  globalThis.devResponder = async (command) => {
    if (command === 'clean_project_items')
      return [
        {
          id: ids[0],
          status: 'success',
          message: 'done',
          processed_bytes: 512,
        },
        {
          id: ids[1],
          status: 'skipped',
          message: 'changed',
          processed_bytes: 0,
        },
      ];
    if (command === 'get_project_scan') throw new Error('refresh unavailable');
    throw new Error(command);
  };
  await store.clean(ids);
  assert.equal(globalThis.diskRefreshes, 1);
  assert.equal(store.cleaning, false);
  assert.equal(store.selectedItems.length, 0);
  assert.ok(!store.projects[0].items.some((i) => i.id === ids[0]));
  assert.equal(store.scan.projects[0].items[0].selectable, false);
  assert.ok(!store.projects.some((p) => p.id === demo.projects[0].id));
  const call = globalThis.devCalls.find(
    (c) => c.command === 'clean_project_items',
  );
  assert.deepEqual(call.args, {
    taskId: 'native-test',
    itemIds: ids,
    permanentConfirmed: true,
  });
  assert.match(store.error, /刷新失败/);
  // Real command boundary stays busy through deletion AND both refresh stages.
  store = setup(true);
  store.scan = structuredClone(demo);
  let releaseDeletion;
  let releaseRefresh;
  const deletion = new Promise((resolve) => {
    releaseDeletion = resolve;
  });
  const refreshed = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  globalThis.devResponder = (command) =>
    command === 'clean_project_items' ? deletion : refreshed;
  const selectedId = store.projects[0].items[0].id;
  const cleaning = store.clean([selectedId]);
  assert.equal(store.cleaning, true);
  assert.match(store.cleanPhase, /校验并清理/);
  await store.clean([selectedId]);
  assert.equal(globalThis.devCalls.length, 1);
  releaseDeletion([
    { id: selectedId, status: 'success', message: 'done', processed_bytes: 1 },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(store.cleaning, true);
  assert.equal(store.cleanPhase, '正在更新项目列表');
  releaseRefresh(structuredClone(demo));
  await cleaning;
  assert.equal(store.cleaning, false);
  assert.equal(store.cleanPhase, '');
  assert.equal(store.notice, '');
  assert.equal(store.report.length, 1);
  globalThis.devResponder = () => {
    throw new Error('deletion failed');
  };
  await store.clean([selectedId]);
  assert.equal(store.cleaning, false);
  assert.equal(store.cleanPhase, '');
  assert.match(store.error, /deletion failed/);
  assert.equal(store.report.length, 0);
  console.log(
    'Developer project filters, selections, persistence, cancellation, demo isolation and cleanup boundary passed.',
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
