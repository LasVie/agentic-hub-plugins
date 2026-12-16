// Private photo QA. Read case-specific goals and control values from a local JSON file.
// The independent controls are exercised via their production slider listeners.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {once} from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync,spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {startFilm} from "./workspace-film.mjs";
import {privateOutput} from "./private-output.mjs";

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PACKAGE ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [specFile, output, deployment, mode] = process.argv.slice(2);
assert(specFile && output, "Supply a local cases.json and a new private output directory.");
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const previous = process.env.LUMALOP_PREVIOUS_PORTRAITS;
if(previous) assert(!(await fs.realpath(previous)).startsWith(repository + path.sep),"Use private comparison files outside the repository.");
const cases = JSON.parse(await fs.readFile(specFile,"utf8"));
const out = await privateOutput(output);
const report = {surface:"", started:new Date().toISOString(), faces:[], errors:[], foreignRequests:[]};
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const payload = process.env.LUMALOP_PAYLOAD || path.resolve(repository, "apps/lumalop/lumalop");
const release = process.env.LUMALOP_RELEASE_ZIP;
let server, url, browser, installed;
if (deployment) {
  installed = JSON.parse(await fs.readFile(deployment, "utf8"));
  const running = installed.instance || installed.running?.find(item => item.app_id === installed.app && item.state === "running");
  const appId = installed.appId || installed.app;
  assert(appId && running?.state === "running" && running.app_id === appId,
    "Supply the running instance from the matching local registration.");
  if (installed.name) assert.equal(installed.name, "绒光修图 · LumaLop");
  url = running.url;
  report.surface = "Registered LumaLop WorkSwarm service opened in isolated Chromium";
  const archiveHash = release ? sha(await fs.readFile(release)) : null;
  if(installed.packageSHA256 && archiveHash) assert.equal(installed.packageSHA256,archiveHash,"Installed and test ZIP hashes must match.");
  report.sha256 = installed.packageSHA256 || archiveHash;
  report.instance = running.instance_id;
} else {
  const python = "import sys; sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'private-retouch'},'local-test');print(s.server_port,flush=True);s.serve_forever()";
  server = spawn(process.env.PYTHON || "python3", ["-B","-c",python,path.join(payload,"scripts")],
    {env:{PATH:process.env.PATH,HOME:process.env.HOME},stdio:["ignore","pipe","pipe"]});
  server.stderr.on("data", data => process.stderr.write(data));
  const [port] = await once(server.stdout,"data");
  url = "http://127.0.0.1:"+String(port).trim()+"/index.html";
  report.surface = "Local isolated editor and native Apple Vision; manual controls";
}
const origin = new URL(url).origin;
assert.equal(new URL(url).hostname,"127.0.0.1");
try {
  browser = await chromium.launch({channel:"chrome",headless:true,
    args:["--disable-background-networking","--disable-component-update","--enable-unsafe-swiftshader"]});
  const context = await browser.newContext({viewport:{width:1480,height:950},acceptDownloads:true});
  await context.route(/^https?:/, route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.foreignRequests.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem("lumalop-quiet","true");
    sessionStorage.setItem("lumalop-intro","1");
  });
  const page=await context.newPage();
  page.on("pageerror", e=>report.errors.push(String(e)));
  await page.goto(url);
  report.served = {};
  const servedFiles=installed?.servedStatic || ["engine.js","document.js","studio.js","assistant.js","tools-ui.js","quality-review.js"];
  for(const name of servedFiles){
    const response=await context.request.get(new URL(name,url).toString());
    if (!installed?.servedStatic && !release && !response.ok()) continue;
    assert(response.ok(),"Could not verify the actual served file: "+name);
    report.served[name]=sha(await response.body());
    if(installed?.files) assert.equal(report.served[name],installed.files[name],"Served file differs from installation receipt: "+name);
    if(release) assert.equal(report.served[name],sha(execFileSync("unzip",["-p",release,"*/lumalop/"+name],{maxBuffer:16*1024*1024})),"Served file differs from candidate ZIP: "+name);
  }
  await page.waitForFunction(()=>typeof E!=="undefined" && E.analysis?.method);
  async function exportPhoto(name,row) {
    await page.locator('header [data-action="export"]').click();
    await page.getByLabel("文件格式").selectOption("png");
    const ready=page.waitForEvent("download");
    await page.getByRole("button",{name:"保存图像",exact:true}).click();
    const file=path.join(out,name+".png");
    const download=await ready;
    const bytes=await fs.readFile(await download.path());
    const prior=previous && path.join(previous,path.basename(file));
    let linked=false;
    if(prior){
      try {
        if(bytes.equals(await fs.readFile(prior))) { await fs.link(prior,file);linked=true; }
      } catch(error) { if(!["ENOENT","EXDEV","ENOTSUP"].includes(error.code)) throw error; }
    }
    if(!linked) await fs.writeFile(file,bytes,{flag:"wx"});
    assert.equal(bytes.readUInt32BE(16),row.width);
    assert.equal(bytes.readUInt32BE(20),row.height);
    return {file:path.basename(file),sha256:sha(bytes)};
  }
  async function sliders(params){
    for (const [key,value] of Object.entries(params)){
      await page.evaluate(k=>openParameter(k),key);
      const r=page.locator('[data-parameter="'+key+'"] input');
      assert.equal(await r.count(),1,"Missing "+key+" control");
      // Range.fill issues a genuine input and change, including for disclosures.
      await r.fill(String(value));
      assert.equal(await r.inputValue(),String(value),key+" range");
    }
  }
  for(const row of cases){
    assert.match(row.alias,/^[a-zA-Z0-9_-]+$/);
    assert.equal(sha(await fs.readFile(row.path)),row.sha256);
    await page.locator("#sourceInput").setInputFiles(row.path);
    await page.waitForFunction(n=>src()?.name===n && E.analysis.method==="apple-vision",path.basename(row.path),{timeout:45000});
    const entry=await page.evaluate(()=>{const f=E.analysis.faces[E.book.state.face];return {
      faceBox:f?.bbox,landmarks:f?.points,method:E.analysis.method,
      personMaskSize:E.analysis.personMask ? [E.analysis.personMask.width,E.analysis.personMask.height] : null,
      source:[src().img.naturalWidth,src().img.naturalHeight]};
    });
    assert(entry.landmarks?.leftEye?.length && entry.landmarks?.rightEye?.length);
    assert.deepEqual(entry.source,[row.width,row.height]);
    entry.alias=row.alias;entry.goal=row.brief;entry.style=row.style;
    if(mode === "baseline") {
      await sliders({skinSmooth:22,skinTone:0});
      const jpeg=await page.evaluate(()=>rawRender(930,false).edited.toDataURL("image/jpeg",.95).split(",")[1]);
      await fs.writeFile(path.join(out,row.alias+"-prior-smoothing.jpg"),Buffer.from(jpeg,"base64"));
      entry.baseline={skinSmooth:22,comment:"Single conservative smoothing control on the preceding editor"};
      report.faces.push(entry);console.log(row.alias,"baseline");continue;
    }
    entry.original=await exportPhoto(row.alias+"-original",row);
    await page.locator("#refInput").setInputFiles(row.refs);
    await page.waitForFunction(n=>E.book.state.refs.length===n,row.refs.length);
    entry.reference=await page.evaluate(()=>{
      const R=E.book.state.refs, M=src().metrics;
      return {photoWarm:M.warm,photoLuma:M.luma,
        targetWarm:LumaInsights.referenceMix(R,"color","warm",M.warm).target,
        targetLuma:LumaInsights.referenceMix(R,"light","luma",M.luma).target,
        sources:R.map(r=>({name:E.book.library.get(r.id).name,role:r.role,weight:r.weight}))};
    });
    if(deployment && mode==="review" && row.creativeIntent){
      const result=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" &&
        r.request().postDataJSON()?.intent===row.creativeIntent && r.status()!==429,{timeout:90000});
      await page.locator("#chatInput").fill(row.creativeIntent);
      await page.locator("#chatSend").click();
      const response=await result, intentReceipt=await response.json();
      assert(response.ok(),JSON.stringify(intentReceipt));
      await page.waitForFunction(id=>E.lastReceipt?.requestId===id,intentReceipt.requestId);
      assert.equal(await page.evaluate(()=>E.book.state.intent),row.creativeIntent);
      entry.creativeIntent={text:row.creativeIntent,request:intentReceipt.requestId,choice:intentReceipt.choice};
      await page.locator("#aiProposal").getByRole("button",{name:"略过",exact:true}).click();
    }
    const ref=entry.reference;
    const bounded=(n,cap)=>Math.round(Math.max(-cap,Math.min(cap,n)));
    // A small input-specific transfer accompanies the chosen photographic treatment.
    const grade={...row.grade,temperature:(row.grade.temperature||0)+bounded((ref.targetWarm-ref.photoWarm)*.12,6),
      brightness:(row.grade.brightness||0)+bounded((ref.targetLuma-ref.photoLuma)*.065,4)};
    await sliders(row.local);
    entry.local=await exportPhoto(row.alias+"-local",row);
    await sliders(grade);
    if(row.hsl){
      await page.getByRole("tab",{name:"调色",exact:true}).click();
      const panel=page.locator("#controls details").filter({has:page.getByText("HSL 分色",{exact:true})});
      await panel.locator("summary").click();
      for (const [color,values] of Object.entries(row.hsl)){
        await panel.getByRole("combobox").selectOption(color);
        for (const [field,value] of Object.entries(values)) {
          const label={hue:"色相",saturation:"饱和",lightness:"明度"}[field];
          await panel.getByRole("slider",{name:label,exact:true}).fill(String(value));
        }
      }
    }
    entry.graded=await exportPhoto(row.alias+"-style",row);
    entry.applied=await page.evaluate(()=>({...E.book.state.params}));
    if(deployment && mode==="review"){
      const details=page.locator("#qualityReview");
      const film = report.faces.length===0 ? await startFilm(page,out,"portrait-quality-review.mp4") : null;
      if (!await details.evaluate(node=>node.open)) await details.locator("summary").click();
      const region=details.locator("[data-quality-region=cheeks]");
      await region.click();
      if(film) await page.waitForTimeout(1000); // A readable view of the measured BEFORE/AFTER patches.
      const ready=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/assist" &&
        r.request().postDataJSON()?.event==="insight-review" && r.status()!==429,{timeout:90000});
      await details.getByRole("button",{name:"请搭档复核"}).click();
      const response=await ready, receipt=await response.json();
      assert(response.ok(),JSON.stringify(receipt));
      const request=response.request().postDataJSON();
      assert(!JSON.stringify(request).includes("data:image/"),"Role review should receive on-device measurements only.");
      assert(receipt.requestId && receipt.sessionId && request.revision===receipt.revision);
      assert(request.evidence.some(v=>v.id==="proof_frame") && request.evidence.some(v=>v.id==="proof_cheeks"));
      assert(request.candidates.some(v=>v.id===receipt.choice));
      if(row.creativeIntent) assert.equal(request.savedIntent,row.creativeIntent);
      await page.waitForFunction(id=>E.lastReceipt?.requestId===id,receipt.requestId);
      entry.review={request:receipt.requestId, session:receipt.sessionId, choice:receipt.choice, cited:receipt.evidence,
        facts:request.evidence.filter(f=>f.id.startsWith("proof_")), candidates:request.candidates.map(v=>v.id)};
      if(receipt.reviewFocus){
        assert.notEqual(receipt.requestId,receipt.reviewFocus.requestId);
        assert(request.evidence.some(f=>f.id===receipt.reviewFocus.evidenceId));
        entry.review.focus=receipt.reviewFocus;
      }
      await page.screenshot({path:path.join(out,row.alias+"-quality-review.jpg"),type:"jpeg",quality:87});
      if(film){
        await page.waitForTimeout(1600); // Keep the actual role decision readable in the recording.
        entry.recording=await film();
      }
      const editable=await page.evaluate(()=>Boolean(E.draft && Object.keys(E.draft.edits || {}).length));
      if(editable){
        await page.locator("#aiProposal").getByRole("button",{name:"采用",exact:true}).click();
        assert.deepEqual(await page.evaluate(()=>({...E.book.state.params})),{...entry.applied,...receipt.edits});
        entry.review.alternative=await exportPhoto(row.alias+"-role-alternative",row);
        assert.notEqual(entry.review.alternative.sha256,entry.graded.sha256,"A chosen adjustment must change the exported photo");
        await page.getByRole("button",{name:"撤销",exact:true}).click();
        assert.deepEqual(await page.evaluate(()=>({...E.book.state.params})),entry.applied);
      }
    }
    assert.notEqual(entry.original.sha256,entry.local.sha256,"Local pass changed no pixels");
    assert.notEqual(entry.local.sha256,entry.graded.sha256,"Style pass changed no pixels");
    assert(!entry.applied.reshape,"Original facial geometry must be retained.");
    assert.equal(sha(await fs.readFile(row.path)),row.sha256);
    report.faces.push(entry);
    await fs.writeFile(path.join(out,"results.json"),JSON.stringify(report,null,2));
    console.log(row.alias,row.width+"×"+row.height,"natural and graded exports");
  }
  assert.equal(report.faces.length,cases.length);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.foreignRequests,[]);
  report.passed=true;
} catch(error) { report.error=String(error);throw error; }
finally {await fs.writeFile(path.join(out,"results.json"),JSON.stringify(report,null,2));await browser?.close();if(server)server.kill();}
