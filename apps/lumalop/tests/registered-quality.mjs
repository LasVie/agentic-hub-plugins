// Verify a genuine proactive quality review after adjusting a localized portrait control.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {startFilm} from "./workspace-film.mjs";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [registry,out]=process.argv.slice(2);
const d=JSON.parse(await readFile(registry));
const instance=d.running.find(r=>r.app_id===d.app && r.state==="running");
const origin=new URL(instance.url).origin;
assert.equal(new URL(origin).hostname,"127.0.0.1");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:"chrome",headless:true});
const page=await browser.newPage({viewport:{width:1480,height:950}});
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
await page.route(/^https?:/,r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
await page.addInitScript(()=>localStorage.setItem("lumalop-quiet","true"));
const report={instance:instance.instance_id,app:d.app,project:d.project};
async function observe(event,action) {
  const rp=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" && r.status()!==429 &&
    r.request().postDataJSON()?.event===event,{timeout:145000});
  await action();
  const res=await rp,body=res.request().postDataJSON(),result=await res.json();
  assert(res.ok(),JSON.stringify(result));
  assert(result.modelId && result.requestId && result.sessionId);
  assert.equal(result.turnId,body.turnId);
  assert(body.candidates.some(c=>c.id===result.choice));
  assert(!JSON.stringify(body).includes("data:image"));
  await page.waitForFunction(id=>E.lastReceipt?.requestId===id,result.requestId);
  return {body,result};
}
try{
  await page.goto(instance.url);
  await page.waitForFunction(()=>window.LumaQuality && E.analysis.faces?.length && LumaNotes.available().some(r=>r.kind==="cheeks"));
  await page.getByRole("tab",{name:"人像",exact:true}).click();
  await page.evaluate(()=>{E.book.state.intent="奶油柔光，保留发丝";E.book.version("复核起点");});
  await page.locator("#qualityReview summary").click();
  await page.getByLabel("画质复核对照版本").selectOption({label:"版本 · 复核起点"});
  await page.evaluate(()=>{E.quiet=false;});
  const chooser=page.locator('[data-parameter="faceFill"] input');
  const finish=await startFilm(page,out,"workswarm-quality-review.mp4");
  const {body,result}=await observe("manual-faceFill",async()=>{
    await chooser.focus();await chooser.press("End");
  });
  report.proactive={result,facts:body.evidence.filter(f=>f.id.startsWith("proof_")||f.id.startsWith("trial_")),
    candidates:body.candidates.map(c=>({id:c.id,edits:c.edits})),lockedParams:body.lockedParams};
  assert(report.proactive.facts.some(f=>f.id==="proof_cheeks" && f.label.includes("复核起点")));
  assert(report.proactive.facts.some(f=>f.id.startsWith("trial_")));
  assert.equal(body.savedIntent,"奶油柔光，保留发丝");
  assert(result.reviewFocus.requestId!==result.requestId && result.reviewFocus.answer);
  const selected=body.candidates.find(c=>c.id===result.choice);
  assert(selected.reviewRegions.includes(result.reviewFocus.evidenceId));
  if (selected.region.startsWith("face")) assert(["proof_cheeks","proof_eyes","proof_lips"].includes(result.reviewFocus.evidenceId));
  assert.equal(await page.evaluate(()=>E.draft),null,"Automatic review must await user preview.");
  await page.locator(".quality-decision button").click();
  const compared=await page.locator(".quality-detail small").innerText();
  assert(compared.includes("复核起点"));
  await page.getByRole("button",{name:"依据与对照",exact:true}).click();
  const trial=page.locator("#chatEvidence .variant").filter({hasNotText:/保留当前版本|搭档选中/}).first();
  await trial.click();
  assert(await page.evaluate(()=>Object.keys(E.draft?.edits||{}).length>0));
  assert(await page.evaluate(async()=>{
    const restored=await E.book.constructor.open(E.book.serialize());
    return restored.conversation.at(-1)?.role==="user" && restored.conversation.at(-1)?.topic==="variant" &&
      restored.conversation.at(-1)?.plan?.label===E.draft.label;
  }));
  await page.getByRole("button",{name:"调整强度",exact:true}).click();
  const strength=page.getByLabel("建议强度");
  await strength.focus();await strength.press("Home");await strength.press("ArrowRight");
  await page.screenshot({path:join(out,"measured-regional-review.png")});
  const composer=page.locator("#chatInput");
  assert(await composer.isVisible());await page.getByRole("button",{name:"略过",exact:true}).click();
  assert.equal(await page.evaluate(()=>E.book.state.params.faceFill),100);
  report.movie=await finish();
  await page.getByLabel("画质复核对照版本").selectOption("previous");
  assert((await page.locator(".quality-detail small").innerText()).includes("上一步"));
  const regional=await observe("ask",async()=>{
    await composer.fill("请减轻眼下阴影，保留脸型和唇色。");
    await page.locator("#chatSend").click();
  });
  assert(regional.body.candidates.every(c=>Object.keys(c.edits).every(k=>k==="underEye")));
  assert(regional.result.edits.underEye>0);report.targeted=regional.result;
  report.regionalColor=[];
  for(const [instruction,parameter] of [
    ["想要清冷感，色温稍冷，保持脸颊温暖和轻柔的笑意。","backgroundTemp"],
    ["想要清透感，稍微偏冷，保留头发边缘原有的暖色光。","backgroundTemp"],
    ["想要胶片感，面部色温稍冷，保留室内暖色。","skinTone"],
  ]) {
    const turn=await observe("ask",async()=>{await composer.fill(instruction);await page.locator("#chatSend").click();});
    assert(turn.result.edits[parameter]<0);
    assert(!Object.hasOwn(turn.result.edits,"temperature"));
    assert(!Object.hasOwn(turn.result.edits,"glow"));
    report.regionalColor.push({instruction,choice:turn.result.choice,edits:turn.result.edits,requestId:turn.result.requestId});
  }
  assert.equal(errors.length,0,errors.join("\n"));report.passed=true;
}finally{
  await writeFile(join(out,"registered-quality.json"),JSON.stringify({...report,errors},null,2));
  await browser.close();
}
