// Run against the active instance registered by WorkSwarm. Each toolbar button uses
// the real project role. A fresh browser profile keeps these checks out of saved photographs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH || '/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package');
const [registry,out]=process.argv.slice(2);
assert.ok(registry && out,'Provide the WorkSwarm registration receipt and a new evidence directory.');
const host=JSON.parse(await readFile(registry,'utf8'));
const instance=host.running.find(r=>r.app_id===host.app && r.state==='running');
assert.ok(instance,'The app must be running in WorkSwarm.');
assert.equal(new URL(instance.url).hostname,'127.0.0.1');
await mkdir(out,{recursive:false});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1500,height:960}});
const report={surface:'WorkSwarm registered app and local project role, tested in a separate Chromium window',
  app:host.app,instance:instance.instance_id,project:host.project,events:[],errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
const modes=['light','match','explore','makeup','detail','review','compose'];
const digest=(data)=>createHash('sha256').update(Buffer.from(data.split(',')[1],'base64')).digest('hex');
async function photo(draft){
  const drawing=await page.evaluate(showDraft=>{
    const c=rawRender(260,showDraft).edited;return {data:c.toDataURL('image/png'),size:[c.width,c.height],crop:E.book.state.crop};
  },draft);
  return {size:drawing.size,sha256:digest(drawing.data),crop:drawing.crop};
}
try {
  // Use the product's saved quiet preference to isolate each explicit live request.
  await page.addInitScript(()=>localStorage.setItem('lumalop-quiet','true'));
  await page.goto(instance.url);
  await page.waitForFunction(()=>window.LumaInsights && typeof E!=='undefined' && E.analysis.faces?.length && !document.querySelector('[data-insight="makeup"]')?.disabled);
  const original=await photo(false);
  for(const mode of modes){
    const event='insight-'+mode;
    const action=page.locator('#photoInsights [data-insight="'+mode+'"]');
    assert.ok(await action.isEnabled(),mode+' should be enabled for the sample portrait');
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assist' && r.request().postDataJSON()?.event===event && r.status()!==429,{timeout:100000});
    await action.click();
    const r=await response,payload=r.request().postDataJSON(),receipt=await r.json();
    if(!r.ok()) await writeFile(join(out,'failed-'+mode+'.json'),JSON.stringify({payload,receipt,status:r.status()},null,2));
    assert.ok(r.ok(),mode+' role failed '+JSON.stringify(receipt));
    assert.ok(receipt.requestId && receipt.sessionId && receipt.modelId && receipt.roleAnswer);
    assert.equal(receipt.revision,payload.revision);assert.equal(receipt.turnId,payload.turnId);
    const candidate=payload.candidates.find(c=>c.id===receipt.choice);
    assert.ok(candidate,'The role must select a currently eligible proposal.');
    assert.deepEqual(receipt.edits,candidate.edits);assert.equal(receipt.framing||'',candidate.framing||'');
    assert.ok(receipt.evidence.length && receipt.evidence.every(id=>candidate.evidence.includes(id)&&payload.evidence.some(f=>f.id===id)));
    await page.waitForFunction(id=>E.lastReceipt?.requestId===id && (E.draft?.id===E.lastReceipt.choice || E.lastReceipt.choice==="qualityKeep" && !E.draft),receipt.requestId);
    const proposed=await photo(true);
    if(receipt.choice==="qualityKeep") {
      assert.equal(mode,"review");assert.equal(proposed.sha256,original.sha256);
      assert.equal(await page.getByRole("button",{name:"采用",exact:true}).count(),0);
    } else assert.notEqual(proposed.sha256,original.sha256,mode+' must change the actual framed pixels');
    if(mode==="review") assert(receipt.reviewFocus?.requestId && receipt.reviewFocus.requestId!==receipt.requestId);
    const image=page.locator('#aiProposal .chat-preview .proposal-result');
    await image.waitFor();
    const thumbnail=await image.evaluate(async img=>{await img.decode();return {w:img.naturalWidth,h:img.naturalHeight,data:img.src};});
    assert.ok(thumbnail.w>0 && thumbnail.h>0 && thumbnail.data.startsWith('data:image/'));
    await page.getByRole('button',{name:'依据与对照',exact:true}).click();
    const variants=await page.locator('#chatEvidence .variant img').evaluateAll(rows=>Promise.all(rows.map(async img=>{
      await img.decode();return {label:img.alt,data:img.src,w:img.naturalWidth,h:img.naturalHeight};
    })));
    assert.equal(variants.length,Math.min(4,payload.candidates.length));
    assert.ok(variants.every(v=>v.w>0 && v.data.startsWith('data:image/')));
    const facts=payload.evidence.filter(f=>receipt.evidence.includes(f.id));
    const row={mode,request:receipt.requestId,session:receipt.sessionId,model:receipt.modelId,answer:receipt.roleAnswer,
      factIds:receipt.evidence,measurements:facts,choice:receipt.choice,edits:receipt.edits,crop:receipt.framing||'',
      proposed,thumbnails:variants.map(v=>({label:v.label,sha256:digest(v.data),width:v.w,height:v.h})),cardSha256:digest(thumbnail.data)};
    report.events.push(row);
    if(mode==='explore'){
      assert.equal(new Set(row.thumbnails.map(v=>v.sha256)).size,3);
      await page.screenshot({path:join(out,'explore-options.png')});
    }
    if(mode==='compose'){
      assert.ok(candidate.framing && candidate.framing!==original.crop);
      await page.getByRole('button',{name:'采用',exact:true}).click();
      row.accepted=await photo(false);assert.equal(row.accepted.crop,candidate.framing);
      assert.equal(row.accepted.sha256,proposed.sha256);
      await page.screenshot({path:join(out,'accepted-framing.png')});
      await page.getByRole('button',{name:'撤销',exact:true}).click();
      row.afterUndo=await photo(false);assert.deepEqual(row.afterUndo,original);
    }else{
      await page.getByRole('button',{name:'略过',exact:true}).click();
      assert.deepEqual(await photo(false),original);
    }
    console.log(mode,receipt.requestId,receipt.choice);
  }
  assert.equal(new Set(report.events.map(row=>row.request)).size,modes.length);
  assert.deepEqual(report.errors,[]);report.passed=true;
}finally{
  await writeFile(join(out,'registered-insights.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
