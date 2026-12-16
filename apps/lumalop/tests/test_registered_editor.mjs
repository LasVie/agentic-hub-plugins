// Drives a fresh Chromium profile against the running instance returned by WorkSwarm.
// An independent client supplies repeatable screen evidence alongside native registration.
import {createRequire} from 'node:module';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const [registry,outDir]=process.argv.slice(2);
const {running,app}=JSON.parse(await readFile(registry,'utf8'));
assert.equal(running.length,1); const {url,app_id:appId,instance_id:instanceId}=running[0];assert.equal(appId,app);assert.equal(new URL(url).hostname,'127.0.0.1');
await mkdir(outDir,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-dev-shm-usage']});
const ctx=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
const page=await ctx.newPage(); const receipts=[],errors=[],warnings=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('response',async r=>{if(new URL(r.url()).pathname==='/api/assist'){try{const body=await r.json(),input=r.request().postDataJSON();if(r.ok())receipts.push({status:r.status(),requestId:body.requestId,sessionId:body.sessionId,choice:body.choice,roleAnswer:body.roleAnswer,edits:body.edits,revision:body.revision,event:input.event,intent:input.intent,evidence:body.evidence,sourceMeasurement:input.evidence?.find(x=>x.id==='luma')?.value});else warnings.push({status:r.status(),error:body.error,event:input.event});}catch{}}});
const sha=b=>createHash('sha256').update(b).digest('hex');
async function exportPng(tag){
 await page.locator('[data-action="export"]').click();
 await page.locator('dialog select').first().selectOption('png');
 const button=page.getByRole('button',{name:'保存图像'});
 const download=page.waitForEvent('download',{timeout:30000});await button.click();const d=await download;
 const path=join(outDir,tag+'.png');await d.saveAs(path);const bytes=await readFile(path);
 return {sha256:sha(bytes),name:d.suggestedFilename(),width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
}
const capture=async name=>page.screenshot({path:join(outDir,name+'.png')});
const report={appId,instanceId,url,client:'WorkSwarm-registered App service, separate Chromium verification surface',receipts,errors,warnings};
let frames=0,recording=true;
try {
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.waitForSelector('#canvas:not([hidden]),canvas',{state:'attached',timeout:15000});
 await page.waitForFunction(()=>document.querySelector('#aiProposal button') || /暂不可用/.test(document.querySelector('#aiMsg')?.textContent||''),{timeout:35000});
 await capture('01-workspace');
 report.initial=await page.locator('#aiMsg').innerText();
 const frameDir=join(outDir,'frames');await mkdir(frameDir,{recursive:true});
 const frameLoop=(async()=>{while(recording && frames<130){try{await page.screenshot({path:join(frameDir,String(frames++).padStart(4,'0')+'.jpg'),type:'jpeg',quality:76});}catch{break;}await new Promise(r=>setTimeout(r,160));}})();
 for(const [tag,utterance] of [['cool','希望背景偏冷，保留皮肤纹理。'],['warm','希望画面更暖，保留脸型和唇色。']]){
   await page.getByLabel("编辑指令", {exact:true}).fill(utterance);
   assert.equal(await page.locator("dialog[open]").count(), 0);
   const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assist' && r.request().postDataJSON()?.event==='ask',{timeout:80000});
   await page.getByRole("button", {name:"发送指令", exact:true}).click();const res=await response;const ai=await res.json();if(!res.ok())throw Error(`${tag} returned ${res.status()} ${ai.error}`);
   await page.getByRole('button',{name:'采用',exact:true}).waitFor();await capture('02-'+tag+'-proposal');
   assert.ok(tag==='cool'? ai.edits.backgroundTemp<0 || ai.edits.temperature<0 : ai.edits.temperature>0 || ai.edits.backgroundTemp>0,'Explicit intent must change the requested temperature axis');
   await page.getByRole('button',{name:'采用',exact:true}).click();
   report[tag]={...await exportPng(tag),requestId:ai.requestId,choice:ai.choice,changes:ai.edits};

 }
 await page.getByRole('tab',{name:'生成',exact:true}).click();await page.getByRole('button',{name:'打开生成工作区'}).click();
 await page.locator('dialog select').first().selectOption('fast');
 const start=page.getByRole('button',{name:'生成独立图层'});
 await page.waitForFunction(()=> Array.from(document.querySelectorAll('dialog button')).some(b=>b.textContent==='生成独立图层'&&!b.disabled),undefined,{timeout:20000});
 await capture('05-generative-dialog');
 const genResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/generator/edit',{timeout:120000});await start.click();const gr=await genResponse;const generated=await gr.json();assert.equal(gr.ok(),true,generated.error);
 const downloadedSha=sha(Buffer.from(generated.image.split(',')[1],'base64'));assert.equal(downloadedSha,generated.sha256);assert.ok(generated.referenceCount>0);
 await page.getByRole('button',{name:'移除生成图层'}).waitFor({timeout:20000});await capture('06-generated-layer');
 report.generation={model:generated.model,referenceCount:generated.referenceCount,elapsed:generated.elapsedSeconds,modelPixelSha256:downloadedSha,export:await exportPng('generated')};
 assert.notEqual(report.generation.export.sha256,report.warm.sha256);
 await page.getByRole('button',{name:'撤销',exact:true}).click();report.undo=await exportPng('restored');
 assert.equal(report.undo.sha256,report.warm.sha256,'Undoing the generated sibling must restore the exact edited pixels');
 report.proactive=[];
 const payloadDir=new URL('../lumalop/assets/',import.meta.url);
 async function proactive(events,perform){
   const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assist' && events.includes(r.request().postDataJSON()?.event),{timeout:35000});
   await perform();const res=await response;const result=await res.json();assert.ok(res.ok(),JSON.stringify(result));
   const data=res.request().postDataJSON();
   assert.ok(result.evidence.length&&result.evidence.every(id=>data.evidence.some(x=>x.id===id)));
   assert.ok(data.candidates.some(c=>c.id===result.choice));assert.ok(result.requestId&&result.sessionId);
   report.proactive.push({event:data.event,requestId:result.requestId,sessionId:result.sessionId,choice:result.choice,edits:result.edits,evidence:result.evidence,measurements:data.evidence.filter(f=>result.evidence.includes(f.id))});
 }
 await proactive(['import','portrait-analysis'],()=>page.locator('#sourceInput').setInputFiles(new URL('afternoon.jpg',payloadDir).pathname));
 await proactive(['reference'],()=>page.locator('#refInput').setInputFiles(new URL('blue-hour.jpg',payloadDir).pathname));
 await page.getByRole('tab',{name:'调色',exact:true}).click();
 await proactive(['style'],()=>page.getByRole('button',{name:'清冷蓝调',exact:true}).click());
 await proactive(['manual-exposure'],()=>page.getByRole('slider',{name:'曝光',exact:true}).press('ArrowRight'));
 assert.equal(new Set(report.proactive.map(v=>v.requestId)).size,4);
 await capture('07-proactive-manual');
 recording=false;await frameLoop;report.frames=frames;await page.setViewportSize({width:390,height:844});await capture('03-narrow');report.narrow=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));
 await page.setViewportSize({width:1728,height:1000});await capture('04-expanded');assert.equal(new Set([report.cool.requestId,report.warm.requestId]).size,2);
 assert.equal(errors.length,0,errors.join('\n'));assert.notEqual(report.cool.sha256,report.warm.sha256,'Two explicitly different looks must export different pixel bytes');
 console.log(JSON.stringify({receipts:receipts.length,errors,warnings,exports:[report.cool,report.warm],narrow:report.narrow}));
} finally {recording=false;await writeFile(join(outDir,'registered-ui.json'),JSON.stringify(report,null,2)); await browser.close();}
