// Reusable local acceptance test. Supply private input/output directories outside Git.
// inputs.json describes {originals,dimensions}: arrays of {alias,width,height}.
// Each alias names a JPEG under inputs/. Only summaries and files under out are written.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile, writeFile} from "node:fs/promises";
import {privateOutput} from "./private-output.mjs";
import {basename, join, resolve} from "node:path";
import {createRequire} from "node:module";
import {startFilm} from "./workspace-film.mjs";
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || "playwright");
const [registry, inputDirectory, outputDirectory, phase = "full"] = process.argv.slice(2);
assert(registry && inputDirectory && outputDirectory);
const root = resolve(inputDirectory);
const host = JSON.parse(await readFile(registry, "utf8"));
const instance = host.running.find(r => r.app_id === host.app && r.state === "running");
const origin = new URL(instance.url).origin;
assert.equal(new URL(origin).hostname, "127.0.0.1");
const spec = JSON.parse(await readFile(join(root, "inputs.json"), "utf8"));
assert(spec.originals.length >= 3);
const rows = [...spec.originals, ...spec.dimensions];
for (const r of rows) assert.match(r.alias, /^[a-zA-Z0-9_-]+$/);
const out = await privateOutput(outputDirectory);
const report = {surface:"Registered WorkSwarm service in a private Chromium context",instance:instance.instance_id,
  app:host.app,photos:[],directions:[],foreignRequests:[],errors:[],visionStatuses:[]};
