"""Check the shipped renderer in Chromium with real Apple Vision output."""
import argparse
import base64
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("LUMALOP_PAYLOAD", ROOT / "lumalop"))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

CHECK = """
(async () => {
  const idx = document.querySelector("#result"), img = new Image(), mask = new Image();
  async function image(source,url){source.src=url;await source.decode();return source;}
  function make(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
  function rot(c){return c.getContext('2d',{willReadFrequently:true});}
  function pixels(c){return rot(c).getImageData(0,0,c.width,c.height).data;}
  function stats(a,b,filter){let changed=0,max=0,total=0,count=0;for(let i=0;i<a.length;i+=4){
    if(filter && !filter(i/4))continue;const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
    if(d>1)changed++;max=Math.max(max,d);total+=d;count++;
  }return {changed,max,mean:+(total/count).toFixed(2)};}
  try{
    await image(img,photo); if(native.personMask)await image(mask,native.personMask);
    const w=320,h=Math.round(w*img.naturalHeight/img.naturalWidth),src=make(w,h),dst=make(w,h);rot(src).drawImage(img,0,0,w,h);
    const base=pixels(src),pm=make(w,h);const m=rot(pm);m.fillStyle='white';m.fillRect(0,0,w/2,h);
    const out={faces:native.faces.map(f=>({bbox:f.bbox,eye:f.points.leftEye?.length,lips:f.points.outerLips?.length})),nativeMatte:!!native.personMask,renderers:{}};
    const portraitOutputs={};
    for(const cpu of [false,true]){
      const cases={},opts={faces:native.faces,selectedFace:0,personMask:native.personMask?mask:null,forceCpu:cpu};
      function test(key,p,opts1={},filter){const r=LumaEngine.renderTo(dst,src,p,{...opts,...opts1});const a=pixels(dst);cases[key]={...stats(a,base,filter),backend:r.backend};return a;}
      test('neutral',{}); test('zero',{exposure:1,styleIntensity:0});const warm=test('warm',{exposure:.3,temperature:48});test('cool',{temperature:-49,contrast:15,grain:13});
      test('protected',{exposure:.8},{protectMask:pm},n=>n%w<w/2-2);test('openHalf',{exposure:.8},{protectMask:pm},n=>n%w>w/2+2);
      test('localOutside',{}, {localMask:pm,localParams:{exposure:1.1}},n=>n%w>w/2+2);
      test('localInside',{}, {localMask:pm,localParams:{exposure:1.1}},n=>n%w<w/2-2);
      for(const [key,p] of Object.entries({lip:{lip:90},skinSmooth:{skinSmooth:100},blush:{blush:85},eye:{eye:95},warp:{reshape:100},curve:{curves:{master:[[0,0],[.5,.65],[1,1]]}},hsl:{hsl:{red:{hue:40,saturation:70},orange:{lightness:60}}}}))test(key,p);
      const f=opts.faces[0].bbox;test('warpOutside',{reshape:100},{},n=>{const u=(n%w)/w,v=Math.floor(n/w)/h;return u<f.x-.05||u>f.x+f.w+.05||v<f.y-.05||v>f.y+f.h+.05;});
      const refined={toneEven:72,underEye:70,faceFill:55,spotFade:75,featureDetail:65,hairDetail:60};
      for(const key of Object.keys(refined)){
        const result=test(key,{[key]:refined[key]});
        if(cases[key].changed<1 && !['spotFade','hairDetail'].includes(key))throw Error(key+' had no visible pixels');
        if(cpu){const difference=stats(result,portraitOutputs[key]);if(difference.mean>1.4) throw Error(key+' fallback difference '+JSON.stringify(difference));}
        else portraitOutputs[key]=result;
      }
      test('noFaceRetouch',refined,{faces:[]});
      test('retouchProtected',refined,{protectMask:pm},n=>n%w<w/2-2);
      test('retouchOutside',refined,{},n=>Math.floor(n/w)/h>f.y+f.h*1.35);
      for(const key of ['noFaceRetouch','retouchProtected','retouchOutside'])if(cases[key].max!==0)throw Error(key+' changed untouched pixels');
      test('heal',{}, {healSpots:[{x:.52,y:.42,r:.055,sx:.37,sy:.45}]});
      for(const name of ['warm','cool','openHalf','localInside','lip','skinSmooth','blush','eye','warp','curve','hsl','heal'])if(cases[name].changed<5)throw Error(name+': no material change '+JSON.stringify(cases[name]));
      for(const name of ['neutral','zero','protected','localOutside','warpOutside'])if(cases[name].max>1)throw Error(name+': changed a protected region '+JSON.stringify(cases[name]));
      const region=LumaEngine.regionMask(opts.faces[0],'lips',w,h);if(!pixels(region).some((v,i)=>i%4===3&&v>128))throw Error('empty lip mask');
      const lipMask=pixels(region),plain=test('tintWithoutTexture',{lip:90});
      const textured=test('tintKeepingTexture',{lip:90,makeupTexture:100});
      let beforeError=0,afterError=0,channels=0;
      for(let i=0;i<base.length;i+=4){
        if(lipMask[i+3]<120)continue;
        const luma=arr=>.2126*arr[i]+.7152*arr[i+1]+.0722*arr[i+2];
        beforeError+=Math.abs(luma(plain)-luma(base));
        afterError+=Math.abs(luma(textured)-luma(base));
        channels++;
      }
      cases.lipLuminance={samplePixels:channels,unprotected:beforeError/channels,textureProtected:afterError/channels};
      if(!channels||afterError>=beforeError)throw Error('lip texture protection did not reduce luminance damage');
      out.renderers[cpu?'cpu':'preferred']=cases;
    }
    idx.textContent=JSON.stringify({ok:true,...out});
  }catch(err){idx.textContent=JSON.stringify({ok:false,message:String(err),stack:err.stack});}
})();
"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--photo",type=Path,default=ROOT/"tests"/"fixtures"/"astronaut.png")
    parser.add_argument("--chrome",default=os.environ.get("CHROME_BIN",CHROME))
    parser.add_argument("--report",type=Path)
    args=parser.parse_args()
    data=args.photo.read_bytes()
    job=subprocess.run([sys.executable,"-B",str(PAYLOAD/"vision/native.py")],input=data,check=True,capture_output=True,timeout=25)
    vision=json.loads(job.stdout)
    assert vision["faces"] and vision["personMask"], "This positive fixture needs native landmarks and a person matte"
    image_url="data:"+mimetypes.guess_type(str(args.photo))[0]+";base64,"+base64.b64encode(data).decode()
    with tempfile.TemporaryDirectory(prefix="lumalop-engine-") as tmp:
        page=Path(tmp)/"check.html"
        page.write_text("<!doctype html><meta charset=utf-8><pre id=result>waiting</pre><script>"+
            (PAYLOAD/"engine.js").read_text()+"\nconst photo="+json.dumps(image_url)+";const native="+json.dumps(vision)+";"+CHECK+"</script>")
        profile = Path(tmp)/"profile"
        browser=subprocess.Popen([args.chrome,"--headless","--disable-background-networking","--disable-component-update",
            "--no-first-run","--no-default-browser-check","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader",
            "--user-data-dir="+str(profile),"--allow-file-access-from-files","--remote-debugging-port=0","about:blank"],
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            run=subprocess.run(["node",str(ROOT/"tests/engine-driver.mjs"),str(profile),page.as_uri()],
                               stdout=subprocess.PIPE,timeout=65,check=True)
            result=json.loads(run.stdout)
        finally:
            browser.terminate()
            browser.wait(timeout=10)
    print(json.dumps({k:v for k,v in result.items() if k!="renderers"},ensure_ascii=False))
    if result.get("ok"):
        print({key:{k:(x["changed"],x["max"]) if "changed" in x else x for k,x in cases.items()} for key,cases in result["renderers"].items()})
    if args.report:
        args.report.write_text(json.dumps({"input":args.photo.name,**result},indent=2,ensure_ascii=False)+"\n")
    return 0 if result.get("ok") else 1


if __name__=="__main__":
    sys.exit(main())
