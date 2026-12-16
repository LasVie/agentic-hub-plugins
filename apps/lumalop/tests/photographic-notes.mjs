// Exercise photographic coordinates and cross-surface behavior through the App.
// Native Vision runs locally. The deliberate busy response tests recovery only.
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PATH || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const [url,folder]=process.argv.slice(2);
assert.equal(new URL(url).hostname,"127.0.0.1");await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:"chrome",headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
const report={url,errors:[],layouts:[],framing:[],shapes:[]};
page.on("pageerror",e=>report.errors.push(e.message));
await page.addInitScript(()=>{localStorage.setItem("lumalop-quiet","true");sessionStorage.setItem("lumalop-intro","1");});
let visionRequests=0;
await page.route("**/api/vision",async route=>{
  visionRequests++;
  if(visionRequests===1) return route.fulfill({status:429,contentType:"application/json",body:'{"error":"本机图像分析正忙。"}'});
  return route.continue();
});
async function settle() {
  await page.waitForFunction(()=>!E.paintFrame && $("preview").width>1);
  // Resizing reflows the companion contact sheet and stage independently.
  // Wait for four consecutive identical frames before comparing DOM geometry.
  await page.evaluate(()=>new Promise(resolve=>{
    let prev="",same=0;
    function frame(){
      const key=["stage","preview","photoNoteDetail","photoNotes"].map(id=>JSON.stringify($(id).getBoundingClientRect().toJSON())).join();
      same=key===prev && !E.paintFrame ? same+1:0;prev=key;
      if(same>=4)resolve();else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
}
const clickRegion=()=>page.locator("#photoNotes [data-note=lips]").click();
const geom=()=>page.evaluate(()=>{
  const n=LumaNotes.available().find(n=>n.kind==="lips");
  const button=$("photoNotes").querySelector("[data-note=lips]");
  const circle=$("photoNotes").querySelector("circle.on");
  if(!n || !button || !circle) return null;
  const stage=$("photoNotes").getBoundingClientRect(), photo=$("preview").getBoundingClientRect(), b=button.getBoundingClientRect();
  const px=+circle.getAttribute("cx")+stage.left, py=+circle.getAttribute("cy")+stage.top;
  const back=pointer({clientX:px,clientY:py}), expectedX=photo.left+n.frameX*photo.width,expectedY=photo.top+n.frameY*photo.height;
  return {px,py,error:Math.hypot(px-expectedX,py-expectedY),sourceError:Math.hypot(n.x-back[0],n.y-back[1]),
    within:b.left>=stage.left-1 && b.right<=stage.right+1 && b.top>=stage.top-1 && b.bottom<=stage.bottom+1,
    bounds:[stage.x,stage.y,stage.width,stage.height,b.x,b.y,b.width,b.height],source:[n.x,n.y],frame:[n.frameX,n.frameY],sheet:[photo.width,photo.height],buttons:$("photoNotes").querySelectorAll("button").length};
});
try {
  await page.goto(url);
  await page.waitForFunction(()=>window.LumaNotes?.available().some(n=>n.kind==="lips"),{timeout:30000});
  assert.ok(visionRequests>=2);report.native429Recovered=true;
  await clickRegion();await settle();
  assert.ok(await page.locator("#photoNoteDetail").isVisible());
  const base=await geom();assert.ok(base && base.error<1 && base.sourceError<.004);
  report.baseline=base;await page.screenshot({path:join(folder,"annotated-original.png")});
  // CSS-only regression. This is distinct from a genuine assistant receipt.
  const processingSelector=()=>page.evaluate(()=>{
    const layer=$("photoNotes");layer.classList.add("note-thinking");
    const element=layer.querySelector("path:not(.on)"), name=getComputedStyle(element).animationName;
    layer.classList.remove("note-thinking");
    return name;
  });
  report.flowingLineStyle={active:await processingSelector()};
  await page.emulateMedia({reducedMotion:"reduce"});
  report.flowingLineStyle.reduced=await processingSelector();
  await page.emulateMedia({reducedMotion:"no-preference"});
  assert.deepEqual(report.flowingLineStyle,{active:"note-flow",reduced:"none"});
  for(const [width,height] of [[390,844],[1000,760],[1440,900]]) {
    await page.setViewportSize({width,height});await settle();
    const g=await geom();
    assert.ok(g && g.within && g.error<1,JSON.stringify({width,g}));
    report.layouts.push({width,height,...g});
  }
  for(const [rotation,crop,straighten] of [[90,"square",0],[270,"portrait",3],[180,"wide",-4],[0,"original",0]]) {
    await page.evaluate(([rotation,crop,straighten])=>{
      Object.assign(E.book.state,{rotation,crop,straighten});commit("校验取景坐标","");render();
    },[rotation,crop,straighten]);await settle();
    const has=await page.evaluate(()=>LumaNotes.available().some(n=>n.kind==="lips"));
    if(!has) {report.framing.push({rotation,crop,straighten,clipped:true});continue;}
    await page.evaluate(()=>LumaNotes.select("lips",false));await settle();const g=await geom();
    assert.ok(g && g.error<1 && g.sourceError<.006,JSON.stringify({crop,g}));report.framing.push({rotation,crop,straighten,...g});
  }
  await page.locator("#zoom").click();await settle();await page.locator("#zoom").press("ArrowRight");await settle();
  const pan=await geom();assert.ok(pan && pan.error<1 && pan.sourceError<.003);report.zoomPan=pan;
  await page.locator("#zoom").click();await settle();
  await page.locator("#compare").click();await settle();assert.equal(await page.locator("#photoNotes").isVisible(),false);
  await page.locator("#compare").click();await settle();
  await page.locator("#referenceView").click();await settle();
  assert.ok(await page.locator("#referenceMonitor").isVisible());const split=await geom();
  assert.ok(split && split.error<1 && split.within);report.split=split;
  await page.locator("#closeReference").click();
  const exported=()=>page.evaluate(()=>rawRender(0x7fffffff,true).edited.toDataURL());
  const withNotes=await exported();
  await page.locator("#photoNotesToggle").click();await settle();
  assert.equal(await page.locator("#photoNotes").isVisible(),false);assert.equal(await exported(),withNotes);
  report.cleanExport=true;await page.locator("#photoNotesToggle").click();await settle();
  const checkToneGrid=()=>page.evaluate(()=>{
    const drawn=D.create(18,18),g=D.ctx(drawn);g.drawImage($("preview"),0,0,18,18);
    const raw=g.getImageData(0,0,18,18).data, luma=(col,row)=>{
      const i=(row*18+col)*4;return .2126*raw[i]+.7152*raw[i+1]+.0722*raw[i+2];
    }, ordered=[];
    for(let y=1;y<17;y++)for(let x=1;x<17;x++)ordered.push(luma(x,y));
    ordered.sort((a,b)=>a-b);
    return ["light","dark"].map((kind,i)=>{
      const n=LumaNotes.available().find(n=>n.kind===kind);
      return {kind,x:n.frameX,y:n.frameY,value:luma(Math.floor(n.frameX*18),Math.floor(n.frameY*18)),
        expected:ordered[Math.floor((ordered.length-1)*(i?.08:.92))]};
    });
  });
  report.editToneAnchors=[await checkToneGrid()];
  await page.evaluate(()=>{Object.assign(E.book.state.params,{sideLight:-94,contrast:38});E.book.state.crop="square";render();});await settle();
  report.editToneAnchors.push(await checkToneGrid());
  assert.ok(report.editToneAnchors.flat().every(n=>n.value===n.expected));
  assert.notDeepEqual(report.editToneAnchors[0].map(n=>[n.x,n.y]),report.editToneAnchors[1].map(n=>[n.x,n.y]));
  await page.evaluate(()=>{E.book.state.params.reshape=60;render();});await settle();
  assert.equal(await page.evaluate(()=>LumaNotes.available().some(n=>n.kind==="lips")),false);
  for(const [w,h] of [[1001,1001],[750,1000],[800,1000],[600,900],[540,960],[960,720],[900,600],[960,540],[1800,350],[220,1050]]) {
    await page.evaluate(async([w,h])=>{
      const image=await D.loadImg("assets/blue-hour.jpg"), c=D.create(w,h),g=D.ctx(c);
      const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight);g.drawImage(image,(w-image.naturalWidth*scale)/2,(h-image.naturalHeight*scale)/2,image.naturalWidth*scale,image.naturalHeight*scale);
      const b=new D.Book();b.source=b.put(await D.asset(c.toDataURL("image/jpeg"),"取景比例"));b.push("原比例");await installBook(b,"导入校验照片");render();
    },[w,h]);await settle();
    const d=await page.evaluate(()=>{const r=$("sheet").getBoundingClientRect(),s=$("stage").getBoundingClientRect(),out=rawRender(1e7,false).edited;
      return {export:[out.width,out.height],width:r.width,height:r.height,stage:[s.width,s.height],surround:$("stage").dataset.surround,
        full:r.left>=s.left-1 && r.right<=s.right+1 && r.top>=s.top-1 && r.bottom<=s.bottom+1,overflow:document.documentElement.scrollWidth-innerWidth};});
    assert.deepEqual(d.export,[w,h]);assert.ok(d.full && d.overflow<2 && Math.abs(d.width/d.height-w/h)<.02,JSON.stringify(d));
    report.shapes.push({w,h,...d});
    if(w===1800) await page.screenshot({path:join(folder,"panoramic.png")});
  }
  report.exif=[];
  for(const orientation of [2,6,8]) {
    const result=await page.evaluate(async orientation=>{
      const c=D.create(180,120);
      D.ctx(c).drawImage(await D.loadImg("assets/blue-hour.jpg"),0,0,c.width,c.height);
      const jpeg=await new Promise(resolve=>c.toBlob(resolve,"image/jpeg",.96));
      const bytes=new Uint8Array(await jpeg.arrayBuffer());
      // Insert only a TIFF IFD orientation tag after JPEG SOI. Keeping the
      // existing entropy stream lets us compare against the decoded source.
      const tag=Uint8Array.from([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0]);
      const file=new File([bytes.subarray(0,2),tag,bytes.subarray(2)],"带方向.jpg",{type:"image/jpeg"});
      const untagged=await D.loadImg(await D.fileURL(new File([jpeg],"未旋转.jpg",{type:"image/jpeg"})));
      await openPhoto(file);render();
      const picture=src().img, decoded=D.resized(picture,200), reference=D.resized(untagged,200);
      const x=40,y=31;
      const [X,Y]=orientation===2?[179-x,y]:orientation===6?[119-y,x]:[y,179-x];
      const px=(canvas,a,b)=>Array.from(D.ctx(canvas).getImageData(a,b,1,1).data).slice(0,3);
      const exported=rawRender(1e7,false).edited;
      return {orientation,dimensions:[picture.naturalWidth,picture.naturalHeight],export:[exported.width,exported.height],
        sourceColor:px(reference,x,y),orientedColor:px(decoded,X,Y)};
    },orientation);await settle();
    const dimensions=orientation===2?[180,120]:[120,180];
    assert.deepEqual(result.dimensions,dimensions);assert.deepEqual(result.export,dimensions);
    assert.deepEqual(result.orientedColor,result.sourceColor);report.exif.push(result);
  }
  assert.deepEqual(report.errors,[]);report.passed=true;
} finally {await writeFile(join(folder,"photographic-notes.json"),JSON.stringify(report,null,2));await browser.close();}
