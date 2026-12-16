"use strict";

// Store only text and editable parameters with the photograph. Live image previews
// are rendered from the current document; they never enter the model conversation.
window.LumaChat = (() => {
  const names = {
    "insight-refmeter": "单图明暗对照",
    "insight-look-pearl": "试试柔雾珠光",
    "insight-look-film": "试试琥珀胶片",
    "insight-look-blue": "试试青蓝夜色",
    "insight-light": "分析当前光线",
    "insight-match": "对照参考的光色",
    "insight-explore": "探索不同的编辑方向",
    "insight-makeup": "比较局部妆色",
    "insight-compose": "比较构图与背景",
    "insight-detail": "查看局部细节",
    "insight-review": "复核当前编辑",
  };
  const statuses = { preview: "预览中", available: "可预览", accepted: "已采用", adjusted: "已调节强度", rejected: "已略过", interrupted: "画面已更新", cancelled: "已取消", failed: "可重试" };
  let owner = null, shown = 8;
  const rows = new WeakMap();
  const thread = () => $("chatThread") || $("chatHistory");
  function draw() {
    const host = thread();
    if (!host) return;
    const scroll = host.closest(".conversation-scroll") || host;
    const nearBottom = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 70;
    const turns = E.book.conversation;
    const first = Math.max(0, turns.length - shown);
    const parts = [];
    if (first) {
      const earlier = btn("更早的对话 · "+first, () => {
        const height = scroll.scrollHeight, top = scroll.scrollTop;
        shown += 12;
        draw();
        requestAnimationFrame(()=>{scroll.scrollTop = top + scroll.scrollHeight - height;});
      },"thread-older");
      parts.push(earlier);
    }
    for (const t of turns.slice(first)) {
      const tag = t.role === "user" ? "你" : "绒光搭档";
      let row = rows.get(t);
      if (!row) {
        row = el("article", {class:"chat-turn "+t.role, "data-role":t.role, "aria-label":tag},
          el("span",{class:"chat-disposition"}),el("div",{class:"chat-bubble"},t.text));
        rows.set(t,row);
      }
      row.dataset.status=t.status || "";
      row.firstElementChild.textContent=tag+(statuses[t.status]?" · "+statuses[t.status]:"");
      // Keep already-read messages and focused disclosure controls mounted.
      if(t.plan) {
        let detail=row.querySelector("details");
        if (!detail) {
          detail=el("details",{class:"turn-plan"},el("summary",{}),el("small",{}));
          row.append(detail);
        }
        detail.firstChild.textContent=t.plan.label+" · 参数";
        const changes=Object.entries(t.plan.edits).filter(([k,v])=>v!==t.plan.origin[k]);
        detail.lastChild.textContent=[
          ...changes.map(([k,v])=>(captions[k]||k)+" "+t.plan.origin[k]+" → "+v),
          ...(t.plan.framing?["画幅 "+(LumaInsights.cropNames[t.plan.framing]||"自定")]:[]),
        ].join(" · ");
      }
      parts.push(row);
    }
    for (const child of [...host.children]) if (!parts.includes(child)) child.remove();
    parts.forEach((row,i)=>{if(host.children[i]!==row) host.insertBefore(row,host.children[i]||null);});
    if (nearBottom) requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }
  function refresh() {
    if (owner !== E.book) {
      owner = E.book; shown=8;
      if ($("chatInput")) $("chatInput").value="";
      if ($("chatRetry")) $("chatRetry").hidden=true;
      if ($("chatCancel")) $("chatCancel").hidden=true;
      E.optionPanel=null;
      E.lastReceipt=null;
      for (const turn of E.book.conversation) {
        if (["preview","available","adjusted"].includes(turn.status)) turn.status="interrupted";
      }
      draw();
    }
  }
  function append(role,text,topic,status="",plan=null,locks=[]) {
    const turn={role,text:text.slice(0,900),topic,status,locks:[...new Set(locks)]};
    if (plan) turn.plan=plan;
    const turns=E.book.conversation;
    turns.push(turn);
    draw();
    return turn;
  }
  function locksFor(text) {
    const previous=E.book.conversation.findLast(t=>t.role==="user")?.locks || [];
    const locks=new Set(previous);
    const sources=[
      ["(?:唇色|口红|嘴唇|lip(?:stick)?(?: color)?)",["lip","makeupShade","makeupTexture"]],
      ["(?:皮肤纹理|肤质|肌理|纹理|毛孔|(?:skin )?texture)",["skinSmooth","toneEven","spotFade"]],
      ["(?:轮廓|脸型|五官|facial features|face shape)",["reshape"]],
      ["(?:肤色|skin tone)",["skinTone"]],
    ];
    for(const [subject,keys] of sources){
      for (const clause of text.split(/[，。；、,;.!！]/)) {
        const unlock=new RegExp("(?:解除保护|取消锁定|解锁|允许(?:改动|调整)|可(?:以)?调整|unlock|allow changes to)\\s*.{0,8}"+subject,"i");
        const guard=new RegExp("(?:保留|保持|保护|锁住|别动|不(?:要)?(?:改|动|变|磨)|keep|preserve|protect)\\s*.{0,10}"+subject+"|"+subject+".{0,6}(?:不动|不变|保留|锁住)","i");
        if(unlock.test(clause)) for(const k of keys) locks.delete(k);
        else if(guard.test(clause)) for(const k of keys) locks.add(k);
      }
    }
    return [...locks];
  }
  const activeLocks=()=>E.book.conversation.findLast(t=>t.role==="user")?.locks || [];
  function previousPlan() {
    const relevant=E.book.conversation.filter(t=>(t.role==="assistant" || t.topic==="variant") && t.plan && !["failed","cancelled","rejected"].includes(t.status));
    return relevant.findLast(t=>t.topic==="ask" || t.topic==="variant" || names[t.topic] || t.topic.startsWith("insight-tone-"))?.plan || relevant.at(-1)?.plan;
  }
  function history(skipTurn) {
    return E.book.conversation.filter(t=>t!==skipTurn).slice(-8).map(t=>({
      role:t.role, text:t.text.slice(0,240), status:t.status,
      ...(t.plan ? {edits:t.plan.edits, ...(t.plan.framing ? {framing:t.plan.framing}:{})}:{}),
    }));
  }
  function classify(text) {
    if (/复核|是否过头|自然吗|过度|修过了|与原片|edit review|quality review|跟原片|过曝了吗|对比版本|纹理丢失/i.test(text)) return "insight-review";
    if (window.LumaQuality?.portraitIntent(text).length) return "insight-portrait";
    if (/构图|裁剪|构图比例|crop|composition/i.test(text)) return "insight-compose";
    if (/参考.{0,7}(贡献|分工|差距|匹配|像不像|接近)|哪张参考|reference match|哪.{0,2}(图|张).{0,7}(光|色)/i.test(text)) return "insight-match";
    if (/口红|妆容|妆色|腮红|唇妆|唇色|makeup|lipstick/i.test(text) && !/(保留|不改|保持|不动|keep|preserve).{0,7}(唇色|口红|lip)/i.test(text)) return "insight-makeup";
    if (/两种|冷暖两|方向|几种|几版|探索|对比风格|几个风格|explore/i.test(text)) return "insight-explore";
    if (/光线|光从|受光|曝光|过曝|背光|侧光|阴影|lighting/i.test(text) && /[?？]|如何|怎么|哪|分析|为什么|适合|whether|why|how/i.test(text)) return "insight-light";
    if (/局部|纹理如何|细节如何|检查细节|细节在哪|local detail/i.test(text) && /检查|[?？]|如何|哪|怎么|分析|对比/.test(text)) return "insight-detail";
    if (/[?？]|为什么|怎么样|适合吗|如何|why |what |how /i.test(text)) return "question";
    return "";
  }
  function followUp(text) {
    const old=previousPlan();
    if (!old) return null;
    const mild=/(?:再|稍|更|太|可以|稍微|有点|上一个|刚才|刚刚|这版|这个).{0,6}(轻|淡|弱|少|重了|强了|浓了)|少一点|减半|少些|一半|subtler|less intense|half as|too strong/i.test(text);
    const strong=/再(?:加强|浓一点|重一点|明显|多一点)|更强一些|加大幅度|more intense|a little stronger/i.test(text);
    if ((!mild && !strong) || /暖|冷|亮|暗|腮红|眼妆|裁剪|makeup|warmer|cooler|brighter|darker/i.test(text)) return null;
    const factor=/一半|减半|half as/i.test(text) ? .5 : mild ? .72 : 1.25;
    const edits={};
    for(const [k,end] of Object.entries(old.edits)) {
      const baseline=old.origin[k];
      const min=k==="exposure"?-3:Math.min(0,baseline,end)<0?-100:0;
      edits[k]=Number(D.cap(baseline+(end-baseline)*factor,min,k==="exposure"?3:100).toFixed(2));
    }
    return {id:"refinePrevious",label:"微调上一次方案",region:old.region,edits,
      reason:"你上一次比较的是「"+old.label+"」。这次把它相对原来的调节幅度改为 "+Math.round(factor*100)+"%，可以在照片上检查。"};
  }
  function signal(phase, candidate={}, event="") {
    const detail={phase,region:candidate.region||"",controls:Object.keys(candidate.edits||{}),edits:candidate.edits||{},event};
    document.dispatchEvent(new CustomEvent("lumalop:assistant",{detail}));
    if(phase==="preview" || phase==="reply")
      document.dispatchEvent(new CustomEvent("lumalop:proposal",{detail}));
  }
  function focus() {
    const input=$("chatInput");
    if (input) {input.focus({preventScroll:true}); if(input.getBoundingClientRect().bottom>innerHeight) input.scrollIntoView({block:"nearest"});}
  }
  function refreshPrompts() {
    const host=$("chatPrompts");
    if(!host || !E.book) return;
    const refs=E.book.state.refs.length, faces=E.analysis?.faces?.length || 0;
    const light=["读光","这张照片哪一侧更亮？请给出能保留细节的光线调整。"];
    const match=refs ? ["对照参考","哪些参考影响了这一版的光线与色彩？请给我一个可预览的方案。"] :
      ["试两种色调","为同一张照片探索几种不同的色调，保留皮肤纹理。"];
    const detail=["看细节","检查当前画面局部的纹理和亮度，给我可比较的建议。"];
    const review=["复核成片","对照原片复核刚才的调整，保留自然纹理。"];
    const modes={
      调色:[light,match,review],
      人像:[faces?["试唇色","给所选人物试一版更轻的唇色，保留脸型和肤质。"]:light,detail,review],
      局部:[detail,light,review],
      构图:[["试画幅","比较几种构图，保留所选人物的主要区域。"],light,review],
      生成:[match,["比氛围","探索不同的成片氛围，保留原有脸型。"],review],
    };
    const choices=modes[E.tab] || modes.调色;
    const key=choices.map(c=>c[0]).join("|");
    if(host.dataset.context===key) return;
    host.dataset.context=key;
    host.querySelectorAll("button").forEach((button,i)=>{
      button.lastChild.textContent=choices[i][0];
      button.dataset.prompt=choices[i][1];
    });
  }
  function bind() {
    const form=$("chatForm"), input=$("chatInput");
    if (!form || !input) return;
    input.maxLength=700;
    form.addEventListener("submit", e=>{e.preventDefault(); if (LumaAI.submit(input.value)) input.value="";});
    input.addEventListener("keydown",e=>{
      if(e.key==="Enter" && !e.shiftKey && !e.isComposing && e.keyCode!==229) {e.preventDefault(); form.requestSubmit();}
    });
    document.addEventListener("click",e=>{
      const chip=e.target.closest("[data-chat-prompt],[data-prompt]");
      if(!chip) return;
      input.value=chip.dataset.chatPrompt || chip.dataset.prompt || chip.textContent.trim();focus();
    });
    $("chatCancel")?.addEventListener("click",()=>LumaAI.cancel());
    $("chatRetry")?.addEventListener("click",()=>LumaAI.retry());
    refresh();
  }
  return {append,draw,refresh,refreshPrompts,focus,bind,signal,names,classify,previousPlan,followUp,history,activeLocks,locksFor};
})();
