// IPC mocks only: never delete or authorize changes to installed applications.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.addInitScript(() => {
    window.isTauri = true;
    window.uninstallCalls = [];
    window.finderCalls = [];
    window.uninstallScenario = 'partial';
    const apps = ['Focusky', 'GarageBand', 'Microsoft Outlook', 'Protected App'].map((name, i) => ({
      name, bundle_id: i === 1 ? 'com.apple.garageband10' : `test.${i}`,
      app_path: `/Applications/${name}.app`, app_size: 1000, related_size: 200,
      related_count: 1, related_files: [{ path: `/Users/demo/Library/Caches/test.${i}`, size: 200, is_dir: true }],
      is_system_app: i === 3,
    }));
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async (command, args) => {
      if (command === 'get_disk_info') return { volume_name: 'Test', total_bytes: 10000, used_bytes: 6000, available_bytes: 4000, usage_percent: 60 };
      if (command === 'get_ai_config') return { provider: 'local', endpoint: '', model: '', api_key: '', enabled: false, share_paths: false };
      if (command === 'list_installed_apps') return apps;
      if (command === 'inspect_installed_app') return apps.find(app => app.app_path === args.appPath);
      if (command === 'open_in_finder') { window.finderCalls.push(args.path); return; }
      if (command === 'uninstall_app') {
        window.uninstallCalls.push(args);
        if (window.uninstallScenario === 'cancel') return { cleaned_count: 0, freed_bytes: 0, skipped_count: 1, errors: [{ path: args.appPath, reason: 'AUTH_CANCELLED' }] };
        if (window.uninstallScenario === 'partial' && args.appPath.includes('Focusky')) throw new Error('Permission denied (os error 13)');
        return { cleaned_count: 2, processed_bytes: 1200, freed_bytes: 1200, deletion_mode: 'permanent', skipped_count: 0, errors: [] };
      }
      throw new Error(`Unexpected command ${command}`);
    } };
  });
  const open = async () => {
    await page.goto(process.env.APP_URL || 'http://127.0.0.1:1420');
    await page.getByRole('button', { name: '应用管理', exact: true }).click();
    await page.locator('.app-node').first().waitFor();
  };
  const confirm = async () => {
    await page.getByRole('button', { name: '准备卸载', exact: true }).click();
    const submit = page.getByRole('button', { name: '确认永久删除', exact: true });
    assert.ok(await submit.isDisabled());
    await page.getByRole('checkbox', { name: '我理解永久删除无法从废纸篓恢复' }).check();
    await submit.click();
  };
  await open();
  let arrow = page.getByRole('button', { name: '展开 GarageBand 的关联文件', exact: true });
  await arrow.click();
  assert.equal(await page.getByRole('button', { name: '收起 GarageBand 的关联文件', exact: true }).getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: '收起 GarageBand 的关联文件', exact: true }).focus();
  await page.keyboard.press('Enter');
  await arrow.waitFor();
  await arrow.focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: '收起 GarageBand 的关联文件', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '选择 GarageBand', exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Protected App 受系统保护，无法卸载', exact: true }).isDisabled(), true);
  await page.getByRole('checkbox', { name: '全选当前筛选结果', exact: true }).check();
  assert.equal(await page.locator('.selection-dot.checked').count(), 3);
  await confirm();
  await page.getByText('已卸载 2 个应用，1 个应用未完成。', { exact: false }).waitFor();
  assert.equal(await page.locator('.app-node').count(), 2);
  assert.equal(await page.locator('.selection-dot.checked').count(), 1);
  assert.match(await page.locator('.uninstall-issues').innerText(), /macOS 限制了此项目的访问/);
  assert.doesNotMatch(await page.locator('.uninstaller-page').innerText(), /Permission denied|os error|Refusing|AUTH_/);
  await page.getByRole('button', { name: '在 Finder 中查看', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.finderCalls), ['/Applications/Focusky.app']);
  await mkdir('docs/uninstaller', { recursive: true });
  await page.screenshot({ path: 'docs/uninstaller/result-preview.png', fullPage: true });
  await page.getByRole('button', { name: '重新尝试未完成的应用', exact: true }).click();
  assert.ok(await page.getByRole('button', { name: '确认永久删除', exact: true }).isDisabled());
  await page.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await page.evaluate(() => window.uninstallCalls.length), 3);
  await open();
  await page.evaluate(() => { window.uninstallScenario = 'cancel'; });
  await page.getByRole('checkbox', { name: '全选当前筛选结果', exact: true }).check();
  await confirm();
  await page.getByText('已停止本次卸载。', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.uninstallCalls.length), 1);
  assert.equal(await page.locator('.selection-dot.checked').count(), 3);
  assert.equal(await page.locator('.uninstall-issues li').count(), 3);
  assert.doesNotMatch(await page.locator('.uninstaller-page').innerText(), /AUTH_CANCELLED/);
  await page.setViewportSize({ width: 1000, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'docs/uninstaller/cancel-preview.png', fullPage: true });
  await open();
  await page.evaluate(() => { window.uninstallScenario = 'success'; });
  await page.getByRole('button', { name: '选择 GarageBand', exact: true }).click();
  await confirm();
  await page.getByText('已将 1 个应用及关联残留永久删除', { exact: false }).waitFor();
  assert.equal(await page.locator('.uninstall-issues').count(), 0);
  assert.equal(await page.evaluate(() => window.uninstallCalls[0].bundleId), 'com.apple.garageband10');
  assert.deepEqual(errors, []);
  console.log('Passed: arrow click/Enter/Space, protected selection, Apple app selection, partial results, readable errors, Finder, retry confirmation, cancel stops batch, success, compact layout.');
} finally { await browser.close(); }
