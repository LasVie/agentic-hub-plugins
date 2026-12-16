// Use only local assets. The navigation test exercises real foreground controls
// on a browser client; native desktop verification is recorded separately.
import assert from "node:assert/strict";
import { mkdir,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const [url,out]=process.argv.slice(2);
assert(url && out && ["127.0.0.1","localhost"].includes(new URL(url).hostname));
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:"chrome",headless:true,args:["--enable-unsafe-swiftshader"]});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const result={url,surface:"Isolated Chromium",errors:[]};
const asset=name=>fileURLToPath(new URL("../lumalop/assets/"+name,import.meta.url));
page.setDefaultTimeout(12000);
page.on("pageerror",e=>result.errors.push(e.message));
await page.addInitScript(()=>{localStorage.setItem("lumalop-quiet","true");sessionStorage.setItem("lumalop-intro","1")});
try {
  await page.goto(url);
  await page.locator(".ref-tile").first().waitFor();
  const boardToggle=page.locator("#referenceBoardButton");
  const large=page.locator("#referenceView");
  const stageSize=()=>page.locator("#stage").evaluate(n=>n.getBoundingClientRect().width);
  const box=page.locator("#refWorkspace");
  const button=name=>box.getByRole("button",{name,exact:true});
  const edit=page.locator(".category-proof");
  const state=()=>page.evaluate(()=>E.book.state.refs.map(r=>({id:r.id,role:r.role,weight:r.weight})));
  const original=await state();
  assert.equal(await page.locator(".rail").count(),0);
  assert(await box.isVisible());
  assert.equal(await boardToggle.getAttribute("aria-expanded"),"true");
  assert.equal(await large.getAttribute("aria-pressed"),"false");
  const originalWidth=await stageSize();
  await page.locator(".ref-tile").last().click();
  assert.equal(await page.locator("dialog").isVisible(),false);
  assert.equal(await stageSize(),originalWidth);
  assert.equal(await box.locator("figure").count(),3);
  assert(await page.locator("#chatInput").isVisible());
  result.referenceTrials=await page.evaluate(()=>{
    const trials={};
    for (const event of ["insight-refmeter","insight-refcolor","reference"]) {
      const data=LumaAI.context(event);
      trials[event]=data.candidates.map(c=>({id:c.id,edits:c.edits}));
    }
    return trials;
  });
  assert(result.referenceTrials["insight-refcolor"].some(c=>Object.hasOwn(c.edits,"temperature")));
  assert(result.referenceTrials["insight-refmeter"].some(c=>Object.hasOwn(c.edits,"exposure")));
  assert(result.referenceTrials.reference.length);
  await box.locator("select").selectOption("light");
  await box.getByRole("slider").fill("49");
  await button("前移").click();
  let order=await state();
  assert.equal(order[0].id,original[1].id);assert.equal(order[0].weight,49);assert.equal(order[0].role,"light");
  await button("后移").click();
  assert.equal((await state())[1].id,original[1].id);
  const chooser=page.waitForEvent("filechooser");await button("替换").click();
  await (await chooser).setFiles(asset("flower-portrait.jpg"));
  await page.waitForFunction(id=>!E.book.state.refs.some(r=>r.id===id),original[1].id);
  assert.equal((await state()).length,2);
  assert.equal(await page.locator("#referenceChoice").inputValue(),(await state())[1].id);
  // An interrupted replacement followed by a new multi-file import must append.
  const canceled=page.waitForEvent("filechooser");await button("替换").click();await canceled;
  const append=page.waitForEvent("filechooser");await page.locator('#refPanel [data-action=addref]').click();
  await (await append).setFiles([asset("afternoon.jpg"),asset("blue-hour.jpg")]);
  await page.waitForFunction(()=>E.book.state.refs.length===4);
  await page.locator(".ref-tile").last().click();
  await button("移除").click();
  assert.equal((await state()).length,3);
  await page.screenshot({path:join(out,"reference-workspace.png")});
  await boardToggle.click();
  assert.equal(await box.isVisible(),false);
  assert.equal(await page.locator("#referenceMonitor").isVisible(),false);
  const chooseSource=page.waitForEvent("filechooser");
  await page.locator('.canvas-toolbar [data-action="import"]').click();await chooseSource;
  for(const selector of ['#editRegister [data-action="versions"]','.topbar [data-action="prefs"]']) {
    await page.locator(selector).click();assert.equal(await page.locator("dialog").isVisible(),true);
    await page.locator("dialog").press("Escape");
  }
  result.navigation=["inline reference controls on entry","actual original/reference/current miniatures","selection keeps canvas width","role","weight","move both directions","replace","cancel replace + multi-add","remove","original import via toolbar","versions within history","settings via toolbar"];
  result.tabs={};
  for(const name of ["调色","人像","局部","构图","生成"]) {
    await page.getByRole("tab",{name,exact:true}).click();
    assert.equal(await page.locator("#channelParade").isVisible(),false);
    assert.equal(await edit.getAttribute("data-category"),name);
    result.tabs[name]=await edit.locator("h3").innerText();
    if(name==="局部"){
      await edit.getByRole("button",{name:/调整区/}).click();
      assert.equal(await page.evaluate(()=>E.brushMode),"local");
      await edit.getByRole("button",{name:"手选前后对照"}).click();
      assert.equal(await page.locator("#pickDetail").getAttribute("aria-pressed"),"true");
      await page.locator("#pickDetail").click();
    }
    if(name==="构图"){
      await edit.getByRole("button",{name:"三分线"}).click();
      assert.equal(await page.locator("#sheet").evaluate(n=>n.classList.contains("composition-grid")),true);
      await edit.getByRole("button",{name:"9:16 竖屏"}).click();
      assert.equal(await page.evaluate(()=>E.book.state.crop),"vertical");
      await page.screenshot({path:join(out,"crop-contact-sheet.png")});
      await page.locator("#undo").click();
    }
    if(name==="生成"){
      const capabilities=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/generator/status");
      await edit.getByRole("button",{name:"清冷夜色"}).click();
      await page.locator('dialog textarea').waitFor();
      const response=await capabilities;
      if (response.ok()) {
        const {fastAvailable,fluxAvailable}=await response.json();
        result.generatorStatus={fastAvailable,fluxAvailable};
        await page.waitForFunction(()=>!document.querySelector("dialog").textContent.includes("正在检查本机生成引擎"));
        assert(await page.locator("dialog textarea").isEnabled());
      }
      assert.match(await page.locator('dialog textarea').inputValue(),/冷色/);
      assert.equal(await page.locator('dialog select').first().inputValue(),"flux");
      await page.locator("dialog").press("Escape");
    }
  }
  result.boardToggle=[];
  for (const width of [1440,960,390]) {
    await page.setViewportSize({width,height:840});
    await boardToggle.click();assert(await box.isVisible());
    const layout=await box.evaluate(n=>({w:n.clientWidth,sw:n.scrollWidth,h:n.clientHeight,top:n.getBoundingClientRect().top}));
    assert(layout.w>100 && layout.sw<=layout.w+1,JSON.stringify(layout));
    const openWidth=await stageSize();
    assert.equal(await large.getAttribute("aria-pressed"),"false");
    await large.click();
    assert.equal(await large.getAttribute("aria-pressed"),"true");
    assert(await stageSize()<openWidth);
    await page.locator("#closeReference").click();
    assert.equal(await stageSize(),openWidth);
    assert(await page.locator("#chatInput").isVisible());
    assert(await page.locator(".source-picker").isVisible());
    await page.screenshot({path:join(out,"unified-"+width+".png")});
    await boardToggle.click();
    assert.equal(await box.isVisible(),false);
    assert.equal(await large.getAttribute("aria-pressed"),"false");
    assert.equal(await boardToggle.getAttribute("aria-expanded"),"false");
    result.boardToggle.push({width,inlineWidth:openWidth,layout,explicitEnlargement:true});
  }
  // On a short screen, expanded proof tools share an independent scroll area.
  // The conversation, composer and editable photograph must remain reachable.
  result.shortWorkspace=[];
  for (const [width,height] of [[390,640],[390,844],[960,680],[1280,760]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{document.getElementById("qualityReview").open=true;document.getElementById("detailProof").open=true;});
    await page.waitForFunction(()=>{
      const input=document.getElementById("chatInput"),r=input.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===input;
    });
    const measured=await page.evaluate(()=>({
      canvas:document.getElementById("stage").getBoundingClientRect().height,
      feed:document.querySelector(".conversation-scroll").getBoundingClientRect().height,
      pageWidth:document.documentElement.scrollWidth,
      view:innerWidth
    }));
    assert(measured.canvas>60 && measured.feed>10 && measured.pageWidth<=width+1,JSON.stringify(measured));
    result.shortWorkspace.push({width,height,...measured});
  }
  await page.evaluate(()=>{document.getElementById("qualityReview").open=false;});
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole("tab",{name:"调色",exact:true}).click();
  await page.locator(".ref-tile").last().click();
  const selectedRef=await page.locator("#referenceChoice").inputValue();
  assert(await box.isVisible());
  assert.equal(await large.getAttribute("aria-pressed"),"false");
  const look=page.locator("button.look").last();
  await look.click();
  result.comparisonAfterPreset={board:await box.isVisible(),monitor:await page.locator("#referenceMonitor").isVisible(),
    pressed:await page.locator("#referenceView").getAttribute("aria-pressed")};
  assert.equal(result.comparisonAfterPreset.pressed,"false","Ordinary preset must respect a manually closed comparison");
  assert.equal(await page.locator("#referenceChoice").inputValue(),selectedRef);
  const compareAction=process.env.CHECK_COMPARISON_BUTTONS==="1";
  if (compareAction) {
    for (const name of ["对照本张亮度","对照本张冷暖"]) {
      await button(name).click();
      assert.equal(await large.getAttribute("aria-pressed"),"false");
      assert.equal(await page.locator("#referenceChoice").inputValue(),selectedRef);
    }
    result.explicitReferenceActions=["对照本张亮度","对照本张冷暖"];
  }
  const carry=await state();
  const oldDoc=await page.evaluate(()=>E.book.id);
  const nextSource=page.waitForEvent("filechooser");
  await page.getByRole("button",{name:"沿用参考换片"}).click();
  await (await nextSource).setFiles(asset("blue-hour.jpg"));
  await page.waitForFunction(id=>E.book.id!==id && document.getElementById("fileName").textContent==="blue-hour.jpg",oldDoc);
  assert.deepEqual(await state(),carry);
  assert.equal(await page.evaluate(()=>E.book.at===0 && E.book.state.strokes.length===0 && E.book.state.gen==null),true);
  assert.equal(await page.locator("#referenceMonitor").isVisible(),false);
  const cleanSource=page.waitForEvent("filechooser");
  await page.locator('.canvas-toolbar [data-action="import"]').click();
  await (await cleanSource).setFiles(asset("flower-portrait.jpg"));
  await page.waitForFunction(()=>document.getElementById("fileName").textContent==="flower-portrait.jpg");
  assert.deepEqual(await state(),[]);
  assert.equal(await box.isVisible(),false);
  assert.equal(await page.getByRole("button",{name:"沿用参考换片"}).isEnabled(),false);
  result.replaceOriginal={carried:carry.length,cleanImport:true};
  assert.deepEqual(result.errors,[]);
  result.passed=true;
} finally {
  await writeFile(join(out,"category-reference.json"),JSON.stringify(result,null,2));
  await browser.close();
}
