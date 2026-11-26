import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../src/lib/ai.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { aiEndpointError, defaultAiConfig, fileFingerprint } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
assert.equal(defaultAiConfig().enabled, false);
assert.equal(defaultAiConfig().share_paths, false);
for (const endpoint of ['http://127.0.0.1:11434/v1', 'http://localhost:1234/v1', 'http://[::1]:1234/v1']) {
  assert.equal(aiEndpointError({ ...defaultAiConfig(), provider: 'local', endpoint }), '');
}
for (const endpoint of ['file:///tmp/a', 'http://example.com/v1', 'https://key@example.com/v1', 'https://example.com/v1?key=secret', 'invalid']) {
  assert.ok(aiEndpointError({ ...defaultAiConfig(), provider: 'online', endpoint }));
}
assert.equal(aiEndpointError({ ...defaultAiConfig(), provider: 'online', endpoint: 'https://example.com/v1' }), '');
assert.ok(aiEndpointError({ ...defaultAiConfig(), provider: 'local', endpoint: 'https://example.com' }));
assert.ok(aiEndpointError({ ...defaultAiConfig(), model: '' }));
assert.notEqual(fileFingerprint({path:'/a',allocated_size:1}), fileFingerprint({path:'/a',allocated_size:2}));
console.log('Passed AI configuration defaults, privacy defaults, local/online endpoint validation and stale-result fingerprints.');
// Adding an application permission enables ACL enforcement for existing commands too.
const main = await readFile(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const permissions = (await Promise.all(['ai', 'application'].map(name => readFile(new URL(`../src-tauri/permissions/${name}.toml`, import.meta.url), 'utf8')))).join('\n');
const registered = [...main.matchAll(/commands::\w+::(\w+),/g)].map(match => match[1]);
for (const name of registered) assert.ok(permissions.includes(`"${name}"`), `Missing native ACL permission for ${name}`);
console.log(`Passed ACL coverage for all ${registered.length} registered native application commands.`);
