import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const output = fileURLToPath(new URL('../docs/ai/', import.meta.url));
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const page = await browser.newPage({ viewport:{width:1400,height:1000}, reducedMotion:'reduce' });
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(() => {
  window.aiCallbacks={}; window.aiCallbackId=0; window.aiLogs=[]; window.aiCalls=[]; window.aiFail=false; window.aiAnalysisCount=0; window.aiFailBatch=2;
  window.__TAURI_INTERNALS__ = { transformCallback: callback => {const id=++window.aiCallbackId;window.aiCallbacks[id]=callback;return id;}, invoke: async (command,args) => {
    window.aiCalls.push({command,args});
    if(command==='get_ai_config') return {provider:'managed',endpoint:'http://127.0.0.1:11439',model:'openbmb/minicpm5-2b',api_key:'',enabled:false,share_paths:false};
    if(command==='get_disk_info') return {total_bytes:512e9,used_bytes:350e9,available_bytes:162e9,volume_name:"Macintosh HD",usage_percent:68};
    if(command==='test_and_save_ai') { if(window.aiFail) throw 'AI 服务返回 HTTP 401，请检查密钥'; return {...args.config,enabled:true,api_key:''}; }
    if(command==='disable_ai'||command==='cancel_ai_analysis'||command==='cancel_space_map') return;
    if(command==='install_managed_ai') { window.aiInstallCancelled=false; await new Promise(r=>setTimeout(r,1500)); if(window.aiInstallCancelled) throw '下载已取消，可稍后重试'; return; }
    if(command==='get_ai_install_progress') return {busy:true,stage:'下载 MiniCPM5-2B 模型分片',completed:512,total:1024,error:''};
    if(command==='cancel_ai_install') { window.aiInstallCancelled=true; return; }
    if(command==='analyze_space_map') { if(window.aiSlowScan) { window.aiSlowScan=false; await new Promise(r=>setTimeout(r,1500)); } const {demoSpaceMapResult}=await import('/src/lib/demoData.ts'); const result={...demoSpaceMapResult, root_path:args?.path || demoSpaceMapResult.root_path, entries:[...demoSpaceMapResult.entries, ...Array.from({length:12},(_,i)=>({name:i%2?'archive-'+i+'.zip':'installer-'+i+'.dmg',path:'/Users/demo/Downloads/file-'+i,logical_size:900000000-i*1000000,allocated_size:900000000-i*1000000,file_count:1,directory_count:0,is_dir:false,is_package:false,is_cloud_placeholder:false}))]};window.aiMapResult=result;await new Promise(r=>setTimeout(r,1800));return result; }
    if(command==='choose_space_map_directory') return '/Users/demo/new-scope';
    if(command==='get_space_map_progress') return window.aiMapResult ? {...window.aiMapResult,is_scanning:true,matched_file_count:6,matched_allocated_size:5000000000,elapsed_ms:500,entries:window.aiMapResult.entries.slice(-12,-6)} : {is_scanning:true,entries:[]};
    if(command==='get_ai_conversations') return [...window.aiLogs];
    if(command==='clear_ai_conversations') { window.aiCallbacks={}; window.aiCallbackId=0; window.aiLogs=[]; return; }
    if(command==='analyze_ai_files') { window.aiLogs.push({id:window.aiAnalysisCount,timestamp:Date.now(),model:'test-model',provider:'local',system:'只解释文件用途，不判断是否删除。',user:JSON.stringify(args.files),response:'{"files":[]}',status:'completed',error:'',elapsed_ms:300}); window.aiAnalysisCount++; if(window.aiAnalysisCount===window.aiFailBatch) throw '测试批次中断'; await new Promise(r=>setTimeout(r,300)); if(window.aiFail) throw '测试连接中断';return args.files.map(f=>({id:f.id,kind:f.name.includes('.dmg')?'安装包':'个人文件',reason:'根据扩展名推测为软件安装包，实际内容待确认。'})); }
    throw 'Mock unavailable: '+command;
  }};
});
await page.goto(process.env.APP_URL || 'http://localhost:1420');
await page.getByRole('button',{name:/让本地 AI/}).click();
await page.getByRole('heading',{name:'给大文件，多一份判断依据。'}).waitFor();
await mkdir(output,{recursive:true});
await page.waitForFunction(()=>getComputedStyle(document.querySelector('.settings-page')).opacity==='1');
await page.screenshot({path:`${output}/settings-preview.png`,fullPage:true});
await page.getByRole('button',{name:'下载 / 修复模型'}).click();
await page.locator('.install-progress').waitFor();
assert.ok(await page.getByRole('button',{name:'检测并启用',exact:true}).isDisabled());
await page.getByRole('button',{name:'取消下载',exact:true}).click();
await page.getByRole('alert').filter({hasText:'下载已取消'}).waitFor();
await page.getByRole('button',{name:'下载 / 修复模型'}).click();
await page.getByText('模型已下载，点击“检测并启用”即可开始使用').waitFor();
await page.getByRole('button',{name:'已有本地服务'}).click();
await page.getByPlaceholder('填写服务中已安装或可用的模型 ID').fill('test-model');
await page.getByRole('button',{name:'检测并启用'}).click();
await page.getByText('推理检测通过，已保存并启用 AI 分析').waitFor();
// AI starts during scanning, then retries only unfinished rows and reuses session results.
await page.getByRole('button',{name:'空间地图',exact:true}).click();
await page.getByRole('alert').filter({hasText:'测试批次中断'}).waitFor();
assert.ok(await page.locator('.live-scan').count());
assert.ok((await page.evaluate(()=>window.aiCalls.filter(c=>c.command==='analyze_ai_files').length)) >= 2);
await page.getByRole('button',{name:'大文件排行',exact:true}).waitFor({timeout:20000});
await page.getByRole('button',{name:'大文件排行',exact:true}).click();
await page.getByRole('button',{name:'重试剩余项',exact:true}).click();
await page.getByRole('status').filter({hasText:'12 / 12 项'}).waitFor();
assert.equal(await page.locator('.file-ai-kind').count(),12);
assert.deepEqual(await page.getByRole('columnheader').allTextContents(),['','文件夹或文件','AI 文件解读','磁盘占用','操作']);
await page.locator('.file-ai-tip').first().hover();
assert.ok(await page.locator('.file-ai-detail').first().isVisible());
await page.screenshot({path:`${output}/tooltip-preview.png`,fullPage:true});
await page.locator('.file-ai-tip').first().focus();
assert.ok(await page.locator('.file-ai-detail').first().isVisible());
await page.getByRole('button',{name:'对话日志',exact:true}).click();
await page.getByRole('dialog',{name:'模型对话日志'}).waitFor();
await page.locator('.log-record summary').first().click();
await page.getByRole('heading',{name:'System · 提示词'}).waitFor();
await page.screenshot({path:`${output}/conversation-log-preview.png`,fullPage:true});
await page.getByRole('button',{name:'清空日志',exact:true}).click();
await page.locator('.log-empty').waitFor();
await page.getByRole('button',{name:'关闭',exact:true}).click();
const calls=await page.evaluate(()=>window.aiCalls.filter(c=>c.command==='analyze_ai_files'));
assert.ok(calls.every(c=>c.args.files.every(f=>typeof f.path==='string')));assert.ok(calls.every(c=>c.args.files.length<=5));
const count = calls.length;
await page.getByRole('button',{name:'重新分析',exact:true}).click();
await page.getByRole('button',{name:'大文件排行',exact:true}).waitFor();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(()=>window.aiCalls.filter(c=>c.command==='analyze_ai_files').length),count);
await page.locator('.scan-ai-panel').scrollIntoViewIfNeeded();
await page.screenshot({path:`${output}/analysis-preview.png`,fullPage:true});
await page.getByRole('button',{name:'管理模型',exact:true}).click();
await page.getByRole('button',{name:'停用 AI',exact:true}).click();
await page.getByRole('button',{name:'空间地图',exact:true}).click();
assert.ok(await page.getByRole('button',{name:'等待模型配置',exact:true}).isDisabled());
assert.equal(await page.locator('.file-ai-tip').count(),0);
await page.getByRole('button',{name:'配置 AI',exact:true}).click();
await page.getByRole('button',{name:'在线大模型'}).click();
await page.getByPlaceholder('填写服务中已安装或可用的模型 ID').fill('cloud-test');
await page.locator('input[type=url]').fill('http://example.com/v1');
assert.ok(await page.getByRole('button',{name:'检测并启用',exact:true}).isDisabled());
await page.locator('input[type=url]').fill('https://example.com/v1');
await page.evaluate(()=>window.aiFail=true);
await page.getByRole('button',{name:'检测并启用',exact:true}).click();
await page.getByRole('alert').filter({hasText:'401'}).waitFor();
assert.deepEqual(errors,[]);
await page.setViewportSize({width:1000,height:800});
await page.screenshot({path:`${output}/compact-preview.png`,fullPage:true});
console.log('Passed UI: home entry, provider switching, download/cancel/retry states, validated connection, streaming auto-analysis before scan completion, partial retry, session cache reuse, local IPC metadata (HTTP path privacy covered by Rust), hover/focus tips, reordered columns, conversation log viewing/clearing, disable/re-enable gating, failure state, compact layout.');
await browser.close();
