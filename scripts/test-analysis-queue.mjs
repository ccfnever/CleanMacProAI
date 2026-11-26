import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../src/lib/analysisQueue.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { AnalysisQueue, analysisItem, analysisKey } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const items = (prefix, n) => Array.from({length:n},(_,i)=>analysisItem(`/${prefix}/${i}.zip`,i+1));
const reply = batch => batch.map((_,i)=>({id:String(i),kind:'压缩归档',reason:'根据扩展名推测。'}));
let pending=[];const calls=[];let active=0;let peak=0;
const queue = new AnalysisQueue(batch => { calls.push(batch); active++;peak=Math.max(active,peak);return new Promise((resolve,reject)=>pending.push({resolve:()=>{active--;resolve(reply(batch));},reject:()=>{active--;reject('test failure');}})); },()=>{});
queue.update('map',items('map',11));queue.update('apps',items('apps',2));await tick();assert.equal(calls.length,0);
queue.enable(true);await tick();assert.equal(calls[0].length,5);
// Discovery can continue while inference is in flight; duplicates never inflate the queue.
queue.update('map',[...items('map',12),...items('map',3)]);
pending.shift().resolve();await tick();assert.ok(calls[1][0].path.startsWith('/apps/'));
pending.shift().resolve();await tick();assert.equal(queue.status('apps').completed,2);
queue.pause('map');pending.shift().resolve();await tick();assert.equal(queue.status('map').completed,10);assert.equal(pending.length,0);
queue.resume('map');await tick();assert.equal(calls.at(-1).length,2);pending.shift().reject();await tick();assert.equal(queue.status('map').remaining,2);assert.ok(queue.status('map').error);
queue.update('map',items('map',12));await tick();assert.equal(pending.length,0); // No automatic retry storm.
queue.resume('map');await tick();pending.shift().resolve();await tick();assert.equal(queue.status('map').completed,12);assert.equal(peak,1);
const count=calls.length;queue.update('map',items('map',12));queue.update('shared',items('map',12));await tick();assert.equal(calls.length,count); // Revisit/rescan cache and cross-module reuse.
queue.update('map',[analysisItem('/map/0.zip',999)]);await tick();assert.equal(pending.length,1);
queue.reset();queue.enable(false);pending.shift().resolve();await tick();assert.equal(queue.cache.size,0); // Old model results cannot repopulate a reset session.
queue.update('map',[]);queue.update('apps',[]);queue.update('shared',[]);queue.enable(true);await tick();assert.equal(pending.length,0); // Deleted/removed rows leave no queued work.
assert.notEqual(analysisKey(analysisItem('/a',1)),analysisKey(analysisItem('/a',2)));
assert.equal(new AnalysisQueue(async()=>[],()=>{}).cache.size,0); // New runtime has no persisted results.
// A malformed batch is visible as an error rather than poisoning the cache.
const bad = new AnalysisQueue(async()=>[{id:'0'},{id:'0'}],()=>{});bad.update('x',items('x',2));bad.enable(true);await tick();assert.ok(bad.status('x').error);assert.equal(bad.cache.size,0);
console.log('Passed streaming discovery, fair 5-item global serial queue, pause/resume, partial retries, cache reuse, metadata changes, model reset, deleted rows, fresh session and malformed response tests.');
