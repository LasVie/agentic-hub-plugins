/* Test FLUX generation, preserved face, hair and hand detail, painted protection,
   and reopening on an isolated loopback editor using the bundled flower portrait. */
import { generateDemo } from "./local-generation.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = new URL(process.argv[2]);
assert(url.protocol === "http:" && url.hostname === "127.0.0.1");
const source = path.join(process.env.LUMALOP_PAYLOAD || path.join(root,"lumalop"), "assets/flower-portrait.jpg");
const sha = (data) => createHash("sha256").update(data).digest("hex");
const outputRoot = path.join(root, "test-packages");
await fs.mkdir(outputRoot, {recursive:true});
const output = process.env.LUMALOP_EVIDENCE || await fs.mkdtemp(path.join(outputRoot, "flux-protection-"));
if (process.env.LUMALOP_EVIDENCE) await fs.mkdir(output);
console.log("FLUX check output", output);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--disable-background-networking", "--disable-component-update", "--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 820}});
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem("lumalop-quiet", "true"));
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.protocol === "http:" || u.protocol === "https:") {
      if (u.origin !== url.origin || u.pathname === "/api/assist") {
        errors.push("Unexpected request: " + u.pathname);
        return r.abort();
      }
    }
    return r.continue();
  });
  await page.goto(url.href);
  await page.waitForFunction(() => !!src() && !!E.analysis.method);
  await page.locator("#sourceInput").setInputFiles(source);
  await page.waitForFunction((name) => src()?.name === name && !!E.analysis.method, path.basename(source));
  assert.equal(await page.evaluate(() => E.analysis.faces?.length), 1);
  const { raw, receipt } = await generateDemo(page, "flux");
  const project = await page.evaluate(async ({data, receipt}) => {
    const layer = await D.asset("data:image/png;base64," + data, "实测 FLUX 图层");
    layer.receipt = receipt;
    const state = E.book.state;
    state.gen = E.book.put(layer);
    state.genOpacity = 100;
    state.genProtectionScope = "subject";
    state.genMatte = await captureSubjectMatte(E.book, state, E.analysis.personMask);
    state.genFaceRegions = E.analysis.faces.map((f) => ({
      bbox: {...f.bbox}, points: {faceContour: D.copy(f.points.faceContour)},
    }));
    state.generationReceipt = receipt;
    E.book.version("FLUX 原始模型结果 · 自动面部保护");
    return E.book.serialize();
  }, {data: raw.toString("base64"), receipt});
  // Hold new Vision output so the reopened project proves that its saved matte is sufficient.
  let releaseVision;
  const gate = new Promise((resolve) => {releaseVision=resolve;});
  await page.route("**/api/vision", async r=>{await gate;r.continue().catch(()=>{});});
  await page.locator("#projectInput").setInputFiles({
    name: "实测精细生成.lumalop",mimeType:"application/json",buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.waitForFunction(() => E.book.state.gen && !E.analysis.method && E.book.state.genMatte);
  const noAnalysis=await page.evaluate(() => {
    const a=rawRender(512,false).edited, p=D.ctx(a).getImageData(0,0,a.width,a.height);
    return {width:a.width,height:a.height,check: p.data.reduce((s,n,i)=>s+((i%521)+1)*n,0)};
  });
  releaseVision();
  await page.waitForFunction(() => !!E.analysis.method);
  const sameAfter=await page.evaluate(() => {
    const a=rawRender(512,false).edited, p=D.ctx(a).getImageData(0,0,a.width,a.height);
    return p.data.reduce((s,n,i)=>s+((i%521)+1)*n,0);
  });
  assert.equal(noAnalysis.check,sameAfter);
  await page.getByRole("tab", {name: "局部"}).click();
  await page.getByRole("button", {name: "保护笔",exact:true}).click();
  for (const [name, value] of [["笔刷半径", 102],["笔刷羽化", 10]]) {
    await page.getByRole("slider", {name, exact: true}).evaluate((el, value) => {
      el.value = String(value);
      el.dispatchEvent(new Event("input", {bubbles:true}));
      el.dispatchEvent(new Event("change", {bubbles:true}));
    }, value);
  }
  const area = await page.locator("#overlay").boundingBox();
  await page.mouse.click(area.x + area.width * 0.16, area.y + area.height * 0.50);
  await page.waitForFunction(() => E.book.state.strokes.length === 1);
  const result = await page.evaluate(() => {
    const s = E.book.state;
    const { orig, edited } = rawRender(512, false);
    const w=orig.width, h=orig.height;
    const raw=D.create(w,h);D.ctx(raw).drawImage(E.book.library.get(s.gen).img,0,0,w,h);
    const pixels = (c) => D.ctx(c).getImageData(0, 0, w, h).data;
    const [a,b,c] = [orig,raw,edited].map(pixels);
    const face = pixels(LumaEngine.regionMask(s.genFaceRegions[0], "face", w, h));
    const marked = pixels(generatorProtect(w,h,getRegionMask(w,h)));
    const personMatte = D.create(w,h);
    D.ctx(personMatte).drawImage(E.book.library.get(s.genMatte).img,0,0,w,h);
    const matte=pixels(personMatte);
    const regions = Object.fromEntries(["subjectCore","forehead","hand","neck","hair","painted","distant"].map((k) =>
      [k, {n:0, rawDelta:0, finalDelta:0, rawChanged:0, finalChanged:0, finalMax:0, equalityToRaw:0}]));
    for(let i=0; i<a.length; i+=4) {
      const n=i/4,x=n%w,y=Math.floor(n/w);
      const painted=(x-w*.16)**2+(y-h*.5)**2 < 18**2 && matte[i+3]===0;
      const away=face[i+3]===0 && marked[i+3]===0;
      const rect=(x0,y0,x1,y1)=>x>=x0&&x<x1&&y>=y0&&y<y1;
      const regionsHere=[["forehead",rect(238,45,264,60)],["hand",rect(275,161,299,202)],["neck",rect(323,231,343,251)],["hair",rect(341,120,357,170)],["painted",painted]];
      for(const [key,on] of [["subjectCore",matte[i+3]===255],...regionsHere,["distant",away]]) {
        if(!on) continue;
        const r=regions[key];r.n++;
        let maxRaw=0,maxFinal=0,rawVsFinal=0;
        for(let k=0;k<3;k++) {
          const rd=Math.abs(a[i+k]-b[i+k]),fd=Math.abs(a[i+k]-c[i+k]);
          r.rawDelta+=rd;r.finalDelta+=fd;
          maxRaw=Math.max(maxRaw,rd);maxFinal=Math.max(maxFinal,fd);
          rawVsFinal=Math.max(rawVsFinal,Math.abs(b[i+k]-c[i+k]));
        }
        r.rawChanged+=maxRaw>0;r.finalChanged+=maxFinal>0;r.finalMax=Math.max(r.finalMax,maxFinal);
        r.equalityToRaw+=rawVsFinal===0;
      }
    }
    for(const r of Object.values(regions)) {
      r.rawMeanAbsoluteRGB=+(r.rawDelta/(3*r.n)).toFixed(3);
      r.protectedMeanAbsoluteRGB=+(r.finalDelta/(3*r.n)).toFixed(3);
      delete r.rawDelta;delete r.finalDelta;
    }
    const board = D.create(1256,682);
    const g=D.ctx(board);
    g.fillStyle="#171c28";g.fillRect(0,0,board.width,board.height);
    g.textBaseline="top";g.fillStyle="#ffffff";g.font="600 23px sans-serif";
    g.fillText("同一张原片 · 局部保护实测",18,13);
    const labels=["原始照片","FLUX 原始输出","原片人物 · 手绘保护"];
    const sources=[orig,raw,edited];
    for(let j=0;j<3;j++) {
      const x=18+j*413;g.font="600 17px sans-serif";g.fillStyle="#d5dfea";g.fillText(labels[j],x,52);
      g.drawImage(sources[j],x,79,392,392*h/w);
      g.drawImage(sources[j],207,26,120,145,x,484,111,135);
      g.drawImage(sources[j],254,144,116,121,x+193,484,129,135);
      g.font="13px sans-serif";g.fillStyle="#e0e5ea";g.fillText("额头与五官",x,628);g.fillText("手与颈部",x+193,628);
    }
    g.fillStyle="#aebdd2";g.font="14px sans-serif";
    g.fillText("工作台示例 · 本机 FLUX 生成 · Apple Vision 人物分割和手绘保护 · 图层不透明度 100%",18,655);
    return {
      regions, protectionDefault: s.genProtectIdentity !== false, layerOpacity:s.genOpacity,
      regionCount:s.genFaceRegions.length, brush:s.strokes[0], analysis:E.analysis.method,scope:s.genProtectionScope,
      board:board.toDataURL("image/png").split(",")[1],protectedImage:edited.toDataURL("image/png").split(",")[1],
    };
  });
  assert(result.protectionDefault && result.layerOpacity===100 && result.regionCount===1);
  for(const key of ["subjectCore","forehead","hand","neck","hair","painted"]) {
    const m=result.regions[key];
    const restored = key === "subjectCore" || key === "painted" ? m.finalMax === 0 : m.protectedMeanAbsoluteRGB < 1;
    assert(m.n>300 && m.rawChanged>m.n*0.8 && restored,JSON.stringify({key,...m}));
  }
  const away=result.regions.distant;
  assert(away.n>25000 && away.finalChanged>away.n*0.9 && away.equalityToRaw===away.n);
  const scopeChecks=await page.evaluate(async () => {
    const s=E.book.state;
    const body=E.book.serialize(false);
    const included=body.assets.filter((a)=>a.id===s.genMatte).length;
    const reopened=await D.Book.open(body);
    const absent={...body,assets:body.assets.filter((a)=>a.id!==s.genMatte)};
    let blocked=false;
    try { await D.Book.open(absent); } catch (e) {blocked=e.message.includes("人物蒙版");}
    const raw=E.analysis.personMask;
    let missing;
    try {
      E.analysis.personMask=null;
      missing=generationMaskProblem("subject", {...s,genMatte:null});
    } finally { E.analysis.personMask=raw; }
    const old=s.genProtectionScope;
    s.genProtectionScope="face";
    const mask=generatorProtect(512,512,null),p=D.ctx(mask).getImageData(0,0,512,512).data;
    let feathered=0;
    for(let i=3;i<p.length;i+=4) if(p[i]>4 && p[i]<251)feathered++;
    s.genProtectionScope=old;
    return {included,refs:reopened.state.refs.length,stored:!!reopened.library.get(reopened.state.genMatte),
      rejectedMissingAsset:blocked,missingNativeMask:missing,faceOnlyTransitionPixels:feathered};
  });
  assert(scopeChecks.included===1 && scopeChecks.refs===0 && scopeChecks.stored && scopeChecks.rejectedMissingAsset);
  assert(scopeChecks.missingNativeMask.includes("未获得可靠的人物分割") && scopeChecks.faceOnlyTransitionPixels>500);
  await page.getByRole("tab",{name:"生成",exact:true}).click();
  const scope=page.locator("#controls").getByLabel("人物保护范围");
  assert.equal(await scope.inputValue(),"subject");
  await scope.selectOption("face");
  await page.waitForFunction(()=>E.book.state.genProtectionScope==="face");
  await scope.selectOption("subject");
  await page.waitForFunction(()=>E.book.state.genProtectionScope==="subject");
  scopeChecks.scopeControls=true;
  assert.deepEqual(errors,[]);
  const {board,protectedImage,...r}=result;
  for(const [name,b64] of [["original-raw-protected.png",board],["protected.png",protectedImage]]) {
    await fs.writeFile(path.join(output,name),Buffer.from(b64,"base64"));
  }
  const verification={packageSHA256:process.env.LUMALOP_RELEASE_SHA,sourceSHA256:sha(await fs.readFile(source)),
    rawSHA256:sha(raw),protectedSHA256:sha(Buffer.from(protectedImage,"base64")),model:receipt.model,
    observedSteps:receipt.observedSteps,seed:receipt.seed,preVisionReopenMatches:true,scopeChecks,
    method:"Restored the actual local FLUX result and saved Vision matte through .lumalop project import in isolated Chromium. A hand-painted mask also protects a patch of the background. All measurements compare decoded 8-bit sRGB pixels.",...r,errors};
  await fs.writeFile(path.join(output,"identity-and-brush.json"),JSON.stringify(verification,null,2)+"\n");
  console.log(JSON.stringify(r));
} finally {
  await browser.close();
}
