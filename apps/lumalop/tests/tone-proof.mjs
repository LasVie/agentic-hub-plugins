// Exercise real photographic samples, exact candidate pixels and the real denied role path.
// Installed role acceptance is exercised by the separate registered LumaLop workflow.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const payload=process.env.LUMALOP_PAYLOAD || path.join(app,"lumalop");
const out=process.argv[2];
assert.ok(out,"Supply a new evidence directory.");
await mkdir(out,{recursive:false});
const boot="import sys;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'toneproof'},'test');print(s.server_port,flush=True);s.serve_forever()";
const server=spawn("python3",["-B","-c",boot,path.join(payload,"scripts")]);
let browser;
const report={passed:false,surface:"Local App service, real photograph pixels, role route unavailable by design.",checks:[],errors:[]};
try {
  const port=await Promise.race([once(server.stdout,"data").then(a=>a[0].toString().trim()),once(server,"exit").then(()=>{throw Error("Local server exited");})]);
  browser=await chromium.launch({channel:"chrome",headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:"reduce"});
  page.on("pageerror",e=>report.errors.push(e.message));
  const calls=[];
  page.on("request",r=>{if (new URL(r.url()).pathname==="/api/assist") calls.push(r.postDataJSON());});
  await page.addInitScript(()=>localStorage.setItem("lumalop-quiet","true"));
  await page.goto("http://127.0.0.1:"+port);
  await page.waitForFunction(()=>document.querySelectorAll("#toneProof [data-patch]").length===3 && E.analysis.faces?.length);
  await page.locator(".tone-chip").first().click();
  await page.waitForFunction(()=>$("proofRegion").textContent==="光阶取样");
  const measurements=await page.evaluate(()=>{
    const data=[];
    const luminance=(canvas,index)=>{
      const col=index%6,row=Math.floor(index/6);
      const x=Math.floor(canvas.width*col/6),y=Math.floor(canvas.height*row/4);
      const w=Math.floor(canvas.width*(col+1)/6)-x,h=Math.floor(canvas.height*(row+1)/4)-y;
      const pixels=canvas.getContext("2d").getImageData(x,y,w,h).data;
      let total=0,n=0;
      for(let j=0;j<pixels.length;j+=4) if(pixels[j+3]>=128) {
        total+=.2126*pixels[j]+.7152*pixels[j+1]+.0722*pixels[j+2];n++;
      }
      return Math.round(total/n*10)/10;
    };
    const committed=rawRender(190,false).edited;
    for(const chip of document.querySelectorAll(".tone-chip")) {
      const index=Number(chip.dataset.patch);
      const actual=luminance(committed,index);
      for(const direction of ["lift","lower"]) {
        const ctx=LumaAI.context("insight-tone-"+index+"-"+direction);
        const candidates=ctx.candidates.map(c=>{
          const after=luminance(LumaInsights.renderCandidate(c,190),index);
          const recorded=ctx.evidence.filter(v=>c.evidence.includes(v.id));
          return {id:c.id,after,matching:recorded.some(f=>f.id==="toneBefore"&&f.value===actual)
            &&recorded.some(f=>f.id.startsWith("toneAfter")&&f.value===after)};
        });
        data.push({index,direction,actual,candidates});
      }
    }
    return data;
  });
  for(const row of measurements) {
    assert.ok(row.candidates.length>0);
    for(const op of row.candidates){
      assert.ok(op.matching);
      assert.ok((op.after-row.actual)*(row.direction==="lift"?1:-1)>=.59);
    }
  }
  report.samples=measurements;
  assert.equal(calls.length,0,"browsing must not spend a model call");
  report.checks.push("All six tonal-direction choices compare actual framed patch luminance; browsing sends zero requests.");
  await page.locator("#toneProof").screenshot({path:path.join(out,"tone-contact-sheet.png")});
  const failed=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" && r.status()!==429);
  await page.getByRole("button",{name:"提亮试片",exact:true}).click();
  const failure=await failed;
  assert.equal(failure.ok(),false);
  await page.waitForFunction(()=>$("chatRetry").hidden===false&&E.draft===null&&$("aiStatus").textContent.includes("重试"));
  report.failedCall={status:failure.status(),event:failure.request().postDataJSON().event,detail:await failure.json()};
  const unavailable=await page.evaluate(()=>{
    const original=D.copy(E.book.state), index=Number(document.querySelector(".tone-chip").dataset.patch);
    const full=[];
    for (let y=0;y<1.05;y+=.1) full.push({kind:"protect",r:.25,erase:false,feather:0,pts:[[0,y],[1,y]]});
    E.book.state.strokes=full;
    const protectedCount=LumaAI.context("insight-tone-"+index+"-lift").candidates.length;
    E.book.state=D.copy(original);
    const read=(c)=>{LumaToneProof.read(c);return [...document.querySelectorAll(".tone-chip")].map(b=>b.getAttribute("aria-label"));};
    const small=D.create(60,40);
    const empty=read(small);
    D.ctx(small).fillStyle="rgb(100,100,100)";D.ctx(small).fillRect(0,0,60,40);
    const uniform=read(small);
    LumaToneProof.read(rawRender(190,false).edited);
    return {protectedCount,empty,uniform};
  });
  assert.equal(unavailable.protectedCount,0);
  assert.deepEqual(unavailable.empty,[]);
  assert.equal(unavailable.uniform.length,1);assert.match(unavailable.uniform[0],/均匀光区.+100/);
  report.unavailable=unavailable;
  report.checks.push("Protected cells reject invisible changes; transparent cells do not qualify; uniform frames yield one truthful sample.");
  // A selection change may precede the queued model request. The earlier one must stop cleanly.
  const prior=calls.length;
  await page.evaluate(()=>{
    document.querySelector(".tone-action").click();
    const next=[...document.querySelectorAll(".tone-chip")].find(b=>b.getAttribute("aria-pressed")==="false");
    next.click();
  });
  await page.waitForTimeout(160);
  assert.equal(calls.length,prior);
  assert.equal(await page.locator("#chatCancel").isVisible(),false);
  report.checks.push("A new patch releases a stale queued request; the unavailable role offers retry and creates no preview.");
  const afterUndo=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" && r.status()!==429);
  const exact=await page.evaluate(async()=>{
    const chosen=document.querySelector(".tone-chip").dataset.patch;
    E.book.state.params.exposure=.15;commit("曝光试片","manual-exposure");
    historyMove(-1);
    await new Promise(resolve=>requestAnimationFrame(resolve));
    document.querySelector(".tone-chip").click();
    document.querySelector(".tone-action").click();
    return {chosen,selected:document.querySelector('.tone-chip[aria-pressed="true"]').dataset.patch,revision:E.book.revision};
  });
  const afterUndoRequest=(await afterUndo).request().postDataJSON();
  assert.equal(exact.selected,exact.chosen);
  assert.equal(afterUndoRequest.event,"insight-tone-"+exact.chosen+"-lift");
  assert.equal(afterUndoRequest.revision,exact.revision);
  report.immediateAfterUndo={...exact,event:afterUndoRequest.event,turn:afterUndoRequest.turnId};
  report.checks.push("The first painted frame after undo accepts the pictured sample and submits the actual tone request with the new revision.");
  const layouts=[];
  for(const [width,height] of [[1440,900],[1280,670],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(120);
    const frame=await page.evaluate(()=>Object.fromEntries(["toneProof","chatInput","chatSend"].map(id=>{
      const b=$(id).getBoundingClientRect();return [id,{x:b.x,y:b.y,w:b.width,h:b.height,bottom:b.bottom}];
    })));
    for(const rect of Object.values(frame)) assert.ok(rect.w>0 && rect.h>0 && rect.y>=0 && rect.bottom<=height,JSON.stringify({width,height,frame}));
    assert.ok(await page.locator(".tone-chip").evaluateAll(items=>items.every(b=>{
      const card=b.getBoundingClientRect(),caption=b.querySelector(".tone-caption").getBoundingClientRect();
      return caption.width>0 && caption.right<=card.right+1;
    })),"Each sample label should fit its button.");
    layouts.push({width,height,frame});
  }
  report.layouts=layouts;
  await page.setViewportSize({width:1440,height:900});
  const previous=await page.evaluate(()=>E.book.id);
  await page.locator("#sourceInput").setInputFiles(path.join(payload,"assets","blue-hour.jpg"));
  await page.waitForFunction(old=>E.book.id!==old && src()?.name==="blue-hour.jpg"
    && document.querySelector(".tone-chip") && !document.querySelector("#toneProof").hidden,previous);
  await page.waitForFunction(()=>document.querySelector(".tone-chip")?.getAttribute("aria-label")
    && LumaAI.context("insight-tone-"+document.querySelector(".tone-chip").dataset.patch+"-lift").candidates
      .some(v=>v.id.startsWith("tone")));
  report.landscape=await page.locator(".tone-chip").evaluateAll(rows=>rows.map(row=>row.getAttribute("aria-label")));
  assert.ok(report.landscape.length>=2);
  const photographCount=await page.evaluate(()=>LumaChat.history().length);
  assert.equal(photographCount,0,"Old photographic instructions should not carry across import.");
  assert.equal(calls.length,prior+1);
  report.checks.push("Importing a second real landscape with the normal file picker rebuilds the sampled regions and clears the earlier portrait conversation.");
  assert.deepEqual(report.errors,[]);
  report.passed=true;
  console.log("Tonal proof measurements, protections, actual denial, stale selection, and three viewport sizes passed.");
} finally {
  await writeFile(path.join(out,"tone-proof.json"),JSON.stringify(report,null,2)+"\n");
  await browser?.close();
  server.kill();
}
