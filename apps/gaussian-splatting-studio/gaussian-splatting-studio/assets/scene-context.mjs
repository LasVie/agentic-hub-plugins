const coneSize = 25;
const degree = value => Number.isFinite(value) ? `${Math.round(value)}°` : '—';

export function coverageSectors(ranked, bins = 12) {
  const counts = Array.from({length: bins}, () => 0);
  for (const camera of ranked) {
    if (!Number.isFinite(camera.azimuth)) continue;
    const angle = (camera.azimuth + 360) % 360;
    counts[Math.floor(angle / 360 * bins)] += 1;
  }
  return counts;
}

function addControl(container, label, activate) {
  const control = container.ownerDocument.createElement('button');
  control.type = 'button';
  control.className = 'quiet';
  control.textContent = label;
  control.addEventListener('click', activate);
  container.append(control);
  return control;
}

function sourceLink(container, citation) {
  try {
    const url = new URL(citation.url);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    const link = container.ownerDocument.createElement('a');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = citation.title || '资料来源';
    container.append(link);
  } catch { /* Only valid, locally supplied citations open. */ }
}

export function mountSceneContext(stage, {openTarget, inspect, pointToPhoto}) {
  const get = selector => stage.querySelector(selector);
  const left = get('#scene-rail-left');
  const right = get('#scene-rail-right');
  const field = get('#scene-reading');
  const actions = get('#scene-reading-actions');
  const polar = get('.viewpoint-dial');
  const segments = polar.ownerDocument.createElement('div');
  segments.className = 'coverage-segments';
  polar.prepend(segments);
  const bands = Array.from({length: 12}, (_, index) => {
    const mark = polar.ownerDocument.createElement('i');
    mark.style.setProperty('--sector-angle', `${index * 30 + 15}deg`);
    segments.append(mark);
    return mark;
  });
  let coverageKey, readingKey, lastAngle;

  function drawCoverage(data) {
    const counts = coverageSectors(data.ranked);
    const occupied = counts.filter(Boolean).length;
    const nearest = data.nearby[0];
    const activeSector = Math.floor(data.azimuth / 30);
    const key = counts.join(',') + '/' + activeSector;
    if (coverageKey !== key) {
      coverageKey = key;
      const peak = Math.max(1, ...counts);
      for (const [index, band] of bands.entries()) {
        band.style.setProperty('--support', counts[index] / peak);
        band.classList.toggle('is-current', index === activeSector);
      }
      get('#scene-sector-count').textContent = `${occupied} / 12 个方位扇区`;
    }
    if (nearest) get('#scene-photos-caption').textContent = `最近 ${degree(nearest.angle)} · ${coneSize}° 内 ${data.supporting} 台已配准相机`;
    // Follow the short angular arc even across the scene's zero meridian.
    const angle = Number.isFinite(lastAngle) ? lastAngle + (((data.azimuth - lastAngle) % 360 + 540) % 360) - 180 : data.azimuth;
    lastAngle = angle;
    polar.style.setProperty('--scene-bearing', `${angle}deg`);
  }

  function drawReading(data, items, selectedId, markerStates, entries) {
    const verified = entries.filter(entry => entry.source === 'workswarm-app-role' && entry.textMode === 'verified-choice');
    const loaded = items.filter(item => markerStates.get(item.id) === 'onscreen');
    const selected = loaded.find(item => item.id === selectedId);
    const recommended = loaded.find(item => item.id !== selectedId);
    const annotation = selected && verified.findLast(entry => entry.annotationId === selected.id && ['view','answer'].includes(entry.type));
    const intro = !selected ? verified.findLast(entry => entry.type === 'intro') : undefined;
    const closest = data.nearby[0];
    const key = JSON.stringify([selected?.id, recommended?.id, annotation?.id, intro?.id, data.status, closest?.id]);
    if (readingKey === key) return;
    readingKey = key;
    field.hidden = !closest && !selected && !intro && !recommended;
    actions.replaceChildren();
    const heading = get('#scene-reading-feature');
    const paragraph = get('#scene-reading-text');
    const badge = get('#scene-reading-status');
    if (selected) {
      heading.textContent = selected.label;
      badge.textContent = annotation ? '本机解说' : '照片与几何证据';
      paragraph.textContent = annotation?.text ?? `${selected.evidence.support} 张已配准原片支持此标注。打开细节可比对照片和局部高斯。`;
      addControl(actions, '检查该处', () => inspect(selected.id));
      const photo = annotation?.targets?.find(target => target.kind === 'photo' && selected.evidence.photoIds.includes(target.id));
      if (photo) addControl(actions, '解说所用原片', () => openTarget(photo));
    } else if (intro && recommended) {
      heading.textContent = recommended.label;
      badge.textContent = '对象背景 · 本机解说';
      paragraph.textContent = intro.text;
      addControl(actions, '从这处开始', () => inspect(recommended.id));
      if (intro.citations?.length) sourceLink(actions, intro.citations[0]);
    } else if (recommended) {
      heading.textContent = recommended.label;
      badge.textContent = '可复核位置';
      paragraph.textContent = `从 ${recommended.evidence.support} 张已配准照片开始核对此处。`;
      addControl(actions, '检查该处', () => inspect(recommended.id));
    } else {
      heading.textContent = data.status === 'gap' ? '此方向缺少邻近照片' : '沿当前方向核对原片';
      badge.textContent = '实测相机';
      paragraph.textContent = data.status === 'gap' ? '转到已有拍摄证据的方向，可区分可见轮廓与缺少观测的区域。'
        : '切换到最近的相机，比较原片与当前模型的轮廓和细节。';
      if (closest) addControl(actions, '前往最近拍摄方向', () => pointToPhoto(closest.id));
    }
    paragraph.title = paragraph.textContent;
  }

  return {
    update({data, items, selectedId, markerStates, entries, enabled}) {
      const visible = Boolean(enabled && data);
      left.hidden = right.hidden = !visible;
      if (!visible) { lastAngle = undefined; return; }
      drawCoverage(data);
      drawReading(data, items, selectedId, markerStates, entries);
    },
  };
}