const browser = await chromium.launch({channel:"chrome",headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
const context = await browser.newContext({viewport:{width:1480,height:930},acceptDownloads:true});
await context.route(/^https?:/, route => {
  if (new URL(route.request().url()).origin === origin) return route.continue();
  report.foreignRequests.push(new URL(route.request().url()).origin);
  return route.abort();
});
await context.addInitScript(() => {localStorage.setItem("lumalop-quiet","true");sessionStorage.setItem("lumalop-intro","1");});
const page = await context.newPage();
page.on("pageerror",e=>report.errors.push(e.message));
page.on("response",r=>{if(new URL(r.url()).pathname==="/api/vision") report.visionStatuses.push(r.status());});
const input = alias => join(root,"inputs",alias+".jpg");
const digest = b => createHash("sha256").update(b).digest("hex");
const shot = name => page.screenshot({path:join(out,name+".jpg"),type:"jpeg",quality:85});
async function whenPainted() { await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))); }
async function openPhoto(row) {
  await page.locator("#sourceInput").setInputFiles(input(row.alias));
  await page.waitForFunction(name=>src()?.name===name && E.analysis.method, row.alias+".jpg",{timeout:45000});
  await whenPainted();
  const metrics = await page.evaluate(() => {
    const photo = src().img, sheet=$("sheet").getBoundingClientRect(), stage=$("stage").getBoundingClientRect();
    const f=E.analysis.faces?.[0], mask=E.analysis.personMask;
    return {dimensions:[photo.naturalWidth,photo.naturalHeight],
      method:E.analysis.method,faces:E.analysis.faces?.length,
      landmarks:f?Object.fromEntries(Object.entries(f.points).map(([k,v])=>[k,v.length])):{},
      faceBox:f?.bbox,matte:mask?[mask.width,mask.height]:null,
      stage:{w:stage.width,h:stage.height},sheet:{w:sheet.width,h:sheet.height},
      edges:[sheet.left-stage.left,sheet.top-stage.top,stage.right-sheet.right,stage.bottom-sheet.bottom]};
  });
  assert.deepEqual(metrics.dimensions,[row.width,row.height]);
  assert(metrics.edges.every(n=>n>=-1.5),"Fit view dropped an image edge on "+row.alias);
  assert(Math.abs(metrics.sheet.w/metrics.sheet.h - row.width/row.height) < .012);
  return metrics;
}
async function exportPNG(label, keepFile = true) {
  await page.locator("header [data-action=export]").click();
  await page.getByLabel("文件格式").selectOption("png");
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"保存图像",exact:true}).click();
  const file=join(out,label+".png");
  const result=await download;
  const chunks=[];
  for await (const chunk of await result.createReadStream()) chunks.push(chunk);
  const bytes=Buffer.concat(chunks);
  if (keepFile) await writeFile(file,bytes);
  return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),sha256:digest(bytes),file:keepFile ? basename(file) : undefined};
}
async function patchDigest(withDraft) {
  const raster=await page.evaluate(include=>rawRender(256,include).edited.toDataURL("image/png"),withDraft);
  return digest(Buffer.from(raster.split(",")[1],"base64"));
}
async function paintLocalEdit(row, record) {
  await page.getByRole("tab",{name:"局部",exact:true}).click();
  await page.getByRole("button",{name:"调整笔",exact:true}).click();
  const area=await page.locator("#overlay").boundingBox();
  assert(area && area.width>25 && area.height>25);
  const points=[[.32,.64],[.36,.67]];
  await page.mouse.move(area.x+area.width*points[0][0],area.y+area.height*points[0][1]);
  await page.mouse.down();
  await page.mouse.move(area.x+area.width*points[1][0],area.y+area.height*points[1][1],{steps:7});
  await page.mouse.up();
  const slider=page.getByRole("slider",{name:"局部曝光",exact:true});
  const original=await patchDigest(false);
  await slider.fill("1");await slider.press("ArrowRight");
  assert.notEqual(await patchDigest(false),original,"A painted exposure edit must change rendered pixels");
  record.local={points,output:await exportPNG(row.alias+"-local-edit")};
  await shot("painted-local-retouch");
}
async function inspectPhotographicNotes(row, i, record) {
  assert(await page.evaluate(()=>!!window.LumaNotes), "The registered app must load the photographic annotations");
  record.pins=await page.evaluate(()=>LumaNotes.available().map(({kind,x,y,frameX,frameY})=>({kind,x,y,frameX,frameY})));
  assert(record.pins.some(n=>n.kind==="lips"),"Real landmarks should produce a lip sample");
  let finishFilm;
  if (!i) {
    finishFilm=await startFilm(page,out,"photo-annotations.mp4");
    const board=page.locator("#refPanel.board-open #refWorkspace");
    await board.waitFor();
    await page.locator("#refs .ref-tile").last().click();
    await board.locator("select").selectOption("light");
    await board.getByRole("slider").fill("49");
    const selected=await page.locator("#referenceChoice").inputValue();
    record.referenceInspection=await page.evaluate(id=>{
      const reference=E.book.state.refs.find(r=>r.id===id);
      return {role:reference.role,weight:reference.weight};
    },selected);
    assert.deepEqual(record.referenceInspection,{role:"light",weight:49});
    await shot("open-reference-board");
    assert.equal(await page.locator("#referenceView").getAttribute("aria-pressed"),"false");
    await page.locator("#referenceView").click();
    await page.locator("#closeReference").click();
    await page.locator("button.look").last().click();
    assert.equal(await page.locator("#referenceView").getAttribute("aria-pressed"),"false");
    assert.equal(await page.locator("#referenceChoice").inputValue(),selected);
    await page.getByRole("button",{name:"撤销",exact:true}).click();
    await page.locator("#referenceBoardButton").click();
  }
  await page.locator("#photoPointList").selectOption("lips");
  await page.waitForFunction(()=>document.querySelector("#photoNoteDetail")?.innerText.includes("参考同区"),null,{timeout:18000});
  record.annotationReadings=await page.locator("#photoNoteDetail .note-reading").allTextContents();
  await shot(row.alias+"-lip-and-reference");
  if (!i) {
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" &&
      r.request().postDataJSON().event.startsWith("insight-pin-lips") && r.status()!==429,{timeout:70000});
    const original=await patchDigest(false);
    await page.locator("#photoNoteDetail .note-role").click();
    const r=await response, receipt=await r.json();
    assert(r.ok() && receipt.requestId && receipt.sessionId);
    await page.waitForFunction(id=>E.lastReceipt?.requestId===id && E.draft,receipt.requestId);
    const preview=await patchDigest(true);
    assert.notEqual(preview,original);
    await shot("lip-proposal");
    await page.getByRole("button",{name:"采用",exact:true}).click();
    assert.equal(await patchDigest(false),preview);
    record.annotationReceipt={event:r.request().postDataJSON().event,request:receipt.requestId,session:receipt.sessionId,
      choice:receipt.choice,evidence:receipt.evidence,edits:receipt.edits};
    await page.getByRole("button",{name:"撤销",exact:true}).click();
    assert.equal(await patchDigest(false),original);
    report.film=await finishFilm();
  }
  await page.locator("#photoNotesToggle").click();
  await page.locator("#photoNotes").waitFor({state:"hidden"});
  const clean=await exportPNG(row.alias+"-without-notes",false);
  assert.equal(clean.sha256,record.original.sha256,"UI annotations must not be exported");
  record.cleanExport=clean;
  await page.locator("#photoNotesToggle").click();
}
async function dressPhoto(row, i, record) {
  const n=spec.originals.length;
  const other=[spec.originals[(i+1)%n].alias,spec.originals[(i+2)%n].alias];
  await page.locator("#refInput").setInputFiles(other.map(input));
  await page.waitForFunction(()=>E.book.state.refs.length===2);
  record.references=await page.evaluate(()=>E.book.state.refs.map(r=>({name:E.book.library.get(r.id).name,weight:r.weight})));
  await inspectPhotographicNotes(row,i,record);
  const mode=["match","makeup","light","explore","detail","review","compose"][i%7];
  const button=page.locator('#photoInsights [data-insight="'+mode+'"]');
  await page.waitForFunction(key=>{
    const action=document.querySelector('#photoInsights [data-insight="'+key+'"]');
    return action && !action.disabled;
  },mode,{timeout:12000});
  const original=await patchDigest(false);
  const pending=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" &&
    r.request().postDataJSON()?.event==="insight-"+mode && r.status()!==429,{timeout:70000});
  await button.click();
  const response=await pending,payload=response.request().postDataJSON(),receipt=await response.json();
  assert(response.ok(),JSON.stringify(receipt));
  assert(receipt.sessionId && receipt.requestId && receipt.revision===payload.revision);
  const candidate=payload.candidates.find(c=>c.id===receipt.choice);
  assert(candidate && receipt.evidence.every(k=>payload.evidence.some(v=>v.id===k)));
  await page.waitForFunction(id=>E.lastReceipt?.requestId===id && E.draft?.id===E.lastReceipt.choice,receipt.requestId);
  const proposed=await patchDigest(true);
  assert.notEqual(original,proposed);
  const direction={mode,choice:receipt.choice,measuredFactIds:receipt.evidence,
    request:receipt.requestId,session:receipt.sessionId,edits:receipt.edits,framing:receipt.framing||""};
  report.directions.push(direction);record.direction=direction;
  await shot(row.alias+"-proposed");
  await page.getByRole("button",{name:"采用",exact:true}).click();
  assert.equal(await patchDigest(false),proposed,"Accepted photo differs from its preview");
  record.accepted = await exportPNG(row.alias+"-accepted");
  await page.getByRole("button",{name:"撤销",exact:true}).click();
  assert.equal(await patchDigest(false),original,"Undo must restore preceding frame");
}
try {
  await page.goto(instance.url);
  await page.waitForFunction(()=>typeof E!=="undefined" && E.book?.source && E.analysis.method);
  for (const [i,r] of rows.entries()) {
    if (phase==="paint" && i!==2) continue;
    const record={alias:r.alias,...await openPhoto(r)};
    report.photos.push(record);
    if(i<spec.originals.length) {
      assert(record.faces>=1 && record.matte && record.landmarks.outerLips>=4);
      assert(record.landmarks.leftEye>=4 && record.landmarks.rightEye>=4);
    }
    record.original=await exportPNG(r.alias+"-original");
    assert.equal(record.original.width,r.width);assert.equal(record.original.height,r.height);
    if (i<spec.originals.length && phase==="full") {
      await dressPhoto(r,i,record);
      if (i===2) await paintLocalEdit(r,record);
    } else if (phase==="paint") await paintLocalEdit(r,record);
    if(i<spec.originals.length || ["9x16","16x9","panorama","exif6"].includes(r.alias)) await shot(r.alias+"-fit");
    await writeFile(join(out,"portrait-results.json"),JSON.stringify(report,null,2));
    console.log(r.alias,record.dimensions.join("x"),record.faces,"faces",record.direction?.mode||"fit");
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.foreignRequests,[]);
  report.passed=true;
} catch(error) {
  report.error=String(error); await shot("failure").catch(()=>{}); throw error;
} finally {
  await writeFile(join(out,"portrait-results.json"),JSON.stringify(report,null,2));await browser.close();
}
