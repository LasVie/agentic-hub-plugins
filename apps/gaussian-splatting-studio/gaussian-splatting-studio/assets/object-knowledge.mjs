const recognitionStates = {
  pending: '等待足够的照片证据', observing: '正在本机检查来源照片', observed: '已记录可观察特征',
  likely: '可能的对象类别', unknown: '现有照片不足以确定类别', unavailable: '本机视觉目前不可用',
};
const phases = {intro: '对象介绍', view: '视点解说', answer: '本机回复', question: '你的问题', aligning: '照片配准', checkpoint: '拍摄覆盖',
  training: '高斯优化', complete: '训练成果'};
const targetLabels = {photo: '打开来源照片', coverage: '查看相机覆盖', alignment: '查看稀疏点云',
  orientation: '检查作品朝向', annotation: '在模型中标出', 'alignment-frame': '定位配准记录',
  snapshot: '定位训练快照', finding: '查看补拍证据', metrics: '实测指标', photos: '项目照片', export: '导出成果'};
const time = new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', second: '2-digit'});

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function control(text, callback) {
  const button = node('button', text, 'quiet');
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function citation(item) {
  try {
    const address = new URL(item.url);
    if (address.protocol !== 'https:' || address.username || address.password) return null;
    const link = node('a', item.title || '查看资料', 'knowledge-source');
    link.href = address.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch { return null; }
}

export function mountKnowledge({openTarget, previewPose, acceptPose, ask, readConversation}) {
  const byId = name => document.getElementById(name);
  const area = byId('knowledge-panel');
  const form = byId('knowledge-form');
  const question = byId('object-question');
  let recognitionKey, poseKey, pending = false;
  let selected, activeRun, inputAllowed = false;
  const conversation = mountConversation({scroll: byId('conversation-scroll'), rows: byId('knowledge-live'),
    earlier: byId('conversation-earlier'), resume: byId('conversation-resume'), empty: byId('conversation-empty'),
    count: byId('conversation-count'), fetchPage: readConversation, makeCard: makeEntry});

  function makeEntry(entry) {
    const card = node('article', null, 'knowledge-card');
    card.tabIndex = -1;
    card.dataset.entry = entry.id;
    const kind = entry.type ?? entry.phase;
    card.dataset.kind = kind;
    card.dataset.assessment = entry.assessment ?? 'informational';
    const top = node('div', null, 'knowledge-card-head');
    const date = new Date(entry.createdAt);
    const when = node('time', Number.isNaN(date.valueOf()) ? '' : time.format(date));
    if (!Number.isNaN(date.valueOf())) when.dateTime = date.toISOString();
    top.append(node('strong', phases[kind] ?? '本机解读'), when);
    card.append(top);
    if (entry.question) card.append(node('p', entry.question, 'quoted-question'));
    const userStatuses = {pending:'已提交 · 等待本机角色', failed:'未能获得答复', cancelled:'已取消', interrupted:'上次会话已结束'};
    const verified = entry.source === 'workswarm-app-role' && entry.textMode === 'verified-choice';
    const body = verified ? entry.text : entry.source === 'user' && kind === 'question' ? userStatuses[entry.status] : null;
    if (body) card.append(node('p', body));
    const sources = node('div', null, 'knowledge-card-actions');
    let photo = 0;
    for (const target of entry.targets ?? []) {
      const label = target.kind === 'photo' ? `来源照片 ${++photo}` : targetLabels[target.kind];
      if (label) sources.append(control(label, () => openTarget(target)));
    }
    sources.append(...(entry.citations ?? []).map(citation).filter(Boolean));
    if (sources.childElementCount) card.append(sources);
    return card;
  }

  function updatePoses(run, pose) {
    const current = run?.id;
    if (current !== activeRun) selected = undefined;
    activeRun = current;
    const state = run?.orientation ? 'manual' : pose?.state;
    const usable = Boolean(run && pose);
    byId('pose-panel').hidden = !usable;
    byId('pose-callout').hidden = !usable;
    if (!usable) return;
    const titles = {manual: '已保存正面', ready: '已自动校正', 'needs-confirmation': '朝向待确认', unavailable: '朝向证据不足'};
    const detail = state === 'manual' ? '当前保留你已确认的正面与竖直方向。'
      : state === 'ready' ? '从实测相机与对象外观建立统一方向。正面和复位共用当前坐标系。'
      : '可以先试看来自真实相机的建议。对称或缺少外观证据的对象可能没有唯一正面。';
    byId('pose-badge').textContent = titles[state] ?? titles.unavailable;
    byId('pose-callout-status').textContent = titles[state] ?? titles.unavailable;
    byId('pose-callout').dataset.state = state ?? 'unavailable';
    byId('pose-detail').textContent = detail;
    const key = JSON.stringify([current, state, Boolean(run.aligned), pose.candidates]);
    if (key === poseKey) return;
    poseKey = key;
    selected = undefined;
    const entries = state === 'manual' ? [] : pose.candidates ?? [];
    byId('pose-confirm').hidden = true;
    byId('pose-candidates').replaceChildren(...entries.slice(0, 3).map((candidate, index) => {
      const card = node('div', null, 'pose-option');
      if (candidate.cameraId && /^[a-f\d]{64}$/.test(candidate.cameraId)) {
        const photo = node('img');
        photo.src = `/api/photo/${candidate.cameraId}`;
        photo.alt = '';
        photo.loading = 'lazy';
        card.append(photo);
      }
      const label = candidate.reason === 'visual-face' ? `试看正面 ${index + 1}`
        : candidate.reason === 'invert-upright' ? '翻转竖直' : `试看视点 ${index + 1}`;
      const choose = control(label, () => {
        selected = candidate;
        previewPose(candidate);
        for (const option of byId('pose-candidates').querySelectorAll('button')) option.setAttribute('aria-pressed', String(option === choose));
        byId('pose-confirm').hidden = !run.aligned;
      });
      choose.setAttribute('aria-pressed', 'false');
      card.append(choose);
      return card;
    }));
  }

  function update({state, available, run, pose, enabled, archive, feature, schedule, historyScope, historyStatus}) {
    updatePoses(run, pose);
    const result = state?.recognition;
    const signature = JSON.stringify(result);
    if (signature !== recognitionKey) {
      recognitionKey = signature;
      const flag = result?.state ?? 'pending';
      area.dataset.recognition = flag;
      byId('object-name').textContent = result?.label || '对象待识别';
      byId('object-status').textContent = result?.message || recognitionStates[flag] || recognitionStates.pending;
      const featureLabels = {
        sculpture: '雕塑形态', face: '面部形态', eyes: '眼部', 'eye-line': '双眼排列',
        'face-outline': '面部轮廓', 'frontal-face': '正面结构', 'profile-face': '侧面结构',
        'face-detected': '检测到面部', 'facial-landmarks': '有面部关键点', 'face-landmarks': '有面部关键点',
        building: '建筑结构', symmetric: '可能对称',
      };
      const features = (result?.features ?? []).map(key => featureLabels[key]).filter(Boolean);
      byId('object-features').replaceChildren(...features.map(item => node('span', item)));
      byId('object-sources').replaceChildren(...(result?.evidenceIds ?? []).slice(0, 3).map((id, index) =>
        control(`识别照片 ${index + 1}`, () => openTarget({kind: 'photo', id}))));
      byId('object-source-details').hidden = !result?.evidenceIds?.length;
    }
    const ready = available?.status && !['unavailable','failed'].includes(available.status);
    const busy = pending || Boolean(schedule?.inFlight) || [state?.state, run?.aiFeed?.state, run?.advice?.state].includes('running') || state?.state === 'working';
    inputAllowed = Boolean(ready && (run?.id || ['observed', 'likely'].includes(result?.state)) && enabled && !archive
      && !schedule?.questionPending && schedule?.inFlight !== 'answer');
    byId('object-ask').disabled = !inputAllowed || pending;
    byId('object-question-label').textContent = feature ? `询问标注 · ${feature.label}` : '关于这件作品';
    form.classList.toggle('is-processing', busy);
    area.dataset.knowledge = busy ? 'running' : state?.state ?? 'idle';
    const currentStatus = busy ? '正在核对本机证据'
      : !enabled ? '自动解说已暂停'
      : !ready ? '本机助手暂不可用'
      : state?.state === 'failed' || run?.aiFeed?.state === 'failed' ? '本次未取得可核对的解说'
      : run?.stage === 'aligning' || run?.stage === 'training' ? '随重建实测更新'
      : '随视点和所选标注更新';
    byId('knowledge-state').textContent = currentStatus;
    const metric = byId('guide-latency');
    const lastDuration = schedule?.latency?.lastMs;
    metric.hidden = !Number.isFinite(lastDuration);
    if (!metric.hidden) {
      metric.textContent = `上次 ${(lastDuration / 1000).toFixed(1)} 秒`;
      metric.title = '上一次本机角色执行时间';
    }
    const intro = state?.entries?.find(entry => entry.type === 'intro' && entry.source === 'workswarm-app-role'
      && entry.textMode === 'verified-choice');
    const description = intro?.text?.split('具体作品的身份和出处有待核实。').at(-1)?.split('。')[0];
    const profile = byId('object-summary');
    profile.hidden = !description;
    if (description) {
      const excerpt = `背景 · ${description}。`;
      if (profile.textContent !== excerpt) profile.textContent = excerpt;
    }
    conversation.update(historyScope, historyStatus);
  }

  byId('pose-confirm').addEventListener('click', () => { if (selected) acceptPose(selected); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const query = question.value.trim();
    if (!inputAllowed || pending || !query) return;
    pending = true;
    byId('object-ask').disabled = true;
    byId('knowledge-state').textContent = '正在提交本机问题';
    try {
      if (await ask(query)) question.value = '';
    } finally {
      pending = false;
      byId('object-ask').disabled = !inputAllowed;
    }
  });

  return {update, locate: conversation.locate};
}
import {mountConversation} from './conversation.mjs';

