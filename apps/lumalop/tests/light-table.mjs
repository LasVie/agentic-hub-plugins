// Run against the App's own HTTP service. Use --role only for a registered local role.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdir, writeFile} from "node:fs/promises";
import {join} from "node:path";

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [url,out,mode] = process.argv.slice(2);
assert.equal(new URL(url).hostname,"127.0.0.1");
await mkdir(out,{recursive:true});
const browser = await chromium.launch({channel:"chrome", headless:true});
const page = await browser.newPage({viewport:{width:1728,height:960},deviceScaleFactor:1});
const errors = [];
page.on("pageerror", e => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem("lumalop-quiet","true"));
const report = {url, layouts:[], errors, assistantRequests:0};
page.on("request",request => {
  if (new URL(request.url()).pathname === "/api/assist") report.assistantRequests++;
});
try {
  await page.goto(url);
  await page.waitForFunction(() => window.LumaLightTable && E.book?.state.refs.length === 2 && $("preview").width > 300);
  await page.locator("#intro").waitFor({state:"hidden"});
  await page.waitForFunction(() => !document.fonts || document.fonts.status === "loaded");
  for (const [width,height] of [[1728,960],[1440,850],[1280,720],[900,760],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(250);
    const layout = await page.evaluate(() => {
      const bounds = id => {
        const {top,bottom,left,right,width,height}=$(id).getBoundingClientRect();
        return {top,bottom,left,right,width,height};
      };
      return {w:innerWidth,h:innerHeight,prompt:bounds("chatInput"),canvas:bounds("stage"),
        tone:bounds("toneProof"), horizontal:document.documentElement.scrollWidth,
        animations:document.getAnimations().filter(a=>a.playState==="running").map(a=>a.animationName)};
    });
    report.layouts.push(layout);
    assert.ok(layout.prompt.top >= 0 && layout.prompt.bottom <= height && layout.prompt.width > 130, JSON.stringify(layout));
    assert.ok(layout.canvas.width >= 180 && layout.canvas.height >= 85 && layout.horizontal <= width+1);
    assert.ok(layout.animations.includes("film-rabbit-peek"));
    await page.screenshot({path:join(out,"workspace-"+width+".png")});
  }
  await page.setViewportSize({width:1440,height:850});
  const settledPhoto = () => page.waitForFunction(() => !E.paintFrame &&
    $("preview").width === Math.min(src().img.naturalWidth, 1600, Math.max(540, $("stage").clientWidth)));
  await settledPhoto();
  const baseline = await page.evaluate(() => ({project:E.book.id,history:E.book.at, pixels:$("preview").toDataURL(), refs:JSON.stringify(E.book.state.refs)}));
  await page.locator("#referenceView").click();
  const read = () => page.evaluate(() => ({
    ref:$("referenceChoice").value, measured:$("referenceValues").value,
    expected:E.book.library.get($("referenceChoice").value).metrics.rgb.join(" / "),
    current:$("currentRGB").textContent,
    preview:D.measure($("preview")).rgb.join(" / "), title:$("referenceImage").alt,
    left:$("stage").getBoundingClientRect().right, right:$("referenceMonitor").getBoundingClientRect().left
  }));
  const first = await read();
  assert.equal(first.measured,first.expected);
  assert.ok(first.current.endsWith(first.preview) && Math.abs(first.left-first.right)<3);
  const exposure = page.locator('[data-parameter="exposure"] input');
  await exposure.fill("0.75");
  await page.waitForFunction(initial => {
    const actual = D.measure($("preview")).rgb.join(" / ");
    return actual !== initial && $("currentRGB").textContent.endsWith(actual);
  },first.preview);
  const edited = await read();
  await page.locator("#undo").click();
  await page.waitForFunction(original => $("currentRGB").textContent.endsWith(original),first.preview);
  const undone = await read();
  report.currentRGB = {original:first.current,edited:edited.current,undone:undone.current};
  await page.locator("#referenceChoice").selectOption({index:1});
  const second = await read();
  assert.equal(second.measured,second.expected);
  assert.notEqual(first.measured,second.measured);
  report.references=[first,second];
  await page.screenshot({path:join(out,"reference-view.png")});
  if (mode === "--role") {
    const receipt = page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" && r.request().postDataJSON()?.event==="insight-refmeter" && r.ok(),{timeout:120000});
    await page.locator("#compareMeter").click();
    const response = await receipt, input=response.request().postDataJSON(), reply=await response.json();
    assert.ok(reply.requestId && reply.sessionId && input.candidates.some(c=>c.id===reply.choice && c.evidence.includes("meterRefY")));
    assert.ok(input.evidence.some(f=>f.id==="meterRefName" && second.title.endsWith(f.value)));
    await page.waitForFunction(id=>E.lastReceipt?.requestId===id && $("aiProposal").children.length>0,reply.requestId);
    report.receipt={event:input.event,projectId:input.projectId,request:reply.requestId,session:reply.sessionId,choice:reply.choice,model:reply.modelId};
    const luminance = () => page.evaluate(()=>D.measure(rawRender(190,true).edited).luma);
    const initial = await page.evaluate(()=>D.measure(rawRender(190,false).edited).luma);
    const target = input.evidence.find(f=>f.id==="meterRefY").value;
    await page.locator("#aiProposal .chat-preview").click();
    const adjusted = await luminance();
    assert.ok(Math.abs(adjusted-target)<Math.abs(initial-target));
    report.receipt.brightness={initial,adjusted,target};
    await page.screenshot({path:join(out,"reference-role.png")});
    await page.getByRole("button",{name:"采用",exact:true}).click();
    assert.equal(await luminance(),adjusted);
    await page.locator("#undo").click();
    assert.equal(await luminance(),initial);
  }
  await page.locator("#closeReference").click();
  assert.ok(await page.locator("#referenceMonitor").isHidden());
  assert.equal(await page.locator("#referenceView").getAttribute("aria-pressed"),"false");
  await settledPhoto();
  const after = await page.evaluate(() => ({project:E.book.id,history:E.book.at,pixels:$("preview").toDataURL(),refs:JSON.stringify(E.book.state.refs)}));
  assert.ok(baseline.pixels === after.pixels, "Restored full-size preview pixels must match");
  assert.equal(baseline.history,after.history);
  assert.equal(baseline.project,after.project);
  assert.equal(baseline.refs,after.refs);
  if (mode === "--role") {
    await page.locator("#toneProof .tone-chip").first().click();
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === "/api/assist" &&
      /^insight-tone-\d+-lift$/.test(r.request().postDataJSON()?.event) && r.ok(),{timeout:120000});
    await page.getByRole("button",{name:"提亮试片",exact:true}).click();
    const response=await pending, sent=response.request().postDataJSON(), result=await response.json();
    assert.ok(result.requestId && result.sessionId && sent.candidates.some(c=>c.id===result.choice));
    await page.waitForFunction(id=>E.lastReceipt?.requestId===id,result.requestId);
    await page.locator("#aiProposal .chat-preview").click();
    await page.waitForFunction(()=>E.draft && Object.keys(E.draft.edits).length>0);
    await page.screenshot({path:join(out,"tonal-role-preview.png")});
    report.toneReceipt={event:sent.event,request:result.requestId,session:result.sessionId,choice:result.choice,edits:result.edits,evidence:result.evidence};
    await page.getByRole("button",{name:"采用",exact:true}).click();
    await page.locator("#undo").click();
    await settledPhoto();
    assert.ok(await page.evaluate(()=>E.book.at===0 && !E.draft));
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector(".film-rabbit i")).animationName),"none");
  if (mode === "--boundaries") {
    await page.setViewportSize({width:1728,height:1020});
    await page.waitForFunction(()=>document.querySelector("#contactSheet .proof-look:not(:disabled)"));
    const card=await page.locator("#contactSheet .proof-look:not(:disabled)").first().elementHandle();
    await card.focus();
    // User-side fixture turns create a long existing transcript. No role output
    // is synthesized and the actual layout, resize observer and focus path run.
    const priorLength=await page.evaluate(()=>{
      const prior=E.book.conversation.length;
      for(let i=0;i<18;i++) LumaChat.append("user","界面焦点测试的既有指令 "+i,"ask","");
      return prior;
    });
    const focusedIn = (node, selector) =>
      node === document.activeElement && Boolean(node.closest(selector)) &&
      document.querySelectorAll('[data-insight="'+node.dataset.insight+'"]').length===1;
    await page.waitForFunction(([node,where])=>node.closest(where),[card,"#photoInsights"]);
    assert.ok(await card.evaluate(focusedIn,"#photoInsights"),"Long thread should keep keyboard focus on the same contact.");
    await page.evaluate(n=>{E.book.conversation.splice(n);LumaChat.draw();},priorLength);
    await page.waitForFunction(([node,where])=>node.closest(where),[card,"#contactSheet"]);
    assert.ok(await card.evaluate(focusedIn,"#contactSheet"));
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(([node,where])=>node.closest(where),[card,"#photoInsights"]);
    assert.ok(await card.evaluate(focusedIn,"#photoInsights"),"Compact workspace should retain the same focused control.");
    report.contactFocus = ["short thread → long thread", "long thread → short thread", "desktop → compact"];
    await page.setViewportSize({width:1440,height:850});

    report.meterBoundaries=await page.evaluate(async()=>{
      async function patch(gray,name) {
        const c=D.create(64,64),g=D.ctx(c);
        g.fillStyle="rgb("+[gray,gray,gray].join(",")+")";
        g.fillRect(0,0,64,64);
        return D.asset(c.toDataURL(),name);
      }
      const cases=[];
      for(const [light,target,exposure] of [[19,250,2.5],[240,10,-2.5],[19,250,3],[240,10,-3],[90,150,0],[150,150,0]]) {
        const book=new D.Book();
        book.source=book.put(await patch(light,"曝光边界原片"));
        book.state.params.exposure=exposure;
        book.state.refs.push({id:book.put(await patch(target,"取样参考")),weight:100,role:"light"});
        book.push("曝光边界检查"); await installBook(book,"检查参考光阶");
        $("referenceView").click();
        const initial=D.measure(rawRender(190,false).edited).luma;
        const ctx=LumaAI.context("insight-refmeter");
        const candidates=ctx.candidates.map(c=>({ev:c.edits.exposure, luma:D.measure(LumaInsights.renderCandidate(c,190)).luma}));
        cases.push({initial,target,exposure,candidates});
      }
      return cases;
    });
    const [high,low,ceiling,floor,ordinary,equal]=report.meterBoundaries;
    for(const c of [high,low,ordinary]) {
      assert(c.candidates.length>0,JSON.stringify(c));
      assert.equal(new Set(c.candidates.map(v=>v.ev)).size,c.candidates.length);
      for(const opt of c.candidates) {
        assert((opt.ev-c.exposure)*(c.target-c.initial)>0,JSON.stringify(c));
        assert(Math.abs(opt.luma-c.target)<Math.abs(c.initial-c.target),JSON.stringify(c));
      }
    }
    assert.equal(high.candidates.length,1);assert.equal(high.candidates[0].ev,3);
    assert.equal(low.candidates.length,1);assert.equal(low.candidates[0].ev,-3);
    for(const c of [ceiling,floor,equal]) assert.equal(c.candidates.length,0,JSON.stringify(c));
    assert.equal(ordinary.candidates.length,2);
  }
  if (mode !== "--role") assert.equal(report.assistantRequests,0);
  assert.deepEqual(errors,[]);
  report.success=true;
} finally {
  await writeFile(join(out,"light-table.json"),JSON.stringify(report,null,2)+"\n");
  await browser.close();
}
