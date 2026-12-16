"use strict";

// Original paper-cut characters. Anatomy is drawn in separate groups so the
// eyes, paws, ears and body can react independently without replacing frames.
(() => {
  const card = document.getElementById("assistantCard");
  const body = document.body;
  const template = document.createElement("template");
  template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" class="atelier-animal" viewBox="0 0 150 132" aria-hidden="true">
    <defs>
      <linearGradient id="fur" x1="0" x2=".8" y1="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#fffdf1"/><stop offset=".59" stop-color="#ffedda"/><stop offset="1" stop-color="#dbbaa9"/>
      </linearGradient>
      <linearGradient id="earSilk" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#dba4a3"/><stop offset="1" stop-color="#ffe1d3"/></linearGradient>
      <linearGradient id="silk" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#edb8b9"/><stop offset=".6" stop-color="#bd7488"/><stop offset="1" stop-color="#92576e"/></linearGradient>
    </defs>
    <ellipse class="animal-shadow" cx="78" cy="124" rx="36" ry="4" fill="#291c38" opacity=".26"/>
    <g class="animal-body">
      <g class="bunny-seat">
        <path d="M59 91c-10 7-15 21-10 29 8 8 46 8 55-1 4-6-2-22-13-29z" fill="url(#fur)"/>
        <ellipse cx="56" cy="119" rx="13" ry="6" fill="#e8ceb9"/><ellipse cx="95" cy="120" rx="11" ry="5" fill="#e8ceb9"/>
        <path d="M51 90q19 10 47-1l-1 8q-26 11-46-1z" fill="url(#silk)"/>
        <path d="m81 98 9-2 7 18-7-1-4 6z" fill="url(#silk)"/>
      </g>
      <g class="animal-head">
        <g class="rabbit-ear ear-left"><path d="M56 57C45 43 42 11 49 6c13-7 26 28 25 47z" fill="url(#fur)"/>
          <path d="M58 48c-6-13-10-30-6-32 5 0 13 20 13 32z" fill="url(#earSilk)"/></g>
        <g class="rabbit-ear ear-right"><path d="M78 52c1-17 23-45 34-40 10 6-8 32-22 43z" fill="url(#fur)"/>
          <path d="M86 47c5-14 18-29 22-27 3 3-10 20-17 28z" fill="url(#earSilk)"/></g>
        <path d="M37 78c0-20 18-35 38-35 23 0 42 15 42 35 0 19-17 29-41 29S37 95 37 78z" fill="url(#fur)"/>
        <path d="M45 68c4-11 13-16 21-18" fill="none" stroke="#fff9ed" stroke-width="3" stroke-linecap="round"/>
        <ellipse cx="53" cy="86" rx="7" ry="3.4" fill="#edafa9" opacity=".83"/>
        <ellipse cx="99" cy="84" rx="7" ry="3.4" fill="#edafa9" opacity=".83"/>
        <g class="animal-eyes" fill="#4b354a">
          <ellipse cx="61" cy="77" rx="3.25" ry="4.3"/><ellipse cx="91" cy="75.7" rx="3.35" ry="4.45"/>
          <g fill="white"><circle cx="61.9" cy="75.9" r=".9"/><circle cx="92" cy="74.3" r="1"/></g>
        </g>
        <path d="M72.5 83q3-2.3 6.2-.5l-2.5 3.2z" fill="#c88087"/>
        <path d="M76.2 85.8q-.5 4.1-4.6 3.8m4.6-3.8q.8 3.3 4.4 2.2" fill="none" stroke="#9f6976" stroke-width="1.2" stroke-linecap="round"/>
      </g>
      <g class="camera-paws">
        <path d="M54 100q-7 1-7 9 2 7 10 6l8-7z" fill="#f0daca"/>
        <path d="M66 102 70 98h11l3 4h9q3 0 3 4v13q0 3-3 3H63q-3 0-3-3v-14q0-3 6-3z" fill="#67526d"/>
        <rect x="61" y="107" width="34" height="4" fill="#99829a"/>
        <circle cx="80" cy="113" r="8.5" fill="#dbc2af"/><circle cx="80" cy="113" r="6.4" fill="#64516b"/><circle cx="80" cy="113" r="4.4" fill="#3a354b"/>
        <path d="M77 111q1-2 3-2" fill="none" stroke="#becbc9" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M90 104q9-7 14-2 3 6-4 10-8 4-11 0z" fill="url(#fur)"/>
        <path d="M57 104q7 1 9 4 2 4-1 6-4 2-8-1l-4-4z" fill="url(#fur)"/>
      </g>
    </g></svg>`;
  const cat = `<svg xmlns="http://www.w3.org/2000/svg" class="atelier-animal" viewBox="0 0 90 92" aria-hidden="true">
    <g class="cat-prints" stroke="#735e6a" stroke-width="1"><path d="m6 76 49-7 28 6-46 10z" fill="#bbaeaa"/><path d="m7 73 47-8 28 6-45 11z" fill="#f0d4c5"/><path d="m8 70 46-8 26 5-44 12z" fill="#f8ece0"/></g>
    <g class="cat-body"><path class="cat-tail" d="M29 64c-19 1-22-17-12-22 6-3 8 4 3 8-5 6 1 9 10 7" fill="none" stroke="#b99287" stroke-width="7" stroke-linecap="round"/>
    <path d="M24 62c1-13 8-25 21-27 14-1 22 11 22 26-1 8-14 10-25 9-9 0-18-2-18-8z" fill="#c1a795"/>
    <g class="animal-head"><path d="m29 38-1-22q1-4 15 8 8-2 15 0 12-12 14-10l-1 23q4 7 1 14-6 11-22 10-17-1-23-11-3-6 2-12z" fill="#e6cbb3"/>
    <path d="m33 30-2-11 10 9m19 0 9-10-2 12" fill="#c39792"/>
    <path d="M29 37q3-8 13-11l7 2-4 7-5 2-3 8-9 1z" fill="#b89280"/>
    <path d="m50 27 1 7m5-7-1 6" stroke="#b39787" stroke-width="2" stroke-linecap="round"/>
    <g class="animal-eyes" fill="none" stroke="#624856" stroke-width="1.7" stroke-linecap="round"><path d="M35 43q3-3 6 0m14 0q3-3 6 0"/></g>
    <path d="m45 46 6-1-2 4z" fill="#a77578"/><path d="M49 49q0 3-3 3m3-3q1 3 4 2" fill="none" stroke="#946f72"/>
    <path d="m25 47 7 1m-7 3 7-1m31-2 9-2m-9 5 8 1" fill="none" stroke="#bca29a" stroke-linecap="round"/></g>
    <ellipse cx="37" cy="65" rx="8" ry="4" fill="#eddac6"/><ellipse cx="55" cy="65" rx="7" ry="4" fill="#eddac6"/></g></svg>`;

  for (const host of document.querySelectorAll("[data-animal]")) {
    if (host.dataset.animal === "cat") { host.innerHTML = cat; continue; }
    const fragment = template.content.cloneNode(true);
    const name = host.parentElement.id || "companion";
    for (const gradient of fragment.querySelectorAll("linearGradient[id]")) {
      const id = gradient.id;
      gradient.id = id + "-" + name;
      for (const part of fragment.querySelectorAll('[fill="url(#' + id + ')"]'))
        part.setAttribute("fill", "url(#" + gradient.id + ")");
    }
    host.append(fragment);
  }

  const resize = document.getElementById("assistantResize");
  const expand = document.getElementById("expandChat");
  const small = matchMedia("(max-width:740px)");
  function setWidth(width, save) {
    const max = Math.min(640, Math.round(innerWidth * .47));
    const value = Math.max(290, Math.min(max, Math.round(width)));
    body.style.setProperty("--chat-width", value + "px");
    resize.setAttribute("aria-valuenow", value);
    resize.setAttribute("aria-valuemax", max);
    if (save) {
      try { localStorage.setItem("lumalop:companion-width", value); } catch {}
    }
  }
  try {
    const previous = +localStorage.getItem("lumalop:companion-width");
    if (previous > 0 && !small.matches) setWidth(previous, false);
  } catch {}
  resize.addEventListener("pointerdown", event => {
    if (event.button !== 0 || small.matches) return;
    event.preventDefault();
    resize.setPointerCapture(event.pointerId);
    const origin = event.clientX, start = card.clientWidth;
    body.classList.remove("chat-expanded");
    syncExpand();
    const drag = next => setWidth(start + origin - next.clientX, false);
    function end(next) {
      resize.removeEventListener("pointermove", drag);
      resize.removeEventListener("lostpointercapture", end);
      setWidth(card.clientWidth, true);
    }
    resize.addEventListener("pointermove", drag);
    resize.addEventListener("lostpointercapture", end);
  });
  resize.addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    body.classList.remove("chat-expanded"); syncExpand();
    setWidth(e.key === "Home" ? 290 : e.key === "End" ? 640 :
      card.clientWidth + (e.key === "ArrowLeft" ? 18 : -18), true);
  });
  function syncExpand() {
    const open = body.classList.contains("chat-expanded");
    expand.setAttribute("aria-pressed", String(open));
    const label = open ? "还原搭档工作区" : "展开搭档工作区";
    expand.setAttribute("aria-label", label); expand.title = label;
  }
  expand.addEventListener("click", () => { body.classList.toggle("chat-expanded"); syncExpand(); });
  new ResizeObserver(() => {
    if (!small.matches) {
      resize.setAttribute("aria-valuenow", card.clientWidth);
      resize.setAttribute("aria-valuemax", Math.min(640, Math.round(innerWidth * .47)));
    }
    if (card.classList.contains("busy")) traceAnalysis(true);
  }).observe(card);

  const cue = document.getElementById("regionCue");
  let cueTimer, attentionTimer;
  const packet = detail => {
    const phase = detail.phase;
    if (["request","reply","preview","accept","reject","cancel","error","idle"].includes(phase))
      card.dataset.review = phase;
    if (phase === "request") {
      body.classList.add("role-in-flight");
      card.dataset.pose = "working";
      return;
    }
    if (["reply","preview","accept","reject","cancel","idle","error"].includes(phase)) {
      body.classList.remove("role-in-flight");
      card.dataset.pose = phase === "accept" ? "happy" : phase === "reply" || phase === "preview" ? "curious" : "rest";
    }
    if (phase !== "reply" && phase !== "preview") {
      cue.hidden = true;
      return;
    }
    clearTimeout(cueTimer);
    const keys = detail.controls || Object.keys(detail.edits || {});
    const rect = E.analysis.faces?.[E.book.state.face]?.bbox;
    const faceSpecific = keys.some(k => faceControls.has(k));
    // Vision's upright source coordinates are only valid in this view.
    // Background/global/cropped suggestions get a frame cue, never a guessed face.
    const localized = faceSpecific && rect && E.book.state.crop === "original" && !E.book.state.rotation && !E.book.state.straighten && !E.draft?.framing && !E.zoom;
    const box = localized ? rect : {x: .012, y: .018, w: .976, h: .964};
    cue.style.left = 100 * box.x + "%"; cue.style.top = 100 * box.y + "%";
    cue.style.width = 100 * box.w + "%"; cue.style.height = 100 * box.h + "%";
    cue.dataset.target = localized ? "face" : "frame";
    cue.hidden = false;
    document.querySelectorAll(".slider.proposed-control").forEach(label => label.classList.remove("proposed-control"));
    for (const input of document.querySelectorAll("#controls .slider input"))
      if (keys.some(key => captions[key] === input.getAttribute("aria-label"))) input.closest(".slider").classList.add("proposed-control");
    cueTimer = setTimeout(() => {
      cue.hidden = true;
      document.querySelectorAll(".slider.proposed-control").forEach(label => label.classList.remove("proposed-control"));
      if (card.dataset.pose === "curious") card.dataset.pose = "rest";
    }, 2100);
  };
  document.addEventListener("lumalop:assistant", ev => packet(ev.detail || {}));
  document.getElementById("chatInput").addEventListener("focus", () => {
    if (!body.classList.contains("role-in-flight")) card.dataset.pose = "curious";
  });
  card.addEventListener("pointerenter", () => {
    if (!body.classList.contains("role-in-flight")) {
      clearTimeout(attentionTimer);
      card.dataset.pose = "curious";
      attentionTimer = setTimeout(() => { if (card.dataset.pose === "curious") card.dataset.pose = "rest"; }, 1800);
    }
  });
  // Read the existing rendered pair at one location. The sampled values come
  // from displayed sRGB pixels; nothing here starts a role or edits a photo.
  const proof = document.getElementById("detailProof");
  const pick = document.getElementById("pickDetail");
  const stage = document.getElementById("stage");
  const label = document.getElementById("proofRegion");
  const rgb = document.getElementById("detailRGB");
  const proofCanvases = ["detailBefore", "detailAfter"].map(id => document.getElementById(id));
  let sourceId, frameKey, sample, sampleTimer;
  function picking(active) {
    pick.setAttribute("aria-pressed", String(active));
    pick.textContent = active ? "取消取样" : "在照片上取样";
    stage.classList.toggle("picking-detail", active);
  }
  function drawDetail() {
    sampleTimer = null;
    const source = src();
    proof.hidden = !source;
    if (!source) { sample = null; sourceId = null; picking(false); return; }
    const state = E.book.state;
    const frame = [state.crop, state.rotation, state.straighten, E.draft?.framing].join("/");
    if (sourceId !== source.id || frameKey !== frame) {
      sourceId = source.id; frameKey = frame; sample = null; picking(false);
    }
    if (!proof.open) return;
    const view = document.getElementById("preview");
    const rect = frame.startsWith("original/") && !state.rotation && !state.straighten && !E.draft?.framing
      ? E.analysis.faces?.[state.face]?.bbox : null;
    const point = sample || (rect ? {x: rect.x + rect.w*.5, y: rect.y + rect.h*.53} : {x:.5,y:.5});
    const w = view.width, h = view.height;
    const pw = Math.min(w, h*1.89, Math.max(12, w*(sample ? .22 : rect ? rect.w*1.12 : .30)));
    const ph = pw*95/180;
    const px = Math.max(0,Math.min(w-pw, point.x*w-pw/2));
    const py = Math.max(0,Math.min(h-ph, point.y*h-ph/2));
    ["before","preview"].forEach((id,i) => {
      const ctx = proofCanvases[i].getContext("2d",{willReadFrequently:true});
      ctx.drawImage(document.getElementById(id), px,py,pw,ph, 0,0,180,95);
    });
    label.textContent = sample ? (sample.label || "手选区域") : rect ? "所选人物" : "画面中心";
    const channels = proofCanvases.map(c => {
      const v=c.getContext("2d").getImageData(90,47,1,1).data;
      return "#" + Array.from(v.slice(0,3)).map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase();
    });
    rgb.textContent = channels[0] + " → " + channels[1];
    rgb.title = "原片与当前预览的校样中心 sRGB 色值";
  }
  function refreshDetail() {
    if (!sampleTimer) sampleTimer = setTimeout(drawDetail, 100);
  }
  proof.open = !small.matches;
  small.addEventListener("change", () => { proof.open = !small.matches; });
  proof.addEventListener("toggle", () => { if (proof.open) drawDetail(); else picking(false); });
  pick.addEventListener("click", () => {
    const on = pick.getAttribute("aria-pressed") !== "true";
    picking(on);
    if (on) {
      note("点选照片取样，或用方向键移动，回车完成，Esc 取消。");
      stage.tabIndex = 0; stage.focus({preventScroll:true});
    }
  });
  stage.addEventListener("pointerdown", e => {
    if (pick.getAttribute("aria-pressed") !== "true") return;
    const r = document.getElementById("preview").getBoundingClientRect();
    if (!r.width || !r.height || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    e.preventDefault(); e.stopImmediatePropagation();
    sample = {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height};
    picking(false); drawDetail(); pick.focus({preventScroll:true});
  },true);
  stage.addEventListener("keydown", e => {
    if (pick.getAttribute("aria-pressed") !== "true") return;
    const direction = {ArrowLeft:[-.03,0],ArrowRight:[.03,0],ArrowUp:[0,-.03],ArrowDown:[0,.03]}[e.key];
    if (!direction && e.key !== "Escape" && e.key !== "Enter") return;
    e.preventDefault();e.stopImmediatePropagation();
    if (!direction) {picking(false);pick.focus({preventScroll:true});return;}
    sample ||= {x:.5,y:.5};
    sample.x = Math.max(0, Math.min(1, sample.x+direction[0]));
    sample.y = Math.max(0, Math.min(1, sample.y+direction[1]));
    drawDetail();
  },true);
  document.addEventListener("lumalop:sample-point", ({detail}) => {
    if (!src() || !Number.isFinite(detail?.x) || !Number.isFinite(detail?.y)) return;
    drawDetail();
    sample={x:D.cap(detail.x,0,1),y:D.cap(detail.y,0,1),label:detail.label || "光阶取样"};
    picking(false);
    drawDetail();
  });
  window.LumaAtelier = {refreshDetail}; refreshDetail();

  let napTimer;
  function resetNap() {
    clearTimeout(napTimer);
    if (card.dataset.pose === "sleep") card.dataset.pose = "rest";
    napTimer = setTimeout(() => {
      if (!body.classList.contains("role-in-flight")) card.dataset.pose = "sleep";
    }, 35000);
  }
  document.addEventListener("pointerdown", resetNap, {passive:true});
  document.addEventListener("keydown", resetNap);
  document.addEventListener("lumalop:assistant", resetNap);
  resetNap();
  window.addEventListener("blur", () => { if (!body.classList.contains("role-in-flight")) card.dataset.pose = "sleep"; });
  window.addEventListener("focus", () => { if (!body.classList.contains("role-in-flight")) card.dataset.pose = "rest"; });
})();
