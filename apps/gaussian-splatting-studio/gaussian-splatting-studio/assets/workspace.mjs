const docks = {
  explorer: {min: 150, max: 340, width: 202, side: 1, modes: ['photos', 'history', 'quality', 'cameras', 'exports', 'settings'], titles: ['项目资源', '运行版本', '照片质检', '已配准相机', '本机导出', '视口设置']},
  evidence: {min: 300, max: 470, width: 360, side: -1, modes: ['knowledge'], titles: ['对象与导览']},
};
const analysisTitles = {diagnostics: '配准与诊断', telemetry: '重建与设备实测', assistant: '助手过程复核'};
const preferencesKey = 'gaussian-studio:dock-width-v1';
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));

export function mountWorkspace(workspace) {
  const preferences = readSizes();
  const narrow = matchMedia('(max-width: 930px)');
  const state = {
    explorer: {mode: 'photos', open: !narrow.matches, width: preferences.explorer ?? docks.explorer.width},
    evidence: {mode: 'knowledge', open: !narrow.matches, width: preferences.evidence ?? docks.evidence.width},
  };
  const controls = Array.from(workspace.querySelectorAll('[data-dock-button]'));
  const analysisControls = Array.from(workspace.querySelectorAll('[data-analysis]'));
  let analysis = null;
  const element = id => document.getElementById(id);
  const panels = {
    photos: element('filmstrip'), history: element('revisions-panel'), quality: element('quality-panel'), cameras: element('camera-panel'),
    exports: element('exports-panel'), settings: element('settings-panel'), knowledge: element('knowledge-panel'),
  };

  function apply() {
    const visible = Object.entries(state).filter(([, dock]) => dock.open);
    const room = Math.max(0, workspace.clientWidth - 405 - visible.length * 5);
    const minimum = visible.reduce((sum, [key]) => sum + docks[key].min, 0);
    const preferred = visible.reduce((sum, [, current]) => sum + current.width, 0);
    const ratio = preferred > minimum ? clamp((room - minimum) / (preferred - minimum), 0, 1) : 1;
    for (const [name, dock] of Object.entries(docks)) {
      const current = state[name];
      const root = element(name);
      const title = root.querySelector('.dock-head h2');
      title.textContent = dock.titles[dock.modes.indexOf(current.mode)];
      for (const mode of dock.modes) panels[mode].hidden = current.mode !== mode;
      for (const control of controls) {
        if (dock.modes.includes(control.dataset.dockButton)) {
          control.setAttribute('aria-pressed', String(current.open && control.dataset.dockButton === current.mode));
        }
      }
      const width = Math.round(dock.min + ratio * (current.width - dock.min));
      const splitter = element(`resize-${name}`);
      splitter.hidden = !current.open || narrow.matches;
      splitter.setAttribute('aria-valuenow', String(width));
      splitter.setAttribute('aria-valuetext', `${width} 像素`);
      root.hidden = !current.open;
      workspace.classList.toggle(`${name}-closed`, !current.open);
      workspace.style.setProperty(`--${name}-width`, `${width}px`);
    }
  }

  function open(mode, focus = false, toggle = false) {
    if (Object.hasOwn(analysisTitles, mode)) {
      setAnalysis(toggle && analysis === mode ? null : mode, focus);
      return;
    }
    const name = Object.keys(docks).find(key => docks[key].modes.includes(mode));
    if (!name) return;
    const current = state[name];
    const wasOpen = current.open && current.mode === mode;
    current.mode = mode;
    current.open = !(toggle && wasOpen);
    if (current.open && narrow.matches) {
      for (const other of Object.keys(docks)) if (other !== name) state[other].open = false;
      setAnalysis(null);
    }
    workspace.classList.remove('presenting');
    setPressedPresentation(false);
    apply();
    if (focus && current.open) element(`hide-${name}`).focus();
  }

  function setAnalysis(mode, focus = false) {
    const previous = analysis;
    analysis = mode;
    element('analysis-drawer').hidden = !analysis;
    for (const control of analysisControls) {
      const active = control.dataset.analysis === analysis;
      control.setAttribute('aria-expanded', String(active));
      element(`${control.dataset.analysis}-panel`).hidden = !active;
    }
    if (analysis) {
      element('analysis-title').textContent = analysisTitles[analysis];
      workspace.classList.remove('presenting');
      setPressedPresentation(false);
      if (narrow.matches) {
        for (const current of Object.values(state)) current.open = false;
        apply();
      }
    }
    if (focus) {
      if (analysis) element('close-analysis').focus();
      else analysisControls.find(control => control.dataset.analysis === previous)?.focus();
    }
  }

  function close(name, focus = true) {
    state[name].open = false;
    apply();
    if (focus) controls.find(item => item.dataset.dockButton === state[name].mode)?.focus();
  }

  function setPressedPresentation(active) {
    const control = element('toggle-presentation');
    control.setAttribute('aria-pressed', String(active));
    control.textContent = active ? '退出全景' : '全景视图';
  }

  for (const control of controls) {
    control.addEventListener('click', () => open(control.dataset.dockButton, narrow.matches, true));
  }
  for (const control of analysisControls) {
    control.addEventListener('click', () => open(control.dataset.analysis, false, true));
  }
  element('close-analysis').addEventListener('click', () => setAnalysis(null, true));
  element('toggle-presentation').addEventListener('click', () => {
    setPressedPresentation(workspace.classList.toggle('presenting'));
  });
  workspace.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (workspace.classList.contains('presenting')) {
      workspace.classList.remove('presenting');
      setPressedPresentation(false);
      return;
    }
    if (analysis && event.target.closest('#analysis-drawer')) {
      setAnalysis(null, true);
      return;
    }
    const dock = event.target.closest('.dock');
    if (narrow.matches && dock && docks[dock.id]) close(dock.id);
  });
  for (const [name, dock] of Object.entries(docks)) {
    element(`hide-${name}`).addEventListener('click', () => close(name));
    const handle = element(`resize-${name}`);
    let drag = null;
    const resize = desired => {
      state[name].width = clamp(desired, dock.min, dock.max);
      apply();
    };
    const save = () => writeSizes(Object.fromEntries(Object.entries(state).map(([key, value]) => [key, value.width])));
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      handle.setPointerCapture(event.pointerId);
      handle.focus();
      drag = {pointerId: event.pointerId, left: event.clientX, width: state[name].width};
      workspace.classList.add('resizing');
      event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (event.pointerId === drag?.pointerId) resize(drag.width + dock.side * (event.clientX - drag.left));
    });
    for (const eventName of ['lostpointercapture', 'pointerup', 'pointercancel']) handle.addEventListener(eventName, event => {
      if (drag?.pointerId !== event.pointerId) return;
      drag = null;
      workspace.classList.remove('resizing');
      save();
    });
    handle.addEventListener('dblclick', () => { resize(dock.width); save(); });
    handle.addEventListener('keydown', event => {
      const side = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (!side && !['Home', 'End'].includes(event.key)) return;
      const desired = side ? state[name].width + side * dock.side * (event.shiftKey ? 24 : 8) : event.key === 'Home' ? dock.min : dock.max;
      resize(desired);
      save();
      event.preventDefault();
    });
  }
  narrow.addEventListener('change', () => {
    for (const current of Object.values(state)) current.open = !narrow.matches;
    apply();
  });
  window.addEventListener('resize', apply);
  apply();
  return {open};
}

function readSizes() {
  try {
    const value = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}');
    return Object.fromEntries(Object.entries(docks).map(([name, dock]) => [name, Number.isFinite(value?.[name]) ? clamp(value[name], dock.min, dock.max) : dock.width]));
  } catch { return {}; }
}

function writeSizes(preferences) {
  try { localStorage.setItem(preferencesKey, JSON.stringify(preferences)); } catch { /* Dock resizing still works in a restricted window. */ }
}
