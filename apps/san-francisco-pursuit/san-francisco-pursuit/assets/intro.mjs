import { CITY } from './city.mjs';
import { createWorld, stepWorld } from './simulation.mjs';

const OPENING_SEEN = 'san-francisco-pursuit-opening-1.0-pixel';
const LEGACY_OPENING = 'rustbay-opening-1.0-pixel';
const DURATION = 3250;
const STILL_DURATION = 1380;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value) node.textContent = value;
  return node;
}

function openingCamera() {
  const sites=CITY.landmarkSites??[];
  const ferry=sites.find(site=>site.id==='ferry-building')??CITY.playerSpawn;
  const pyramid=sites.find(site=>site.id==='transamerica-pyramid')??CITY.playerSpawn;
  return {
    from:{x:ferry.x*.73+pyramid.x*.27,y:ferry.y-112,scale:1.09},
    to:{x:ferry.x*.43+pyramid.x*.57,y:ferry.y*.54+pyramid.y*.46+30,scale:1.39},
  };
}

function firstOpening() {
  try {
    const seen = localStorage.getItem(OPENING_SEEN);
    if (seen != null) return seen !== 'seen';
    if (localStorage.getItem(LEGACY_OPENING) !== 'seen') return true;
  } catch { return true; }
  // A read-only WebView may still remember the prior opening.
  try { localStorage.setItem(OPENING_SEEN, 'seen'); } catch {}
  return false;
}

export function createOpening(stage,{reduced=false}={}) {
  if (!firstOpening()) return { draw:()=>false, blocksInput:()=>false, setReduced(){} };
  const shot=openingCamera();
  let still=Boolean(reduced);
  const overlay=element('section','opening');
  overlay.setAttribute('aria-label','开场短片');
  if(still)overlay.dataset.still='';
  const skip=element('button','opening-skip','跳过');
  skip.type='button';
  skip.setAttribute('aria-label','跳过开场');
  const title=element('div','opening-title');
  const emblem=element('img','opening-emblem');
  emblem.src='./assets/app-icon.png';
  emblem.alt='';
  const text=element('div','opening-copy');
  const english=element('span','opening-english','San Francisco Pursuit');
  english.lang='en';
  text.append(english,element('strong','opening-name','旧金山追缉'));
  title.append(emblem,text);
  overlay.append(title,skip);
  stage.dataset.opening='';
  stage.append(overlay);
  skip.focus();

  let scene, begin, last, active=true, stepBank=0;
  function finish() {
    if(!active)return;
    active=false;
    try { localStorage.setItem(OPENING_SEEN,'seen'); }
    catch { /* Playing without persistent preferences is supported. */ }
    delete stage.dataset.opening;
    overlay.remove();
    window.removeEventListener('keydown',onEscape,true);
    scene=null;
    stage.querySelector('#start')?.focus();
  }
  function onEscape(event) {
    if(event.code!=='Escape')return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish();
  }
  skip.addEventListener('click',finish);
  window.addEventListener('keydown',onEscape,true);

  return {
    blocksInput:()=>active,
    setReduced(next){
      still=Boolean(next);
      if(still)overlay.dataset.still='';
      else delete overlay.dataset.still;
    },
    draw(painter,now) {
      if(!active)return false;
      if(begin===undefined){
        begin=last=now;
        scene=createWorld({seed:420358});
      }
      const elapsed=now-begin;
      const runtime=still?STILL_DURATION:DURATION;
      if(elapsed>=runtime){finish();return false;}
      overlay.dataset.ending=String(elapsed>=runtime-310);
      const dt=Math.min(.05,(now-last)/1000);
      last=now;
      if(!still&&!document.hidden){
        stepBank+=dt;
        while(stepBank>=1/60){stepWorld(scene,{},1/60);stepBank-=1/60;}
      }
      const position=still ? .73 : elapsed/runtime;
      const factor=position*position*(3-2*position);
      const opening=Object.fromEntries(Object.entries(shot.from).map(([key,from])=>[key,from+(shot.to[key]-from)*factor]));
      painter.draw(scene,dt,{opening,reduced:still});
      return true;
    },
  };
}
