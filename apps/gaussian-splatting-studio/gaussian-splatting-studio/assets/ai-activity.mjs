const stateText = {
  pending: '等待实测证据', running: '正在核对', healthy: '已复核', unavailable: '本机角色不可用',
  failed: '未能完成复核', cancelled: '本轮复核已停止', off: '动态复核已关闭',
};
const labels = {aligning: '相机配准', checkpoint: '覆盖检查', training: '高斯优化', complete: '成果检查'};
const links = {alignment: '查看稀疏点云', metrics: '查看实测指标', photos: '查看来源照片', export: '查看可导出成果'};
const stamp = new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
const numbers = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3});
const evidenceLabels = {
  photos_total: '照片总数', photos_registered: '已配准', sparse_points: '稀疏特征点', components: '重建组件',
  mean_reprojection_px: '重投影误差 px', azimuth_gap_degrees: '相机空档 °', azimuth_gap_midpoint_degrees: '空档中心 °',
  splat_count: '高斯数量', training_step: '优化步数',
};

function labelFor(target) {
  if (target.kind === 'alignment-frame') return `对齐 #${target.frame}`;
  if (target.kind === 'snapshot') return `快照 ${numbers.format(target.step)} 步`;
  if (target.kind === 'finding') return '定位诊断证据';
  return links[target.kind];
}

export function mountAIActivity(root, {openTarget, toggle, setIntervalSeconds}) {
  const panel = root.querySelector('#ai-feed-entries');
  const status = root.querySelector('#ai-feed-status');
  const message = root.querySelector('#ai-feed-message');
  const control = root.querySelector('#ai-feed-switch');
  const interval = root.querySelector('#ai-interval');
  let previousRun;
  let entriesKey;
  const seen = new Set();
  control.addEventListener('change', () => toggle(control.checked));
  interval.addEventListener('change', () => setIntervalSeconds(Number(interval.value)));

  function card(entry, animated) {
    const article = document.createElement('article');
    article.className = 'ai-entry';
    if (animated) article.classList.add('fresh');
    article.dataset.assessment = entry.assessment || 'informational';
    const header = document.createElement('div');
    header.className = 'ai-entry-header';
    const title = document.createElement('strong');
    title.textContent = labels[entry.phase] ?? '本机诊断';
    const date = new Date(entry.createdAt);
    const time = document.createElement('time');
    if (!Number.isNaN(date.valueOf())) time.textContent = stamp.format(date);
    header.append(title, time);
    const content = document.createElement('p');
    content.textContent = entry.text;
    article.append(header, content);
    if (entry.assessment === 'normal' && entry.text !== '当前未发现需要干预的问题') {
      const outcome = document.createElement('p');
      outcome.className = 'ai-normal';
      outcome.textContent = '当前未发现需要干预的问题';
      article.append(outcome);
    }
    const actions = document.createElement('div');
    actions.className = 'ai-entry-actions';
    for (const target of entry.targets ?? []) {
      const label = labelFor(target);
      if (!label) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = label;
      button.addEventListener('click', () => openTarget(target));
      actions.append(button);
    }
    if (actions.children.length) article.append(actions);
    const measured = (entry.evidence ?? []).filter(item => Number.isFinite(item.value)).filter(item => evidenceLabels[item.kind]);
    if (measured.length) {
      const detail = document.createElement('details');
      const caption = document.createElement('summary');
      caption.textContent = '本次采用的测量';
      const list = document.createElement('ul');
      for (const item of measured) {
        const node = document.createElement('li');
        node.textContent = `${evidenceLabels[item.kind]} ${numbers.format(item.value)}`;
        list.append(node);
      }
      detail.append(caption, list);
      article.append(detail);
    }
    return article;
  }

  function update({run, available, enabled, locked, schedule}) {
    if (run?.id !== previousRun) {
      seen.clear();
      previousRun = run?.id;
    }
    const feed = run?.aiFeed;
    const state = !enabled ? 'off' : feed?.state ?? (available?.status === 'unavailable' ? 'unavailable' : 'pending');
    control.disabled = locked;
    control.checked = enabled;
    interval.disabled = locked || !enabled;
    if (schedule?.intervalSeconds) {
      const value = String(schedule.intervalSeconds);
      if (!Array.from(interval.options).some(option => option.value === value)) {
        interval.append(new Option(`${value} 秒`, value));
      }
      interval.value = value;
    }
    status.textContent = stateText[state] ?? stateText.pending;
    status.dataset.state = state;
    message.textContent = state === 'off' ? '手动补拍诊断仍可使用。' :
      feed?.message || (state === 'unavailable' ? available?.message : '') ||
      '对齐或优化出现有效测量后，专用本地角色会复核当前状态。';
    const records = (feed?.entries ?? []).filter(entry => entry.source === 'workswarm-app-role' && entry.textMode === 'verified-choice');
    const key = JSON.stringify([run?.id, records]);
    if (key === entriesKey) return;
    entriesKey = key;
    const old = new Map(Array.from(panel.children, child => [child.dataset.id, child]));
    panel.replaceChildren(...records.slice().reverse().map(entry => {
      const item = old.get(entry.id) ?? card(entry, !seen.has(entry.id));
      item.dataset.id = entry.id;
      seen.add(entry.id);
      return item;
    }));
  }

  return {update};
}
