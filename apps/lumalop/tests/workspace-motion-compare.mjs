// Side-by-side captures of two actual App versions opening the same photograph.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {setTimeout as sleep} from "node:timers/promises";

const [prior,current,out]=process.argv.slice(2);
assert.equal(new URL(current).hostname,"127.0.0.1");
await mkdir(out,{recursive:false});
const tmp=await mkdtemp(path.join(tmpdir(),"lumalop-compare-"));
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const boot="import sys;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'comparison'},'test');print(s.server_port,flush=True);s.serve_forever()";
const server=spawn("python3",["-B","-c",boot,path.resolve(prior,"scripts")]);
let browser;
try {
  const [port]=await once(server.stdout,"data");
  const addresses=["http://127.0.0.1:"+Number(port)+"/index.html",current];
  browser=await chromium.launch({channel:"chrome",headless:true});
  const viewport={width:1728,height:960};
  const pages=await Promise.all(addresses.map(async url=>{
    const page=await browser.newPage({viewport});
    await page.addInitScript(()=>localStorage.setItem("lumalop-quiet","true"));
    await page.goto(url);
    await page.waitForFunction(()=>E.analysis.faces?.length && document.querySelector(".ref-tile"));
    await page.locator("#intro").waitFor({state:"hidden"});
    return page;
  }));
  await sleep(450);
  const layout = await Promise.all(pages.map(async (page,index)=>{
    await page.screenshot({path:path.join(out,index?"after.png":"before.png")});
    return page.evaluate(()=>{
      const thread=document.querySelector(".conversation-scroll");
      const inspector=document.getElementById("controls");
      const bottom=node=>node.getBoundingClientRect().bottom;
      const controls=[...inspector.children].filter(node=>node.getBoundingClientRect().height>0);
      const state={photo:E.book.library.get(E.book.source).name, refs:E.book.state.refs.length,revision:E.book.at};
      return {...state,
        emptyToolHeight:Math.max(0,Math.round(bottom(inspector)-bottom(controls.at(-1)))),
        freeConversationHeight:Math.max(0,Math.round(bottom(thread)-bottom(thread.querySelector(".current-insight")))),
        promptVisible:document.querySelector("#chatInput").getBoundingClientRect().bottom<=innerHeight};
    });
  }));
  assert.equal(layout[0].photo,layout[1].photo);
  assert.ok(layout[1].emptyToolHeight<layout[0].emptyToolHeight);
  assert.ok(layout[1].freeConversationHeight<layout[0].freeConversationHeight);
  const hashes=[new Set(),new Set()];
  const start=performance.now();
  const frames=30;
  for(let i=0;i<frames;i++){
    await sleep(Math.max(0,start+i*200-performance.now()));
    await Promise.all(pages.map(async (page,j)=>{
      const file=path.join(tmp,j+"-"+String(i).padStart(3,"0")+".jpg");
      const bytes=await page.screenshot({path:file,type:"jpeg",quality:75});
      hashes[j].add(createHash("sha256").update(bytes).digest("hex"));
    }));
  }
  const elapsed=performance.now()-start;
  assert.ok(hashes.every(set=>set.size>3));
  const filter="[0:v]scale=864:480[a];[1:v]scale=864:480[b];[a][b]hstack=inputs=2";
  execFileSync("ffmpeg",["-loglevel","error","-framerate","5","-i",path.join(tmp,"0-%03d.jpg"),"-framerate","5","-i",path.join(tmp,"1-%03d.jpg"),"-filter_complex",filter,"-r","15","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart",path.join(out,"idle-before-after.mp4")]);
  await writeFile(path.join(out,"comparison.json"),JSON.stringify({viewport,layout,sourceFrames:frames,distinctFrames:hashes.map(s=>s.size),elapsedMs:Math.round(elapsed),order:["previous archive","current registered WorkSwarm service"],mode:"Local App in two isolated Chromium contexts, quiet preference, no role calls"},null,2)+"\n");
} finally {
  await browser?.close(); server.kill();
  await rm(tmp,{recursive:true}); // Exclusively owned frame spool created above.
}
