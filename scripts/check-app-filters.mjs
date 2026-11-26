import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1280,height:900}});
try{
await page.addInitScript(()=>{
window.aiRequests=0;
const day=86400, now=Date.now()/1000;
const apps=[
['WeChat','com.tencent.wechat',now-day,false,false,false],
['Old Editor','com.microsoft.editor',now-100*day,true,false,false],
['Unknown','org.test.unknown',null,false,false,false],
['iPad Notes','org.test.notes',now-120*day,true,true,false],
['Protected','com.apple.protected',now-150*day,false,false,true],
].map(([name,bundle_id,last_opened_at,is_app_store,is_ios_app,is_system_app])=>({name,bundle_id,last_opened_at,is_app_store,is_ios_app,is_system_app,app_path:`/Applications/${name}.app`,app_size:0,related_size:0,related_count:0,related_files:[]}));
window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async(command,args)=>{
if(command==='get_ai_config'||command==='test_and_save_ai')return {provider:'local',endpoint:'http://localhost:1234/v1',model:'test',enabled:true,api_key:'',share_paths:false};
if(command==='get_disk_info')return {total_bytes:1000,available_bytes:500,used_bytes:500,usage_percent:50};
if(command==='list_installed_apps')return apps.map(app=>({...app,last_opened_at:null}));
if(command==='inspect_installed_app'){await new Promise(r=>setTimeout(r,40));const app=apps.find(a=>a.app_path===args.appPath);return {...app,app_size:1e9,related_size:app.name==='WeChat'?1e8:0,related_count:app.name==='WeChat'?1:0};}
if(command==='analyze_ai_files'){window.aiRequests++;throw Error('Apps must not use AI');}
throw Error(command);
}};
});
await page.goto('http://127.0.0.1:1420');
await page.getByRole('button',{name:'应用管理',exact:true}).click();
await page.waitForFunction(()=>document.querySelectorAll('.app-identity small').length===10&&!document.querySelector('.scan-spinner'));
const names=()=>page.locator('.app-identity strong').allTextContents();
const facet=label=>page.locator('.facet-item').filter({has:page.locator('span',{hasText:new RegExp('^'+label+'$')})}).click();
assert.equal(await page.locator('.scan-ai-panel,.file-ai-tip').count(),0);
assert.equal(await page.evaluate(()=>window.aiRequests),0);
await facet('未使用（90 天）');assert.deepEqual((await names()).map(s=>s.trim()).sort(),['Old Editor','Protected 受保护','iPad Notes'].sort());
assert.ok(!(await names()).some(s=>s.includes('WeChat')||s.includes('Unknown')));
const all=page.getByRole('checkbox',{name:'全选当前筛选结果'});
await all.check();assert.equal(await page.locator('.selection-dot.checked').count(),2);
await all.uncheck();assert.equal(await page.locator('.selection-dot.checked').count(),0);
await page.getByRole('button',{name:'选择 Old Editor',exact:true}).click();assert.ok(await all.evaluate(e=>e.indeterminate));
await all.check();assert.equal(await page.locator('.selection-dot.checked').count(),2);
await facet('暂无打开记录');assert.deepEqual(await names(),['Unknown ']);
await facet('含关联数据');assert.deepEqual(await names(),['WeChat ']);
await facet('App Store');assert.deepEqual((await names()).sort(),['Old Editor ','iPad Notes '].sort());
await facet('iPhone 和 iPad 应用');assert.deepEqual(await names(),['iPad Notes ']);
await facet('Microsoft');assert.deepEqual(await names(),['Old Editor ']);
await page.getByRole('searchbox').fill('WeChat');assert.equal(await page.locator('.app-node').count(),0);assert.ok(await all.isDisabled());
await page.getByRole('searchbox').fill('');
await facet('所有应用程序');assert.equal(await page.locator('.app-node').count(),5);
await all.check();assert.equal(await page.locator('.selection-dot.checked').count(),4);await all.uncheck();assert.equal(await page.locator('.selection-dot.checked').count(),0);
console.log('Passed: recent/old/unknown usage, each sidebar facet, search intersection, AI excluded even when enabled, select all/none/partial/protected/empty.');
}finally{await browser.close();}
