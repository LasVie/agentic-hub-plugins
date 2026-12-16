// Run against the shipped local server or its registered WorkSwarm instance.
// The isolated browser tests manual edits, real pixels and saved history without a model call.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const [url, out] = process.argv.slice(2);
assert(url && out && ["127.0.0.1","localhost"].includes(new URL(url).hostname),
  "Supply the local LumaLop URL and a fresh evidence directory.");
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PACKAGE ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
await mkdir(out);
const browser = await chromium.launch({channel:"chrome",headless:true,args:["--enable-unsafe-swiftshader"]});
const page = await browser.newPage({viewport:{width:1536,height:900}});
page.setDefaultTimeout(8000);
const report = {surface:url,errors:[],assistantRequests:0};
const tab = name => page.getByRole("tab",{name,exact:true});
const slider = name => page.getByRole("slider",{name,exact:true});
const currentStep = () => page.locator(".register-step[aria-current=step] span").innerText();
async function pixels() {
  return page.evaluate(() => rawRender(105,false).edited.toDataURL());
}
try {
  page.on("pageerror",err=>report.errors.push(err.message));
  await page.addInitScript(()=>{
    localStorage.setItem("lumalop-quiet","true");
    sessionStorage.setItem("lumalop-intro","1");
  });
  page.on("request",r=>{if (new URL(r.url()).pathname === "/api/assist") report.assistantRequests++;});
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector(".register-step[aria-current=step]") &&
    E.analysis.method && document.querySelector("#advancedScopes"));
  assert.equal(await page.locator("#channelParade").isVisible(),false);
  const advanced = page.locator("#advancedScopes");
  await advanced.locator("summary").click();
  await page.waitForFunction(()=>document.querySelector("#scopeReadout")?.textContent.startsWith("R "));
  const original = await pixels();
  assert.equal(await page.locator(".look").count(),6);
  assert.equal(await page.locator(".negative-colors > i").count(),4);
  assert.equal(await page.locator(".register-step").count(),1);
  report.initial = await currentStep();
  await page.locator("#inspector").screenshot({path:join(out,"inspector-import.png")});

  await page.locator(".look").filter({hasText:"胶片午后"}).click();
  const film = await pixels();
  assert.notEqual(original,film);
  await slider("曝光").fill("0.75");
  const exposure = await pixels();
  assert.notEqual(exposure,film);
  assert.equal(await currentStep(),"调整曝光");
  const readout = page.locator("#scopeReadout");
  const revision = await page.evaluate(()=>E.book.revision);
  const expected = await page.evaluate(()=>{
    const means={};
    for (const name of ["before","preview"]) {
      const c=D.resized(document.getElementById(name),128), p=D.ctx(c).getImageData(0,0,c.width,c.height).data;
      const sum=[0,0,0];let n=0;
      for(let i=0;i<p.length;i+=4) if(p[i+3]) { n++;for(let j=0;j<3;j++) sum[j]+=p[i+j]; }
      means[name]=sum.map((v,j)=>"RGB"[j]+" "+Math.round(v/n)).join(" · ");
    }
    return means;
  });
  assert.notEqual(expected.before,expected.preview);
  for (const name of ["before","preview"]) {
    await page.locator('[data-scope="'+name+'"]').click();
    await page.waitForFunction(value=>document.getElementById("scopeReadout").textContent===value,expected[name]);
    assert.equal(await readout.innerText(),expected[name]);
  }
  assert.equal(await page.evaluate(()=>E.book.revision),revision);
  report.scopeMeans=expected;
  const value = await slider("曝光").evaluate(input=>input.closest("label").style.getPropertyValue("--range-position"));
  assert.equal(value,"62.5%");
  await page.locator(".register-step").filter({hasText:"应用风格 · 胶片午后"}).click();
  assert.equal(await pixels(),film);
  await page.locator(".register-step").filter({hasText:"调整曝光"}).click();
  assert.equal(await pixels(),exposure);
  await page.getByTitle("定位胶片颗粒调节杆").click();
  assert.equal(await slider("胶片颗粒").evaluate(input=>document.activeElement === input),true);
  assert.equal(await slider("胶片颗粒").isVisible(),true);
  await slider("胶片颗粒").press("ArrowRight");
  assert.equal(await slider("胶片颗粒").inputValue(),"22");
  assert.equal(await currentStep(),"调整胶片颗粒");
  await page.locator("summary").filter({hasText:"质感与氛围"}).click();
  report.saved = await page.evaluate(async()=>{
    const restored = await D.Book.open(E.book.serialize());
    return {at:restored.at,label:restored.history[restored.at].label,
      exposure:restored.state.params.exposure,grain:restored.state.params.grain};
  });
  assert.deepEqual(report.saved,{at:3,label:"调整胶片颗粒",exposure:.75,grain:22});
  await page.waitForFunction(()=>document.querySelector("#scopeReadout")?.textContent.startsWith("R "));
  await page.locator("#inspector").screenshot({path:join(out,"inspector-edits.png")});
  for (const name of ["调色","人像","局部","构图","生成"]) {
    await tab(name).click();
    assert.equal(await tab(name).getAttribute("aria-selected"),"true");
    assert.equal(await page.locator("#controls .tool-box").first().isVisible(),true);
    assert.equal(await currentStep(),"调整胶片颗粒");
  }
  await tab("生成").press("ArrowRight");
  assert.equal(await tab("调色").evaluate(e=>e === document.activeElement),true);
  await tab("调色").press("End");
  assert.equal(await tab("生成").getAttribute("aria-selected"),"true");
  await page.getByTitle("定位曝光调节杆").click();
  assert.equal(await slider("曝光").evaluate(e=>e === document.activeElement),true);
  assert.equal(await tab("调色").getAttribute("aria-selected"),"true");
  const edge = () => page.locator(".tool-box").first().evaluate(n=>getComputedStyle(n,"::before").animationName);
  assert.equal(await edge(),"tool-edge");
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await edge(),"none");
  await page.emulateMedia({reducedMotion:"no-preference"});
  for (const width of [1024,820,390]) {
    await page.setViewportSize({width,height:800});
    if(width === 390) await page.locator("#mobileTools").click();
    await tab("构图").click();
    const layout = await page.locator("#controls").evaluate(n=>({width:n.clientWidth,scrollWidth:n.scrollWidth}));
    assert(layout.width > 100 && layout.scrollWidth <= layout.width+1,JSON.stringify(layout));
    const crop = page.locator("#controls").getByLabel("裁切比例");
    await crop.selectOption("square");
    assert.equal(await currentStep(),"裁切画幅");
    await crop.selectOption("original");
  }
  assert.equal(report.assistantRequests,0);
  assert.deepEqual(report.errors,[]);
  report.passed = true;
} finally {
  await writeFile(join(out,"inspector.json"),JSON.stringify(report,null,2)+"\n");
  await browser.close();
}
