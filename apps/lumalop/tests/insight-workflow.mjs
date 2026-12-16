// Exercises real source/ZIP pixels and native Vision, with the model route deliberately closed.
// For WorkSwarm's live role and acceptance receipts see the separate registered workflow.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const out=process.argv[2], payload=process.env.LUMALOP_PAYLOAD || path.join(root,"lumalop");
assert.ok(out,"Pass a new local evidence directory.");
await fs.mkdir(out,{recursive:false});
const script="import sys;sys.dont_write_bytecode=True;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'insights'},'test');print(s.server_port,flush=True);s.serve_forever()";
const server=spawn("python3",["-B","-c",script,path.join(payload,"scripts")],{stdio:["ignore","pipe","pipe"]});
let browser;
const report={surface:"Isolated local server, actual app code and photo pixels; no model connected",errors:[]};
try {
  const url="http://127.0.0.1:"+(await Promise.race([once(server.stdout,"data").then(a=>a[0].toString().trim()),once(server,"exit").then(()=>{throw Error("Local server exited");})]));
  browser=await chromium.launch({channel:"chrome",headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on("pageerror",err=>report.errors.push(err.message));
  await page.goto(url);
  await page.waitForFunction(()=>window.LumaInsights && typeof E!=="undefined" && E.analysis.faces?.length && document.querySelector("[data-insight='look-film']"));
  report.outputs=await page.evaluate(async()=>{
    E.quiet=true; LumaAI.cancel(); E.draft=null;
    const book=E.book, original=D.copy(book.state);
    const pixel=(c)=>D.ctx(c).getImageData(0,0,c.width,c.height).data;
    const diff=(a,b)=>{
      if(a.width!==b.width||a.height!==b.height)return a.width*a.height;
      const x=pixel(a), y=pixel(b);let n=0;
      for(let i=0;i<x.length;i+=4)if(x[i]!==y[i]||x[i+1]!==y[i+1]||x[i+2]!==y[i+2])n++;
      return n;
    };
    const show=(c)=>{const prior=E.draft;try{E.draft=c;return rawRender(190,true).edited;}finally{E.draft=prior;}};
    const base=rawRender(190,false).edited, results={};
    for(const key of ["explore","look-film","light","match","makeup","compose","detail","review"]){
      const ctx=LumaAI.context("insight-"+key);
      results[key]=ctx.candidates.map(c=>{
        const output=show(c);
        return {id:c.id,framing:c.framing || null, size:[output.width,output.height],changed:diff(base,output),
          reason:c.reason, allGrounded:c.evidence.every(id=>ctx.evidence.some(f=>f.id===id))};
      });
    }
    const creative=LumaAI.context("insight-explore").candidates.map(show);
    const pairwise=creative.map((v,i)=>i?diff(v,creative[i-1]):diff(v,creative[creative.length-1]));
    const crops=LumaAI.context("insight-compose").candidates.filter(c=>c.framing);
    if(crops.length){LumaInsights.applyFraming(crops[0]);book.push("构图测试");}
    const withCrop=book.state.crop;
    // Restore both the explicit crop and the manually selected makeup shade through the real project serializer.
    book.state.params.makeupShade=-76;book.state.params.lip=42;
    const restored=await D.Book.open(book.serialize());
    const cropped=[withCrop,restored.state.crop],shade=restored.state.params.makeupShade;
    book.state=D.copy(original);
    const source=D.resized(src().img,230);
    const regions=E.analysis.faces;
    book.state.params.lip=65;
    book.state.params.makeupShade=80;
    const paletteAdjustment=LumaAI.context("manual-makeupShade").candidates.find(option=>option.id==="fineControl");
    if(paletteAdjustment) LumaAI.preview(paletteAdjustment);
    const paletteCue={region:paletteAdjustment?.region,target:document.querySelector("#regionCue").dataset.target};
    E.draft=null; book.state=D.copy(original);
    const shadeBackends={};
    for(const cpu of [false,true]){
      const testPalette=v=>{
        const canvas=D.create(source.width,source.height);
        const rr=LumaEngine.renderTo(canvas,source,{makeupShade:v,lip:70,blush:45},{faces:regions,forceCpu:cpu});
        return {canvas,backend:rr.backend};
      };
      const coral=testPalette(85), plum=testPalette(-85), legacy=testPalette(0);
      const face=regions[0].bbox;
      const x=pixel(coral.canvas), y=pixel(plum.canvas);let inside=0,outside=0;
      for(let i=0;i<x.length;i+=4) {
        if(x[i]===y[i]&&x[i+1]===y[i+1]&&x[i+2]===y[i+2])continue;
        const u=i/4%coral.canvas.width/coral.canvas.width,v=Math.floor(i/4/coral.canvas.width)/coral.canvas.height;
        if(u>face.x-.025&&u<face.x+face.w+.025&&v>face.y-.025&&v<face.y+face.h+.025)inside++;else outside++;
      }
      shadeBackends[cpu?"cpu":"default"]={backend:coral.backend,inside,outside,legacyChanged:diff(coral.canvas,legacy.canvas)};
    }
    const refs=book.state.refs.filter(r=>r.weight>0);
    const ref=refs[0];
    const coefficient=LumaInsights.referenceMix([{...ref,weight:25}],"light","luma",10);
    const exact25=[coefficient.target, 10+.25*(book.library.get(ref.id).metrics.luma-10)];
    book.state.refs=[];
    const noRef=LumaAI.context("insight-match").candidates.length;
    book.state.protectFace=true;
    const lockedFace=LumaAI.context("insight-makeup").candidates.length;
    const saved=E.analysis;
    E.analysis={faces:[{bbox:{x:.001,y:.001,w:.998,h:.998}}]};
    const edgeCrops=LumaAI.context("insight-compose").candidates.map(c=>c.framing).filter(Boolean);
    E.analysis=saved;
    book.state=D.copy(original);
    book.state.params.blush=0;book.state.intent="暖色妆容";
    const instructed=LumaAI.context("ask","请只试冷莓色口红").candidates.map(c=>c.edits);
    book.state.params.blush=45;
    const preservedCheeks=LumaAI.context("ask","请只试冷莓色口红").candidates.map(c=>c.edits);
    book.state=D.copy(original);
    const strokes=[];
    for(let v=0;v<=1.001;v+=.1) strokes.push({kind:"protect",r:.24,erase:false,feather:0,pts:[[0,v],[1,v]]});
    book.state.strokes=strokes;
    const protectedLooks=LumaAI.context("insight-explore").candidates.length;
    book.push("保护全图");LumaInsights.refresh();
    await new Promise(r=>setTimeout(r,550));
    const hiddenProofs=document.querySelectorAll(".proof-look:disabled").length;
    book.state=D.copy(original);
    book.push("还原试片");LumaInsights.refresh(); await new Promise(r=>setTimeout(r,550));
    const swatches={};
    for (const [k,col] of [["neutral","rgb(110,110,110)"],["clipped","rgb(255,255,255)"]]) {
      const canvas=D.create(80,80),g=D.ctx(canvas);g.fillStyle=col;g.fillRect(0,0,80,80);
      const metrics=D.measure(canvas), evidence=[];
      const opts=LumaInsights.extend("insight-light",{nowCanvas:canvas,now:metrics,raw:metrics,add:(id,l,value)=>{evidence.push([id,value]);return id;},currentParams:{}});
      swatches[k]={evidence,edits:opts.map(o=>o.edits)};
    }
    return {results,pairwise,cropped,shade,paletteCue,shadeBackends,exact25,noRef,lockedFace,edgeCrops,protectedLooks,hiddenProofs,instructed,preservedCheeks,swatches};
  });
  const o=report.outputs;
  assert.equal(o.results.explore.length,3);assert.equal(o.results["look-film"].length,1);
  assert.ok(o.pairwise.every(n=>n>100));
  for(const [k,rows] of Object.entries(o.results)){
    assert.ok(rows.length>0,"No options: "+k);
    assert.ok(rows.every(v=>v.changed>0&&v.allGrounded),"Invalid pixels or evidence: "+k);
  }
  assert.ok(o.results.compose.some(c=>c.framing));
  assert.equal(o.cropped[0],o.cropped[1]); assert.equal(o.shade,-76);
  assert.deepEqual(o.paletteCue,{region:"face 选中人物",target:"face"});
  for(const b of Object.values(o.shadeBackends)){assert.ok(b.inside>10);assert.equal(b.outside,0);assert.ok(b.legacyChanged>10);}
  assert.equal(o.shadeBackends.cpu.backend,"canvas-cpu");
  assert.ok(Math.abs(o.exact25[0]-o.exact25[1])<.001);
  assert.equal(o.noRef,0);assert.equal(o.lockedFace,0);assert.deepEqual(o.edgeCrops,[]);assert.equal(o.protectedLooks,0);
  assert.equal(o.hiddenProofs,3);
  assert.ok(o.instructed.length && o.instructed.every(r=>r.makeupShade<0 && r.lip>0 && !("blush" in r)));
  assert.ok(o.preservedCheeks.length && o.preservedCheeks.every(r=>r.lip>0 && !("blush" in r) && !("makeupShade" in r)));
  assert.ok(o.swatches.clipped.evidence.some(([k,v])=>k==="highBand"&&v===100));
  assert.ok(o.swatches.neutral.evidence.some(([k,v])=>k==="lightSides"&&v===0));
  assert.ok(o.swatches.neutral.evidence.some(([k,v])=>k==="lightPeakZone" && v==="无明显亮区"));
  assert.deepEqual(report.errors,[]);
  await page.locator("#photoInsights").screenshot({path:path.join(out,"insight-panel.png")});
  report.passed=true;
  console.log("All image insight checks passed.");
}finally{
  await fs.writeFile(path.join(out,"insight-results.json"),JSON.stringify(report,null,2));
  await browser?.close(); server.kill();
}
