import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({channel:'chrome',headless:true});
const page = await browser.newPage({viewport:{width:1400,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try {
await page.addInitScript(()=>{
window.calls=[];window.failPath='/Users/demo/B.zip';window.resolveAdvice=null;
const file=(name,size)=>({name,path:'/Users/demo/'+name,allocated_size:size,logical_size:size,file_count:1,directory_count:0,is_dir:false,is_package:false,is_cloud_placeholder:false});
const files=[file('Docker.raw',3e9),file('B.zip',2e9),file('长文件名-资料归档.zip',1e9)];
window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async(command,args)=>{
if(command==='get_ai_config'||command==='test_and_save_ai')return {provider:'local',endpoint:'http://127.0.0.1:1234/v1',model:'test',api_key:'',enabled:true,share_paths:false};
if(command==='get_disk_info')return {total_bytes:1e12,used_bytes:5e11,available_bytes:5e11,usage_percent:50};
if(command==='analyze_space_map'){const {demoSpaceMapResult}=await import('/src/lib/demoData.ts');return {...demoSpaceMapResult,root_path:'/Users/demo',entries:files,allocated_size:6e9,logical_size:6e9,file_count:3};}
if(command==='get_space_map_progress')return {entries:[],is_scanning:false};
if(command==='analyze_ai_files'){await new Promise(resolve=>window.resolveAdvice=resolve);return args.files.map(f=>({id:f.id,kind:f.name==='Docker.raw'?'虚拟磁盘':'压缩归档',reason:f.name==='Docker.raw'?'用于容器和镜像存储':'项目交付资料'}));}
if(command==='trash_space_map_entry'){window.calls.push(args);if(args.path===window.failPath)throw Error('Permission denied (os error 13)');return;}
if(command==='open_in_finder'){window.revealed=args.path;return;}
throw Error('Unexpected '+command);
}};
});
await page.goto('http://127.0.0.1:1420');
await page.getByRole('button',{name:'空间地图',exact:true}).click();
await page.getByRole('button',{name:'大文件排行',exact:true}).click();
const search=page.getByRole('searchbox',{name:'筛选文件名称、路径或 AI 解读'});
await search.fill('容器');
await page.getByText('没有符合搜索条件的项目',{exact:true}).waitFor();
await page.waitForFunction(()=>!!window.resolveAdvice);await page.evaluate(()=>window.resolveAdvice());
await page.getByRole('button',{name:'查看文件 Docker.raw',exact:true}).waitFor();
assert.equal(await page.locator('.directory-row:not(.table-head)').count(),1);
await search.fill('虚拟磁盘');assert.equal(await page.locator('.directory-row:not(.table-head)').count(),1);
await search.fill('DOCKER.RAW');assert.equal(await page.locator('.directory-row:not(.table-head)').count(),1);
await search.fill('/Users/demo');assert.equal(await page.locator('.directory-row:not(.table-head)').count(),3);
await search.fill('');
await page.getByRole('button',{name:'查看文件 Docker.raw',exact:true}).click();
await page.getByRole('checkbox',{name:'选择 Docker.raw',exact:true}).check();
assert.ok(await page.getByRole('checkbox',{name:'选择当前显示的文件'}).evaluate(el=>el.indeterminate));
await page.getByRole('checkbox',{name:'选择 B.zip',exact:true}).check();
await page.getByRole('button',{name:'移入废纸篓',exact:true}).click();
await page.getByRole('dialog').waitFor();
assert.equal(await page.locator('.trash-targets li').count(),2);
assert.equal(await page.evaluate(()=>window.calls.length),0);
await page.getByRole('button',{name:'取消',exact:true}).click();
assert.equal(await page.locator('.directory-row input:checked').count(),2);
await mkdir('docs/space-map',{recursive:true});
await page.locator('.directory-section').screenshot({path:'docs/space-map/actions-preview.png'});
await page.getByRole('button',{name:'移入废纸篓',exact:true}).click();
await page.getByRole('button',{name:'确认移入废纸篓',exact:true}).click();
await page.getByText('1 项暂未能移入废纸篓',{exact:true}).waitFor();
assert.equal(await page.locator('.directory-row:not(.table-head)').count(),2);
assert.equal(await page.getByRole('checkbox',{name:'选择 B.zip',exact:true}).isChecked(),true);
assert.equal(await page.locator('.selected-file').count(),0);
assert.doesNotMatch(await page.locator('.directory-section').innerText(),/Permission denied|os error/);
await page.evaluate(()=>window.failPath='');
await page.getByRole('button',{name:'移入废纸篓',exact:true}).click();await page.getByRole('button',{name:'确认移入废纸篓',exact:true}).click();
await page.waitForFunction(()=>document.querySelectorAll('.directory-row:not(.table-head)').length===1);
await page.getByRole('checkbox',{name:'选择当前显示的文件'}).check();
await search.fill('不存在');assert.equal(await page.locator('.batch-toolbar').count(),0);
await search.fill('');
for(const theme of ['pet','nature','classic']){
 await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
 await page.getByRole('button',{name:'查看文件 长文件名-资料归档.zip',exact:true}).click();
 const colors=await page.locator('.mode-button').evaluateAll(els=>els.map(e=>getComputedStyle(e).backgroundColor));assert.notEqual(colors[0],colors[1]);
 await page.locator('.directory-section').screenshot({path:`docs/space-map/${theme}-preview.png`});
}
await page.setViewportSize({width:1000,height:800});
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.locator('.directory-section').screenshot({path:'docs/space-map/compact-preview.png'});
// Rescan with >200 rows: select-all must never silently select hidden rows.
await page.evaluate(()=>{
 const previous=window.__TAURI_INTERNALS__.invoke;
 window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
  if(command==='analyze_space_map'){
   const {demoSpaceMapResult}=await import('/src/lib/demoData.ts');
   const entries=Array.from({length:205},(_,i)=>({name:`fixture-${i}.zip`,path:`/Users/demo/fixture-${i}.zip`,allocated_size:2e8,logical_size:2e8,file_count:1,directory_count:0,is_dir:false,is_package:false,is_cloud_placeholder:false}));
   return {...demoSpaceMapResult,root_path:'/Users/demo',entries,allocated_size:41e9,logical_size:41e9,file_count:205};
  }
  if(command==='analyze_ai_files')return args.files.map(f=>({id:f.id,kind:'压缩归档',reason:'测试资料'}));
  return previous(command,args);
 };
});
await page.getByRole('button',{name:'重新分析',exact:true}).click();
await page.getByRole('checkbox',{name:'选择当前显示的文件'}).check();
assert.equal(await page.locator('.directory-row:not(.table-head)').count(),200);
await page.getByRole('button',{name:'移入废纸篓',exact:true}).click();
assert.equal(await page.locator('.trash-targets li').count(),200);
await page.getByRole('button',{name:'取消',exact:true}).click();
await page.getByRole('button',{name:'当前目录',exact:true}).click();
await page.getByRole('button',{name:'大文件排行',exact:true}).click();
assert.equal(await page.locator('.batch-toolbar').count(),0);
await search.fill('fixture-204.zip');
assert.equal(await page.locator('.directory-row:not(.table-head)').count(),1);
// Directory targets explain hidden descendants and use the same native boundary.
await page.evaluate(()=>{
 const previous=window.__TAURI_INTERNALS__.invoke;
 window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
  if(command==='analyze_space_map'){
   const {demoSpaceMapResult}=await import('/src/lib/demoData.ts');
   return {...demoSpaceMapResult,root_path:'/Users/demo',entries:[{name:'Archive',path:'/Users/demo/Archive',allocated_size:2e9,logical_size:2e9,file_count:10,directory_count:0,is_dir:true,is_package:false,is_cloud_placeholder:false,children:[]}]};
  }
  return previous(command,args);
 };
});
await page.getByRole('button',{name:'重新分析',exact:true}).click();
await search.fill('');
await page.getByRole('button',{name:'当前目录',exact:true}).click();
await page.getByRole('checkbox',{name:'选择 Archive',exact:true}).check();
await page.getByRole('button',{name:'移入废纸篓',exact:true}).click();
assert.match(await page.locator('#trash-description').innerText(),/包括未显示的小文件/);
await page.getByRole('button',{name:'确认移入废纸篓',exact:true}).click();
await page.waitForFunction(()=>document.querySelectorAll('.directory-row:not(.table-head)').length===0);
assert.equal(await page.evaluate(()=>window.calls.at(-1).path),'/Users/demo/Archive');
assert.deepEqual(errors,[]);
console.log('Passed AI kind/reason live search, name/path search, themes, details, multi-select, select-all, cancellation, sequential partial deletion, retry and compact layout.');
}finally{await browser.close();}
