import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  reducedMotion: 'reduce',
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(process.env.APP_URL || 'http://127.0.0.1:4180/');
  await page.getByRole('button', { name: '开发项目' }).click();
  await page
    .getByRole('button', { name: '扫描开发项目', exact: true })
    .waitFor();
  assert.equal(
    await page.locator('.developer-intro, .results-toolbar').count(),
    0,
  );
  await page.getByRole('button', { name: '扫描位置', exact: true }).click();
  await page.getByLabel('扫描目录', { exact: true }).fill('~\n~/code');
  await page.getByRole('button', { name: '保存位置' }).click();
  await page.getByRole('button', { name: '扫描开发项目', exact: true }).click();
  await page.getByRole('button', { name: '重新扫描', exact: true }).waitFor();
  assert.equal(await page.locator('.project-row').count(), 7);
  assert.equal(await page.locator('.project-row input:checked').count(), 0);
  await page.getByRole('button', { name: /按占用大小排序/ }).click();
  assert.equal(
    await page.locator('.project-row .name-button').first().innerText(),
    'data-tools',
  );
  await page.getByRole('button', { name: /按占用大小排序/ }).click();
  assert.equal(
    await page.locator('.project-row .name-button').first().innerText(),
    'desktop-app',
  );
  await page.getByRole('button', { name: /按最近源码修改排序/ }).click();
  assert.equal(
    await page.locator('.project-row .name-button').first().innerText(),
    'travel-app',
  );
  await page.getByRole('button', { name: /按最近源码修改排序/ }).click();
  assert.equal(
    await page.locator('.project-row .name-button').first().innerText(),
    'desktop-app',
  );
  assert.match(
    await page.locator('.project-row').last().innerText(),
    /时间未知/,
  );
  assert.match(
    await page.locator('.modified-cell small').first().innerText(),
    /\d{4}\/\d{2}\/\d{2}/,
  );
  await page.getByRole('button', { name: /按占用大小排序/ }).click();
  await page.getByRole('button', { name: /按占用大小排序/ }).click();
  assert.equal(await page.locator('.workspace-group').count(), 1);
  await page.locator('.workspace-heading').click();
  assert.equal(await page.locator('.project-row').count(), 0);
  await page.locator('.workspace-heading').click();
  assert.equal(await page.locator('.project-row').count(), 7);
  await page
    .getByRole('button', { name: 'Python 虚拟环境 2', exact: true })
    .click();
  assert.equal(await page.locator('.environment-table tbody tr').count(), 2);
  assert.equal(
    await page.locator('.environment-table input[type=checkbox]').count(),
    0,
  );
  assert.match(
    await page.locator('.environment-table').innerText(),
    /无法获取/,
  );
  assert.match(await page.locator('.environment-table').innerText(), /1.80 GB/);
  await page.getByLabel('搜索虚拟环境名称或路径').fill('ml-research');
  assert.equal(await page.locator('.environment-table tbody tr').count(), 1);
  await page.getByLabel('搜索虚拟环境名称或路径').fill('');
  await page.getByLabel('虚拟环境排序').selectOption('created');
  assert.match(
    await page.locator('.environment-table tbody tr').first().innerText(),
    /.venv/,
  );
  if (process.env.AXE_MODULE) {
    const { default: AxeBuilder } = await import(process.env.AXE_MODULE);
    const audit = await new AxeBuilder({ page })
      .include('.environment-panel')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      [],
    );
  }
  await mkdir('/tmp/cleanmac-developer-qa', { recursive: true });
  await page.screenshot({
    path: '/tmp/cleanmac-developer-qa/environments.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: '项目清理', exact: true }).click();
  await page.getByLabel('选择项目 shop-admin', { exact: true }).check();
  await page
    .getByRole('button', { name: 'Python 虚拟环境 2', exact: true })
    .click();
  assert.match(
    await page.locator('.dev-actionbar').innerText(),
    /1 个已选项目被当前筛选隐藏/,
  );
  await page.getByRole('button', { name: '项目清理', exact: true }).click();
  await page.getByRole('button', { name: '展开项目搜索' }).click();
  await page.getByLabel('搜索项目名称或路径').fill('desktop-app');
  await page.waitForFunction(
    () => document.querySelectorAll('.project-row').length === 1,
  );
  assert.match(
    await page.locator('.dev-actionbar').innerText(),
    /1 个已选项目被当前筛选隐藏/,
  );
  await page.getByLabel('选择项目 desktop-app', { exact: true }).check();
  await page.getByRole('button', { name: '关闭并清空项目搜索' }).click();
  await page.getByRole('button', { name: 'shop-admin', exact: true }).click();
  await page
    .getByLabel('选择 shop-admin 的 .next/cache', { exact: true })
    .uncheck();
  assert.equal(
    await page
      .getByLabel('选择项目 shop-admin', { exact: true })
      .evaluate((el) => el.indeterminate),
    true,
  );
  await page.getByRole('button', { name: '清理所选内容', exact: true }).click();
  assert.equal(
    await page.locator('dialog[open] input[type=checkbox]').count(),
    0,
  );
  assert.equal(await page.locator('dialog[open] select').count(), 0);
  if (process.env.AXE_MODULE) {
    const { default: AxeBuilder } = await import(process.env.AXE_MODULE);
    const audit = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      [],
    );
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.getByRole('button', { name: '清理所选内容', exact: true }).click();
  const clockNow = Date.now();
  await page.clock.install({ time: clockNow });
  await page.clock.pauseAt(clockNow + 100);
  await page.getByRole('button', { name: '永久删除', exact: true }).click();
  await page.locator('.cleanup-progress[open]').waitFor();
  assert.match(await page.locator('.cleanup-progress').innerText(), /动画演示/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.cleanup-progress[open]').count(), 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const animationName = await page
    .locator('.cleanup-orbit')
    .evaluate((el) => getComputedStyle(el).animationName);
  assert.match(animationName, /^cleanup-spin/);
  await page.screenshot({
    path: '/tmp/cleanmac-developer-qa/cleanup-animation.png',
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(
    await page
      .locator('.cleanup-orbit')
      .evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  if (process.env.AXE_MODULE) {
    const { default: AxeBuilder } = await import(process.env.AXE_MODULE);
    let finished = false;
    const auditPromise = new AxeBuilder({ page })
      .setLegacyMode()
      .include('.cleanup-progress')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze()
      .finally(() => {
        finished = true;
      });
    // Axe also uses browser timers. Advance them without reaching the 700 ms cleanup transition.
    for (let tick = 0; tick < 100 && !finished; tick++) {
      await page.clock.runFor(5);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.ok(
      finished,
      'cleanup dialog accessibility audit must finish before transition',
    );
    const audit = await auditPromise;
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      [],
    );
  }
  await page.clock.fastForward(1000);
  await page.clock.resume();
  await page.locator('.cleanup-progress[open]').waitFor({ state: 'hidden' });
  await page
    .getByRole('status')
    .filter({ hasText: '演示模式不会执行删除' })
    .waitFor();
  assert.equal(await page.locator('.project-row').count(), 7);
  assert.equal(
    await page.getByRole('button', { name: '忽略此项目', exact: true }).count(),
    0,
  );
  await page.getByRole('button', { name: '概览', exact: true }).click();
  await page.getByRole('button', { name: '开发项目', exact: true }).click();
  await page.locator('.project-row').first().waitFor();
  assert.equal(await page.locator('.project-row').count(), 7);
  await page.getByRole('button', { name: '展开项目搜索' }).click();
  await page.getByLabel('搜索项目名称或路径').fill('no-such-project');
  await page
    .getByRole('heading', { name: '没有匹配的大于 50 MB 的项目', exact: true })
    .waitFor();
  await page.getByLabel('搜索项目名称或路径').fill('');
  await page.getByLabel('搜索项目名称或路径').press('Escape');
  assert.equal(await page.getByLabel('搜索项目名称或路径').count(), 0);
  await page.waitForFunction(
    () => document.querySelectorAll('.project-row').length === 7,
  );
  const bulk = page.getByLabel('选择当前范围', { exact: true });
  // Clear existing manual selections before exercising scoped bulk selection.
  await bulk.check();
  await bulk.uncheck();
  for (const [label, expected] of [
    ['1 年以前', 0],
    ['半年以前', 2],
    ['3 个月以前', 4],
    ['全部', 7],
  ]) {
    await page.getByRole('button', { name: label, exact: true }).click();
    assert.equal(
      await page.locator('.project-row').count(),
      7,
      'range does not hide rows',
    );
    assert.equal(
      await page.locator('.project-summary input:checked').count(),
      expected,
      'range immediately selects matching projects',
    );
    if (!expected) {
      assert.equal(await bulk.isDisabled(), true);
      continue;
    }
    await page.getByRole('button', { name: label, exact: true }).click();
    assert.equal(
      await page.locator('.project-summary input:checked').count(),
      expected,
    );
    await bulk.uncheck();
  }
  await page.getByLabel('选择项目 desktop-app', { exact: true }).check();
  await page.getByRole('button', { name: '半年以前', exact: true }).click();
  await bulk.check();
  assert.equal(await page.locator('.project-summary input:checked').count(), 3);
  await bulk.uncheck();
  assert.equal(
    await page.getByLabel('选择项目 desktop-app').isChecked(),
    true,
    'outside-range selection survives',
  );
  await page.getByLabel('选择项目 desktop-app').uncheck();
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await mkdir('/tmp/cleanmac-developer-qa', { recursive: true });
  for (const width of [1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.locator('.content-stage').evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForFunction(() => {
      const p = document.querySelector('.developer-page');
      return p && getComputedStyle(p).opacity === '1';
    });
    await page.getByRole('button', { name: '展开项目搜索' }).click();
    assert.equal(await page.getByLabel('搜索项目名称或路径').isVisible(), true);
    await page.getByLabel('搜索项目名称或路径').press('Escape');
    await page.screenshot({
      path: `/tmp/cleanmac-developer-qa/developer-${width}.png`,
      fullPage: true,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `overflow at ${width}`,
    );
  }
  if (process.env.AXE_MODULE) {
    const { default: AxeBuilder } = await import(process.env.AXE_MODULE);
    const audit = await new AxeBuilder({ page })
      .include('.developer-page')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.target),
      })),
      [],
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    'Developer UI scan, scope, filters, selection, confirmation/Escape, preview isolation, age-scoped selection, compact search, navigation and responsive checks passed.',
  );
} finally {
  await browser.close();
}
