import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../src/lib/uninstallFeedback.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { uninstallFeedback } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
for (const reason of ['Permission denied (os error 13)', 'Operation not permitted (os error 1)', 'AUTH_FAILED', 'Refusing to uninstall a system application', 'Application not found', '文件在扫描后已被替换', 'resource busy', 'internal stack: secret diagnostic']) {
  const feedback = uninstallFeedback(reason);
  assert.ok(feedback.message.length > 10);
  assert.doesNotMatch(feedback.message, /os error|Permission denied|AUTH_|Refusing|stack|secret/);
  assert.notEqual(feedback.cancelled, true);
}
assert.equal(uninstallFeedback('AUTH_CANCELLED').cancelled, true);
assert.match(uninstallFeedback('Permission denied').message, /Finder/);
assert.match(uninstallFeedback('AUTH_FAILED').message, /管理员授权/);
assert.match(uninstallFeedback('Refusing to uninstall a system application').message, /系统保护/);
console.log('Passed: native errors become readable Chinese guidance; authorization cancellation remains distinct; diagnostics never leak.');
