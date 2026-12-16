const numbers = new Intl.NumberFormat('zh-CN');

export function comparisonReference(history, currentStep, previousStep) {
  if (history.some(item => item.step === previousStep && item.step !== currentStep)) return previousStep;
  const earlier = history.filter(item => item.step < currentStep);
  return earlier.at(-1)?.step ?? history.find(item => item.step !== currentStep)?.step;
}

export function mountCheckpointCompare(stage, {makeRenderer, url, notify, onContext}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quiet toggler comparison-launch';
  button.textContent = '快照对照';
  button.hidden = true;
  button.setAttribute('aria-pressed', 'false');
  stage.querySelector('.stage-tools').prepend(button);

  function comparisonCanvas() {
    const element = document.createElement('canvas');
    element.className = 'viewport comparison-layer';
    element.setAttribute('aria-hidden', 'true');
    element.hidden = true;
    return element;
  }
  let canvas = comparisonCanvas();
  stage.querySelector('#splat-canvas').after(canvas);
  const separator = document.createElement('div');
  separator.className = 'comparison-divider';
  separator.setAttribute('aria-hidden', 'true');
  separator.hidden = true;
  canvas.after(separator);

  const panel = document.createElement('div');
  panel.className = 'comparison-controls';
  panel.setAttribute('aria-label', '同视角快照对照');
  panel.hidden = true;
  const select = document.createElement('select');
  select.setAttribute('aria-label', '左侧训练快照');
  const split = document.createElement('input');
  split.type = 'range';
  split.min = '10';
  split.max = '90';
  split.value = '50';
  split.setAttribute('aria-label', '左侧快照显示比例');
  const result = document.createElement('span');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'comparison-status';
  panel.append(select, split, result, status);
  stage.append(panel);

  let current, camera, renderer, creating, revision, reference, loaded, requested;
  let signature, contextKey, ticket = 0, enabled = false;
  const label = item => `${numbers.format(item.step)} 步`;
  const divider = () => {
    stage.style.setProperty('--comparison-divider', `${split.value}%`);
    split.setAttribute('aria-valuetext', `左侧 ${split.value}%`);
  };
  divider();

  function publishContext(item) {
    const key = item && current ? `${item.step}/${current.step}` : undefined;
    if (key === contextKey) return;
    contextKey = key;
    onContext?.(key ? {referenceStep:item.step, currentStep:current.step} : undefined);
  }

  function release() {
    ticket += 1;
    renderer?.destroy();
    if (renderer || creating) {
      const replacement = comparisonCanvas();
      canvas.replaceWith(replacement);
      canvas = replacement;
    }
    renderer = creating = undefined;
    requested = loaded = undefined;
    canvas.hidden = separator.hidden = true;
    publishContext();
  }

  function close() {
    if (!enabled) return;
    enabled = false;
    panel.hidden = true;
    button.setAttribute('aria-pressed', 'false');
    release();
  }

  async function load(item) {
    if (requested === item.url || loaded === item.url) return;
    requested = item.url;
    const ownTicket = ++ticket;
    publishContext();
    separator.hidden = true;
    canvas.classList.add('is-buffering');
    canvas.hidden = false;
    status.textContent = `正在读取左侧 ${label(item)} 的本机快照`;
    try {
      if (!renderer) {
        const pending = creating ??= makeRenderer(canvas);
        const created = await pending;
        if (creating !== pending) { created.destroy(); return; }
        renderer = created;
      }
      if (ticket !== ownTicket || !enabled) return;
      const selected = await renderer.load(url(item.url), () => enabled && ticket === ownTicket);
      if (!selected || ticket !== ownTicket) return;
      loaded = item.url;
      renderer.position(camera);
      renderer.visible(true);
      canvas.classList.remove('is-buffering');
      separator.hidden = false;
      status.textContent = `同一相机 · 左 ${numbers.format(item.count)} / 右 ${numbers.format(current.count)} 个高斯`;
      publishContext(item);
    } catch {
      if (ticket !== ownTicket) return;
      close();
      notify('无法同时显示这两张快照，原始快照仍可分别查看。');
    }
  }

  function update({id, history = [], snapshot, visible, orbit}) {
    current = snapshot;
    camera = orbit;
    if (id !== revision) {
      close();
      reference = undefined;
      revision = id;
    }
    const canCompare = visible && history.length > 1 && snapshot;
    button.hidden = !canCompare;
    if (!canCompare) { close(); return; }
    if (!enabled) return;
    reference = comparisonReference(history, snapshot.step, reference);
    const key = `${snapshot.step}/${history.map(item => item.step).join('/')}`;
    if (key !== signature) {
      signature = key;
      select.replaceChildren(...history.filter(item => item.step !== snapshot.step)
        .map(item => new Option(`左 · ${label(item)}`, String(item.step))));
      result.textContent = `右 · ${label(snapshot)}`;
    }
    select.value = String(reference);
    const first = history.find(item => item.step === reference);
    if (first && loaded === first.url) {
      status.textContent = `同一相机 · 左 ${numbers.format(first.count)} / 右 ${numbers.format(snapshot.count)} 个高斯`;
      publishContext(first);
    } else if (first) void load(first);
  }

  let previousState;
  button.addEventListener('click', () => {
    if (enabled) { close(); return; }
    if (!previousState) return;
    enabled = true;
    button.setAttribute('aria-pressed', 'true');
    panel.hidden = false;
    update(previousState);
  });
  select.addEventListener('change', () => {
    reference = Number(select.value);
    if (previousState) update(previousState);
  });
  split.addEventListener('input', divider);
  return {
    update(state) { previousState = state; update(state); },
    follow(orbit) { camera = orbit; renderer?.position(orbit); },
    resize() { renderer?.resize(); },
    close,
  };
}
