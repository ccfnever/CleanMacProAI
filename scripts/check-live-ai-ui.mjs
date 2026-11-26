import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({channel:'chrome',headless:true});
const page = await browser.newPage({viewport:{width:1400,height:1000},reducedMotion:'reduce'});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try {
await page.addInitScript(()=>{
  window.isTauri=true;window.calls={};window.analysisCalls=[];window.callbacks={};window.callbackId=0;window.activeRequests=0;window.peakRequests=0;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const file=(path,size=80000000)=>({path,size,is_dir:true});
  const category={id:'user_cache',name:'应用缓存',description:'应用临时缓存',risk:'low',file_count:6,total_size:480000000,files:Array.from({length:6},(_,i)=>file(`/Users/demo/Library/Caches/cache-${i}`))};
  const startup={items:Array.from({length:6},(_,i)=>({id:`/Users/demo/Library/LaunchAgents/service-${i}.plist`,path:`/Users/demo/Library/LaunchAgents/service-${i}.plist`,name:`Service ${i}`,label:`com.test.service${i}`,kind:'user_agent',program:'/usr/bin/true',arguments:[],enabled:true,missing_target:false,manageable:true,requires_authorization:false,management_note:''})),warnings:[]};
  const apps=Array.from({length:3},(_,i)=>({name:`Tool ${i}`,bundle_id:`test.tool${i}`,app_path:`/Applications/Tool ${i}.app`,app_size:0,related_size:0,related_count:0,related_files:[],is_system_app:false}));
  window.__TAURI_INTERNALS__={transformCallback:cb=>{const id=++window.callbackId;window.callbacks[id]=cb;return id;},invoke:async(command,args)=>{
    window.calls[command]=(window.calls[command]||0)+1;
    if(command==='get_disk_info')return {volume_name:'Test',total_bytes:1e12,used_bytes:6e11,available_bytes:4e11,usage_percent:60};
    if(command==='get_ai_config'||command==='test_and_save_ai')return {provider:'local',endpoint:'http://127.0.0.1:1234/v1',model:'test-model',api_key:'',enabled:true,share_paths:false};
    if(command==='scan_system'){window.cleanupDone=false;await sleep(2400);window.cleanupDone=true;return {categories:[category],total_size:category.total_size,scan_duration_ms:2400};}
    if(command==='get_scan_progress')return {is_scanning:!window.cleanupDone,current_category:'应用缓存',completed_categories:1,total_categories:2,categories:[category]};
    if(command==='analyze_ai_files'){window.analysisCalls.push({source:args.source,files:args.files,duringScan:args.source==='安心清理'?!window.cleanupDone:args.source==='启动项管理'?!window.startupDone:args.source==='开发项目'?!window.devDone:!window.appsDone});window.activeRequests++;window.peakRequests=Math.max(window.peakRequests,window.activeRequests);await sleep(350);window.activeRequests--;return args.files.map(f=>({id:f.id,kind:'应用数据',reason:'根据名称推测为应用使用的数据，实际内容待确认。'}));}
    if(command==='list_installed_apps')return apps;
    if(command==='inspect_installed_app'){await sleep(700);const app=apps.find(a=>a.app_path===args.appPath);if(app===apps.at(-1))window.appsDone=true;return {...app,app_size:1e8,related_size:8e7,related_count:1,related_files:[file(`/Users/demo/Library/Application Support/${app.name}`)]};}
    if(command==='list_startup_items'){window.startupDone=false;args.onProgress.onmessage({...startup,items:startup.items.slice(0,5).map(i=>({...i,manageable:false}))});await sleep(1700);window.startupDone=true;return startup;}
    if(command==='start_project_scan'){window.devStart=Date.now();window.devDone=false;return 'test-task';}
    if(command==='get_project_scan'){const {developerPreview}=await import('/src/lib/developerProjects.ts');const data=developerPreview();window.devDone=Date.now()-window.devStart>2000;return {...data,task_id:'test-task',status:window.devDone?'completed':'scanning',projects:window.devDone?data.projects:data.projects.slice(0,2)};}
    if(command==='get_ai_conversations')return [];
    throw new Error('Unexpected native command '+command);
  }};
});
await page.goto(process.env.APP_URL || 'http://127.0.0.1:1420');
await page.getByRole('button',{name:'安心清理',exact:true}).click();
await page.waitForFunction(()=>window.analysisCalls.some(c=>c.source==='安心清理'&&c.duringScan));
assert.ok(await page.locator('.scan-stage').isVisible());
await page.getByRole('button',{name:'暂停 AI',exact:true}).click();
await page.waitForTimeout(700);
assert.match(await page.locator('.scan-ai-panel').textContent(),/AI 已暂停/);
await page.getByRole('button',{name:'应用管理',exact:true}).click();
await page.locator('.app-node').first().waitFor();
assert.equal(await page.locator('.scan-ai-panel').count(),0);
assert.ok(await page.evaluate(()=>window.analysisCalls.every(c=>c.source!=='应用管理')));
await page.getByRole('button',{name:'启动项管理',exact:true}).click();
await page.waitForFunction(()=>window.analysisCalls.some(c=>c.source==='启动项管理'&&c.duringScan));
await page.getByRole('button',{name:'开发项目',exact:true}).click();
await page.getByRole('button',{name:'扫描开发项目',exact:true}).click();
await page.waitForFunction(()=>window.analysisCalls.some(c=>c.source==='开发项目'&&c.duringScan));
await page.getByRole('button',{name:'安心清理',exact:true}).click();
await page.getByRole('button',{name:'继续 AI',exact:true}).click();
await page.getByRole('status').filter({hasText:'6 / 6 项'}).waitFor();
assert.equal(await page.evaluate(()=>window.calls.scan_system),1);
await page.locator('.item-identity').first().click();
assert.ok(await page.locator('.file-ai-kind').count());
await page.locator('.file-ai-tip').first().hover();
assert.ok(await page.locator('.file-ai-detail').first().isVisible());
await mkdir('docs/ai',{recursive:true});
await page.screenshot({path:'docs/ai/cleanup-live-ai.png',fullPage:true});
for(const [view,command] of [['应用管理','list_installed_apps'],['启动项管理','list_startup_items'],['开发项目','start_project_scan']]){
  await page.getByRole('button',{name:view,exact:true}).click();
  await page.waitForFunction(()=>window.activeRequests===0);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(c=>window.calls[c],command),1);
  if(view==='应用管理') assert.equal(await page.locator('.file-ai-kind').count(),0);
  else assert.ok(await page.locator('.file-ai-kind').count(),view+' displays AI labels');
  await page.screenshot({path:`docs/ai/${command}-live-ai.png`,fullPage:true});
}
assert.equal(await page.evaluate(()=>window.peakRequests),1);
assert.ok(await page.evaluate(()=>window.analysisCalls.every(c=>c.files.length<=5&&c.files.every(f=>typeof f.path==='string'))));
await page.reload();
await page.getByRole('button',{name:'安心清理',exact:true}).click();
await page.waitForFunction(()=>window.analysisCalls.some(c=>c.source==='安心清理'&&c.duringScan));
assert.ok(await page.locator('.scan-stage').isVisible());
assert.equal(await page.evaluate(()=>window.calls.scan_system),1);
assert.deepEqual(errors,[]);
console.log('Passed five-module infrastructure: streaming cleanup/startup/developer AI; apps excluded, scan overlap, global concurrency=1, per-module pause/resume, route cache, inline tips, local IPC metadata and fresh session. Space map covered separately.');
} finally { await browser.close(); }
