"use strict";
// An inspection view. Choosing a reference here never changes the saved blend.
window.LumaLightTable = (() => {
  const monitor = $("referenceMonitor");
  const toggle = $("referenceView");
  const choice = $("referenceChoice");
  let book = null, selectedSlot = 0;
  function selected() {
    return E.book?.state.refs.find(ref => ref.id === choice.value);
  }
  function refreshBoardProofs() {
    if ($("refWorkspace").hidden) return;
    for (const id of ["before","preview"]) {
      const destination=$("boardProof-"+id), source=$(id);
      if (!destination || !source.width || !source.height) continue;
      const scale=Math.min(destination.width/source.width,destination.height/source.height);
      const width=source.width*scale, height=source.height*scale;
      const context=destination.getContext("2d");
      context.clearRect(0,0,destination.width,destination.height);
      context.drawImage(source,(destination.width-width)/2,(destination.height-height)/2,width,height);
    }
  }
  function refreshReadout() {
    refreshBoardProofs();
    if (monitor.hidden || !src()) return;
    const measured = D.measure($("preview"));
    $("currentRGB").textContent = "当前采样 RGB " + measured.rgb.join(" / ");
  }
  function showReference() {
    const ref = selected();
    const asset = ref && E.book.library.get(ref.id);
    if (!asset || monitor.hidden) return;
    const image = $("referenceImage");
    if (image.dataset.asset !== ref.id) {
      // Use the locally decoded full-resolution photo, including imported files.
      image.src = asset.img.src;
      image.dataset.asset = ref.id;
    }
    image.alt = "并看的参考照片：" + asset.name;
    $("referenceValues").textContent = asset.metrics.rgb.join(" / ");
    $("compareMeter").disabled = ref.weight <= 0;
    $("compareMeter").title = ref.weight <= 0 ? "此参考权重为零" : "按这张参考的全图平均亮度分别试算两档强度";
    for (const [index, tile] of $("refs").querySelectorAll(".ref-tile").entries())
      tile.classList.toggle("in-monitor", E.book.state.refs[index]?.id === ref.id);
  }
  function open(active) {
    monitor.hidden = !active;
    $("currentRGB").hidden = !active;
    $("viewfinder").classList.toggle("comparing-reference", active);
    toggle.setAttribute("aria-pressed", String(active));
    if (active) {
      showReference();
      refreshReadout();
    } else {
      $("referenceImage").removeAttribute("src");
      delete $("referenceImage").dataset.asset;
      for (const tile of $("refs").querySelectorAll(".in-monitor")) tile.classList.remove("in-monitor");
    }
  }
  function refreshReferences() {
    const previous = choice.value;
    const refs = E.book.state.refs;
    const sameBook=book===E.book;
    if (!sameBook || !refs.length) {open(false);selectedSlot=0;}
    book = E.book;
    toggle.disabled = refs.length === 0;
    choice.replaceChildren(...refs.map(ref => el("option", {value:ref.id}, E.book.library.get(ref.id).name)));
    if (refs.length) {
      const previousIndex=sameBook ? refs.findIndex(ref=>ref.id===previous) : -1;
      selectedSlot=previousIndex>=0 ? previousIndex : Math.min(selectedSlot,refs.length-1);
      choice.value=refs[selectedSlot].id;
    }
    showReference();
    if (typeof refreshBoard === "function") refreshBoard();
  }
  function selectReference(id) {
    const index=E.book.state.refs.findIndex(r=>r.id===id);
    if (index<0) return;
    if (index!==selectedSlot) window.LumaAI?.invalidateInspection("insight-ref");
    selectedSlot=index;
    choice.value=id;
    showReference();
  }
  toggle.addEventListener("click", () => {
    open(monitor.hidden);
    window.LumaAI?.schedule("compare");
  });
  $("closeReference").addEventListener("click", () => {
    open(false);
    toggle.focus({preventScroll:true});
    window.LumaAI?.schedule("compare");
  });
  choice.addEventListener("change", () => {
    selectReference(choice.value);
    refreshBoard();
    window.LumaAI?.schedule("compare");
  });
  $("compareMeter").addEventListener("click", () => window.LumaAI.schedule("insight-refmeter", true));
  function candidates({now, add, params}, color = false) {
    const ref = selected();
    if (!ref || !ref.weight) return [];
    const asset = E.book.library.get(ref.id);
    const metric = color ? "warm" : "luma";
    const parameter = color ? "temperature" : "exposure";
    const field = color ? "红蓝差" : "平均亮度";
    const target = asset.metrics[metric];
    const difference = color ? target - now.warm : Math.log2((target + 12) / (now.luma + 12));
    if (Math.abs(difference) < (color ? 2 : .025)) return [];
    const fact = add(color ? "meterRefRB" : "meterRefY", "所选参考的全图" + field, target);
    const name = add("meterRefName", "所选参考", asset.name.slice(0,60));
    const origin = params[parameter] || 0;
    const seen = new Set([origin]);
    const previous = E.draft;
    const options = [];
    try {
      for (const [index, fraction] of [.4, .8].entries()) {
        const step = origin + fraction * difference * ref.weight / 100;
        const value = color ? Math.round(D.cap(step,-100,100)) : Math.round(100*D.cap(step,-3,3))/100;
        if (seen.has(value)) continue;
        seen.add(value);
        const edits = {[parameter]:value};
        E.draft = {edits};
        const measured = D.measure(rawRender(190, true).edited)[metric];
        if (Math.abs(measured - target) >= Math.abs(now[metric] - target)) continue;
        options.push({
          id: color ? (index ? "refColorCloser" : "refColorGentle") : (index ? "refMeterCloser" : "refMeterGentle"),
          label: color ? (index ? "靠近参考冷暖" : "轻调画幅冷暖") : (index ? "靠近参考明暗" : "轻调画幅明暗"),
          region:"全图",
          reason:"当前" + field + " " + now[metric] + "，参考「" + asset.name + "」为 " + target + "。按参考权重 " + ref.weight + "% 试调，试片" + field + "为 " + measured + "。",
          edits, evidence:[metric,fact,name]
        });
      }
    } finally {
      E.draft = previous;
    }
    return options;
  }
  if (E.book) refreshReferences();
  // The same image-backed buttons move back below the canvas when a long
  // conversation needs the space. Focus and click behavior travel with them.
  const contact = $("contactSheet");
  const scroll = document.querySelector(".conversation-scroll");
  let looks, dock, readings, frame = 0;
  function layoutLooks() {
    frame = 0;
    if (!dock?.isConnected || !looks) {
      contact.hidden = true;
      return;
    }
    const free = scroll.clientHeight + (contact.hidden ? 0 : contact.offsetHeight)
      - $("chatThread").offsetHeight - scroll.querySelector(".current-insight").offsetHeight - 24;
    const expand = innerWidth > 740 && free > 104;
    contact.hidden = !expand;
    readings.hidden = !expand;
    const target = expand ? contact : dock;
    if (expand) contact.style.setProperty("--sheet-height", Math.min(175,Math.max(68,free-47))+"px");
    if (looks.parentElement !== target) {
      const focused = looks.contains(document.activeElement) && document.activeElement;
      target.append(looks);
      if (focused) focused.focus({preventScroll:true});
    }
  }
  const watch = new ResizeObserver(() => {
    if (!frame) frame = requestAnimationFrame(layoutLooks);
  });
  for (const element of [scroll, $("chatThread"), scroll.querySelector(".current-insight")]) watch.observe(element);
  function placeLooks(cards, home, axes) {
    if (looks?.parentElement === contact) looks.remove();
    looks=cards;
    dock=home;
    readings=el("div",{class:"mix-meters","aria-label":"当前值和多参考融合目标"});
    for (const axis of axes.slice(0,2)) {
      const current=Math.round(axis.current), target=Math.round(axis.target);
      readings.append(el("div",{},el("small",{},axis.label),el("b",{},current+" → "+target)));
    }
    if (!axes.length) readings.append(el("small",{},"添加参考后可对照融合目标"));
    home.append(readings);
    layoutLooks();
  }
  return {refreshReadout,refreshReferences,refreshBoardProofs,candidates,placeLooks,selectReference};
})();
