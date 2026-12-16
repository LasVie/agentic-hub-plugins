export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const elapsed = Math.floor(seconds);
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor(elapsed / 60) % 60;
  const remainder = elapsed % 60;
  if (!hours && !minutes) return `${remainder} 秒`;
  if (!hours) return `${minutes} 分 ${remainder} 秒`;
  return `${hours} 小时 ${minutes} 分`;
}

export function mountTimeline(root, {select, follow, settled}) {
  const byId = id => root.querySelector(`#${id}`);
  const scrubber = byId('timeline-scrub');
  const play = byId('timeline-play');
  const live = byId('snapshot-live');
  const alignPlay = byId('timeline-align-play');
  const ticks = byId('timeline-ticks');
  const tabs = byId('snapshot-tabs');
  const position = byId('timeline-position');
  const elapsed = byId('timeline-time');
  let entries = [];
  let signature = '';
  let runId;
  let index = -1;
  let playing = false;
  let through = 0;
  let timer = 0;

  function stop() {
    playing = false;
    clearTimeout(timer);
    play.setAttribute('aria-label', '播放重建记录');
    play.textContent = '▶';
    alignPlay.setAttribute('aria-pressed', 'false');
  }

  function choose(next, manual = true) {
    if (!entries[next]) return;
    if (manual) stop();
    index = next;
    select(entries[index].id);
  }

  function nextFrame() {
    if (!playing) return;
    if (!settled()) { timer = window.setTimeout(nextFrame, 160); return; }
    if (index >= through) { stop(); return; }
    choose(index + 1, false);
    timer = window.setTimeout(nextFrame, 940);
  }

  function start(alignOnly) {
    if (playing) { stop(); return; }
    const lastAlignment = entries.findLastIndex(item => item.stage === 'alignment');
    through = alignOnly ? lastAlignment : entries.length - 1;
    if (through < 1) return;
    playing = true;
    alignPlay.setAttribute('aria-pressed', String(alignOnly));
    play.setAttribute('aria-label', '暂停重建回放');
    play.textContent = 'Ⅱ';
    if (index >= through || index < 0 || alignOnly) choose(0, false);
    timer = window.setTimeout(nextFrame, 940);
  }

  play.addEventListener('click', () => start(false));
  alignPlay.addEventListener('click', () => start(true));
  scrubber.addEventListener('input', () => choose(Number(scrubber.value)));
  live.addEventListener('click', () => { stop(); follow(); });

  function rebuild() {
    tabs.replaceChildren();
    ticks.replaceChildren();
    for (const [slot, entry] of entries.entries()) {
      const tick = document.createElement('i');
      tick.dataset.stage = entry.stage;
      ticks.append(tick);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'quiet marker';
      item.dataset.stage = entry.stage;
      item.textContent = entry.label;
      if (entry.detail) item.title = entry.detail;
      item.addEventListener('click', () => choose(slot));
      tabs.append(item);
    }
  }

  function render(id, nextEntries, selected) {
    if (id !== runId) {
      stop();
      runId = id;
    }
    entries = nextEntries;
    root.hidden = !entries.length;
    if (!entries.length) { stop(); return; }
    alignPlay.hidden = entries.filter(entry => entry.stage === 'alignment').length < 2;
    const updated = JSON.stringify(entries);
    if (signature !== updated) {
      signature = updated;
      rebuild();
    }
    const requested = entries.findIndex(item => item.id === selected);
    index = requested < 0 ? entries.length - 1 : requested;
    const entry = entries[index];
    scrubber.max = String(Math.max(0, entries.length - 1));
    scrubber.value = String(index);
    scrubber.disabled = entries.length < 2;
    scrubber.setAttribute('aria-valuetext', `${entry.label} · 第 ${index + 1} / ${entries.length} 条记录`);
    scrubber.style.setProperty('--tick-progress', `${100 * index / Math.max(1, entries.length - 1)}%`);
    position.textContent = entry.detail ?? entry.label;
    elapsed.textContent = durationText(entry.elapsedSeconds);
    play.disabled = entries.length < 2;
    live.setAttribute('aria-pressed', String(selected === null));
    Array.from(tabs.children).forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)));
    Array.from(ticks.children).forEach((item, i) => { item.classList.toggle('passed', i <= index); });
  }

  return {render, stop};
}
