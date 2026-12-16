// Drives the persistent conversation through the actual locally configured WorkSwarm role.
import {createRequire} from "node:module";
import {spawn} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [outArg,hostedUrl]=process.argv.slice(2);
assert(outArg,"Supply a fresh evidence directory");
const out=path.resolve(outArg);await fs.mkdir(out);
let server=null;
const receipts=[],pageErrors=[],report={surface:hostedUrl?"registered App service":"isolated App service using the WorkSwarm project role",receipts,pageErrors};
let url=hostedUrl;
if(!url) {
  assert(process.env.WORKSWARM_APP_PROJECT_ID && process.env.WORKSWARM_GATEWAY_API_URL,"Supply the project's existing local role route");
  const state=await fs.mkdtemp(path.join(os.tmpdir(),"lumalop-conversation-"));
  const python="import sys;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'conversation-check'},'test');print(s.server_port,flush=True);s.serve_forever()";
  server=spawn(process.env.PYTHON||"python3",["-B","-c",python,path.resolve("apps/lumalop/lumalop/scripts")],{env:{...process.env,LUMALOP_STATE_DIR:state},stdio:["ignore","pipe","pipe"]});
  server.stderr.on("data",b=>process.stderr.write(b));
  url="http://127.0.0.1:"+(await once(server.stdout,"data"))[0].toString().trim();
}
assert.equal(new URL(url).hostname,"127.0.0.1","Expected a local editor instance.");
const browser=await chromium.launch({channel:"chrome",headless:true});
const ctx=await browser.newContext({viewport:{width:1440,height:900}}),page=await ctx.newPage();
page.setDefaultTimeout(14000);
page.on("pageerror",e=>pageErrors.push(e.message));
page.on("response",async r=>{
  if(new URL(r.url()).pathname!=="/api/assist")return;
  try {const data=r.request().postDataJSON(),res=await r.json();
    receipts.push({status:r.status(),event:data.event,turnId:data.turnId,history:data.history,editTrail:data.editTrail,locks:data.lockedParams,
      record:{...res},message:data.intent});}
  catch {}
});
async function send(text){
  await page.locator("#chatInput").fill(text);
  const done=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" && r.request().postDataJSON().intent===text && r.status()!==429,{timeout:75000});
  await page.locator("#chatSend").click();
  const res=await done, data=await res.json();assert(res.ok(),JSON.stringify(data));
  await page.waitForFunction(id=>E.lastReceipt?.requestId===id,data.requestId);
  return data;
}
try{
  await page.goto(url);
  await page.waitForFunction(()=>E.analysis.faces?.length && E.lastReceipt?.requestId,null,{timeout:65000});
  assert(await page.locator("#chatInput").isVisible());
  await page.evaluate(()=>{E.quiet=true;});
  const first=await send("背景偏冷一点，保持口红和皮肤纹理");
  assert(first.edits.backgroundTemp<0);
  await page.getByRole("button",{name:"采用",exact:true}).click();
  const second=await send("把刚才的效果减半");
  assert.equal(second.choice,"refinePrevious");
  assert.equal(second.edits.backgroundTemp,first.edits.backgroundTemp/2);
  const turn=receipts.find(x=>x.record.requestId===second.requestId);
  assert(turn.history.some(t=>t.text.includes("保持口红") && t.role==="user"));
  assert(turn.history.some(t=>t.status==="accepted" && t.edits.backgroundTemp===first.edits.backgroundTemp));
  assert(turn.locks.includes("lip") && turn.locks.includes("skinSmooth"));
  await page.getByRole("button",{name:"调整强度",exact:true}).click();
  await page.getByRole("slider",{name:"建议强度"}).fill("60");
  await page.getByRole("button",{name:"采用",exact:true}).click();
  const question=await send("这张照片的光线从哪边来？");
  assert(question.evidence.some(k=>k==="lightSides"));
  assert((await page.locator("#chatThread .chat-turn").count())>=6 && !(await page.locator("dialog").isVisible()));
  await page.screenshot({path:path.join(out,"confirmed-question.png")});
  await page.getByRole("button",{name:"略过",exact:true}).click();
  const project=await page.evaluate(async()=>{
    const a=E.book.serialize(),without=E.book.serialize(false);
    const opened=await D.Book.open(a);
    const invalid=structuredClone(a);invalid.conversation[0].role="system";
    let rejected=false;try{await D.Book.open(invalid);}catch{rejected=true;}
    return {turns:a.conversation.length,same:JSON.stringify(opened.conversation)===JSON.stringify(a.conversation),withoutRefs:without.conversation.length,rejected};
  });
  assert(project.same && project.withoutRefs===0 && project.rejected);
  report.project=project;
  await page.locator("#sourceInput").setInputFiles(path.resolve("apps/lumalop/tests/fixtures/astronaut.png"));
  await page.waitForFunction(()=>src()?.name==="astronaut.png");
  assert(!(await page.locator("#chatThread").textContent()).includes("口红"));
  report.passed=true;assert.deepEqual(pageErrors,[]);
} finally {
  await fs.writeFile(path.join(out,"conversation.json"),JSON.stringify(report,null,2));
  await browser.close();server?.kill();
}
