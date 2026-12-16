// Verify the camera companion on its registered service. Only the idle clock is advanced.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [deployment,out]=process.argv.slice(2);
const host=JSON.parse(await readFile(deployment,"utf8"));
const instance=host.running.find(i=>i.app_id===host.app && i.state==="running");
assert.equal(new URL(instance.url).hostname,"127.0.0.1");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:"chrome",headless:true});
const report={app:host.app,instance:instance.instance_id,errors:[]};
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.addInitScript(()=>localStorage.setItem("lumalop-quiet","true"));
  page.on("pageerror",e=>report.errors.push(e.message));
  await page.goto(instance.url);
  await page.waitForFunction(()=>window.LumaChat && src() && E.analysis.faces?.length);
  await page.clock.install();
  const requests=[];
  page.on("request",r=>{if(r.url().endsWith("/api/assist")) requests.push(r.postDataJSON());});
  await page.evaluate(()=>{E.quiet=false;});
  await page.getByLabel("空闲时的创作建议频率").selectOption("45");
  await page.clock.fastForward(46_000);
  await page.clock.fastForward(1_500);
  await page.waitForFunction(()=>E.lastReceipt?.event==="creative-idle",null,{timeout:25_000});
  const receipt=await page.evaluate(()=>({...E.lastReceipt}));
  assert.ok(receipt.sessionId && receipt.requestId);
  assert.equal(requests.filter(r=>r.event==="creative-idle").length,1);
  const pair=await page.locator(".turn-proof-pair img").evaluateAll(async imgs=>
    Promise.all(imgs.map(async i=>{await i.decode();return [i.alt,i.naturalWidth,i.src];})));
  assert.equal(pair.length,2);assert.notEqual(pair[0][2],pair[1][2]);
  await page.clock.fastForward(100_000);
  assert.equal(requests.filter(r=>r.event==="creative-idle").length,1);
  await page.getByLabel("空闲时的创作建议频率").selectOption("0");
  await page.clock.fastForward(150_000);
  assert.equal(requests.filter(r=>r.event==="creative-idle").length,1);
  report.creative={receipt,choices:requests[0].candidates.map(c=>c.id),previewPhotos:pair.map(([alt,w])=>({alt,w})),repeatRequests:0};
  await page.getByRole("button",{name:"略过",exact:true}).click();
  // This fixture stresses document storage separately from real model receipts.
  report.history=await page.evaluate(async()=>{
    for(let i=0;i<57;i++) LumaChat.append("user","历史测试 "+i,"ask");
    const all=E.book.serialize();
    const reopened=await D.Book.open(all);
    return {saved:all.conversation.length,reopened:reopened.conversation.length,
      first:reopened.conversation.find(t=>t.text==="历史测试 0")?.text,
      visible:$("chatThread").querySelectorAll(".chat-turn").length,
      redacted:E.book.serialize(false).conversation.length};
  });
  assert.equal(report.history.saved,report.history.reopened);assert.equal(report.history.redacted,0);
  assert.equal(report.history.visible,8);assert.equal(report.history.first,"历史测试 0");
  await page.locator(".thread-older").click();
  assert.equal(await page.locator("#chatThread .chat-turn").count(),20);
  await page.locator(".conversation-scroll").evaluate(e=>{e.scrollTop=0;});
  for(const name of ["调色","人像","局部","构图","生成"]) {
    await page.getByRole("tab",{name,exact:true}).click();
    assert.ok(await page.locator("#chatInput").isVisible());
  }
  report.passed=report.errors.length===0;assert.equal(report.passed,true);
} finally {
  await writeFile(join(out,"feed.json"),JSON.stringify(report,null,2));
  await browser.close();
}
