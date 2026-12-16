"""Evidence-linked catalogue notes and view questions for a local App Role."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
import re
from threading import Event, Thread
from time import monotonic
from uuid import uuid4

from annotations import IDENTITY as ANNOTATION, SCHEMA as ANNOTATION_SCHEMA, verified as verify_annotations
from assistant_history import RECENT_MESSAGES, photo_scope


PHOTO = re.compile(r'[0-9a-f]{64}\Z')
REVISION = re.compile(r'[0-9a-f]{20}\Z')
FACE_FEATURES = {'face', 'eyes', 'eye-line', 'face-outline', 'frontal-face', 'profile-face', 'face-detected',
                 'extended-earlobes', 'curl-like-texture', 'head-silhouette', 'sculpture-shape',
                 'eyes-visible', 'face-landmarks', 'facial-landmarks', 'nose', 'mouth', 'ears', 'surface-texture'}
LABELS = {'buddha-head': '可能是佛像头部', 'face-sculpture': '可能是头像雕塑', 'sculpture': '可能是雕塑',
          'bridge': '可能是桥梁', 'building': '可能是建筑', 'vessel': '可能是容器',
          'bottle': '可能是瓶形器物', 'bowl': '可能是碗形器物', 'skull': '可能是颅骨形物体',
          'dice': '可能是骰子', 'unknown': '主体类别待确认'}
OBJECT_TOPICS = {'buddha-head': ('iconography', 'history', 'technique'), 'face-sculpture': ('sculpture', 'technique'),
                 'sculpture': ('sculpture', 'technique'), 'bridge': ('bridge', 'engineering'),
                 'building': ('building', 'architecture'), 'vessel': ('ceramics', 'ceramic-materials'),
                 'bottle': ('ceramics', 'ceramic-materials'), 'bowl': ('ceramics', 'ceramic-materials'),
                 'skull': ('skull-display', 'skull-features'), 'dice': ('dice-patterns', 'dice-history')}
SOURCES = {
    'smithsonian-buddhas': ('史密森尼国家亚洲艺术博物馆 · 三尊佛像', 'https://asia.si.edu/research/essays/introducing-the-three-buddhas-and-a-bodhisattva/'),
    'met-buddhism': ('大都会艺术博物馆 · 佛教与佛教艺术', 'https://www.metmuseum.org/essays/buddhism-and-buddhist-art'),
    'met-techniques': ('大都会艺术博物馆 · 雕塑的材料与技术', 'https://www.metmuseum.org/essays/late-medieval-german-sculpture-materials-and-techniques'),
    'met-casting': ('大都会艺术博物馆 · 青铜雕塑铸造技术', 'https://www.metmuseum.org/essays/the-technique-of-bronze-statuary-in-ancient-greece'),
    'fhwa-types': ('美国联邦公路管理局 · 桥梁结构类型', 'https://www.fhwa.dot.gov/bridge/unusual.cfm'),
    'fhwa-truss': ('美国联邦公路管理局 · 桁架桥概述', 'https://www.fhwa.dot.gov/publications/research/infrastructure/structures/04098/04.cfm'),
    'nps-architecture': ('美国国家公园管理局 · 建筑保护设计指南', 'https://irma.nps.gov/DataStore/DownloadFile/583287#page=123'),
    'vam-ceramics': ('维多利亚与阿尔伯特博物馆 · 陶瓷术语', 'https://www.vam.ac.uk/articles/a-z-of-ceramics'),
    'smithsonian-skull': ('史密森尼学会 · 克罗马农人颅骨', 'https://www.si.edu/object/3d/homo-sapiens-cranium%3A09d681b2-5ae9-44a8-b444-8e31bb40305e'),
    'smithsonian-replicas': ('史密森尼展览 · 人类起源颅骨复制品', 'https://exhibits.si.edu/portfolio/humanoriginstravelingskulls/'),
    'met-dice': ('大都会艺术博物馆 · 罗马时期骰子', 'https://www.metmuseum.org/art/collection/search/551068'),
}
# Original Chinese summaries of the linked reference, deliberately restricted to class-level facts.
FACTS = {
    'iconography': ('佛像图像特征', '在佛教造像传统中，头顶肉髻常象征觉悟者的智慧。长耳垂与卷发也是许多佛像采用的图像特征。具体部位可结合清晰原照核对。', 'smithsonian-buddhas'),
    'history': ('佛教艺术背景', '佛教图像把教义和修行经验化为可观看的形象。佛陀的人形造像在公元最初几个世纪进入南亚艺术，并随佛教传播在亚洲各地发展出各自的风格。', 'met-buddhism'),
    'sculpture': ('雕塑体量与轮廓', '雕塑可以通过堆塑软质材料或从整块材料上刻削形成体量。对照正面与侧面有助于看清轮廓和体量的变化。', 'met-techniques'),
    'technique': ('雕塑工艺与材质', '常见雕塑工艺包括木石雕刻、泥塑与金属铸造。青铜失蜡法以蜡模型形成铸造空腔。照片外观只提供观察线索，具体材料与工艺需参考记录或检验。', 'met-casting'),
    'bridge': ('常见桥梁结构', '桥梁有拱桥、桁架桥、悬索桥与斜拉桥等类型。从侧面原照观察承重构件的排列，可以为判断桥型提供线索。', 'fhwa-types'),
    'engineering': ('桁架的构造', '桁架常用相接的杆件形成三角形排列。检查原照中的杆件、桥面与支承关系，有助于理解桥型；实际承载能力需要工程资料与检查。', 'fhwa-truss'),
    'building': ('建筑外立面', '建筑记录常区分屋顶、门窗与立面布局。对照相邻角度的原照，可以判断这些外部构件如何在立面上连续排列。', 'nps-architecture'),
    'architecture': ('建筑细部观察', '拱廊通常由连续的拱组成，拱可由柱或墩支承。近距离和侧面原照有助于核对立面上的开口与支承细节。', 'nps-architecture'),
    'ceramics': ('器物形制', '观察器物时，可分别比较口沿、器身与底部。外形相似的器物可能用于不同活动；具体用途需要结合尺寸、出处或馆藏记录核对。', 'vam-ceramics'),
    'ceramic-materials': ('陶瓷材料背景', '陶瓷包含陶器、炻器与瓷器等类型。原料与烧成工艺影响孔隙和表面外观；鉴别一件器物还要结合底部、胎体与出处等资料。', 'vam-ceramics'),
    'skull-display': ('颅骨复制品与展示', '博物馆可借助三维扫描和打印制作颅骨复制品，用于展示。这些方法保留了可观察的形状，物体身份仍需查阅标本或复制品记录。', 'smithsonian-replicas'),
    'skull-features': ('颅骨形态观察', '对照颅骨正面与侧面时，可注意眼眶上方的眉脊和颌部的轮廓。形态观察只能提供线索，不能确定这件物体的年代或来源。', 'smithsonian-skull'),
    'dice-patterns': ('骰子相对面', '一种常见的六面骰布局是相对面点数之和为七。可转动模型打开各面的原照，逐一核对点数与相对位置。', 'met-dice'),
    'dice-history': ('六面骰的历史', '近东的立方骰已有数千年历史，不同时期使用过不同的点数布局。器物的具体年代与用途需要出土或收藏记录。', 'met-dice'),
}

DWELL_SECONDS = .65
RECENT_INTERACTION_SECONDS = 60
MAX_QUESTIONS = 12
QUESTION_WINDOW_SECONDS = 180
RECENT_VIEW_SECTORS = 12
RECENT_INTROS = 19
VIEW_STAGES = {'checkpoint', 'training', 'complete'}
NAVIGATION_KINDS = {'orbit', 'pan', 'zoom', 'selection', 'mixed', 'heartbeat'}


class ExploreError(ValueError):
    def __init__(self, text, status=400):
        super().__init__(text)
        self.status = status


def _timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _number(value, minimum, maximum):
    return (type(value) in {int, float} and minimum <= value <= maximum and math.isfinite(value))


def _ids(values):
    return [value for value in values if isinstance(value, str) and PHOTO.fullmatch(value)]


def photo_key(identifiers):
    return tuple(sorted(set(identifiers)))


def recognition(observation, allowed):
    if not isinstance(observation, dict):
        return {'state': 'pending', 'label': '等待本地照片识别', 'category': 'unknown', 'features': [], 'evidenceIds': []}
    if observation.get('schema') != 'gaussian-studio/vision-v1' or observation.get('engine') != 'apple-vision':
        return {'state': 'unavailable', 'label': '本机识别暂不可用', 'category': 'unknown', 'features': [], 'evidenceIds': []}
    if observation.get('recognitionPending') is True:
        return {'state': 'observing', 'label': '本机正在核对主体线索', 'category': 'unknown', 'features': [], 'evidenceIds': []}
    state = observation.get('state')
    if state != 'observed':
        state = state if state in {'pending', 'observing', 'unavailable'} else 'unavailable'
        label = '正在检查本机来源照片' if state == 'observing' else '本机识别暂不可用'
        return {'state': state, 'label': label, 'category': 'unknown', 'features': [], 'evidenceIds': []}
    result = observation.get('recognition') or {}
    category = result.get('category')
    status = result.get('status')
    ids = [item for item in _ids(result.get('imageIds') or []) if item in allowed][:6]
    features = [item for item in result.get('features', []) if isinstance(item, str) and item in FACE_FEATURES]
    if category not in LABELS or status not in {'likely', 'observed'} or not ids:
        category, status = 'unknown', 'unknown'
        features, ids = [], []
    # Native classification supports a category suggestion. Semantic identity remains tentative.
    if category != 'unknown':
        status = 'likely'
    sources = {'apple-vision'}
    for evidence in result.get('evidence', []):
        if (category != 'unknown' and isinstance(evidence, dict) and evidence.get('source') == 'smolvlm'
                and evidence.get('label') == category and type(evidence.get('count')) is int and evidence['count'] >= 2):
            sources.add('smolvlm')
    return {'state': status, 'label': LABELS[category], 'category': category,
            'features': list(dict.fromkeys(features)), 'evidenceIds': list(dict.fromkeys(ids)),
            'source': '+'.join(sorted(sources))}


def _unit(direction):
    if not isinstance(direction, list) or len(direction) != 3 or not all(_number(v, -1, 1) for v in direction):
        return None
    length = math.sqrt(sum(v * v for v in direction))
    return [v / length for v in direction] if .95 <= length <= 1.05 else None


def measure_view(payload, alignment, allowed, observation=None, annotation=None):
    if not isinstance(payload, dict) or set(payload) != {'revisionId', 'azimuth', 'elevation', 'direction', 'cameraIds'}:
        raise ExploreError('视角参数无效。')
    azimuth, elevation = payload['azimuth'], payload['elevation']
    direction = _unit(payload['direction'])
    shown = payload['cameraIds']
    if not _number(azimuth, 0, 360) or not _number(elevation, -90, 90) or direction is None or not isinstance(shown, list):
        raise ExploreError('视角参数无效。')
    if len(shown) > 3 or len(_ids(shown)) != len(shown):
        raise ExploreError('来源照片列表无效。')
    summary = alignment.get('summary') or {}
    center = (summary.get('angularCoverage') or {}).get('center')
    if not isinstance(center, list) or len(center) != 3 or not all(_number(v, -1e12, 1e12) for v in center):
        raise ExploreError('当前版本缺少可用于测量视角的重建中心。', 409)
    angles = {}
    registered = set()
    for camera in alignment.get('cameras', []):
        identity, position = camera.get('id'), camera.get('position')
        if identity not in allowed or not isinstance(position, list) or len(position) != 3:
            continue
        if not all(_number(v, -1e12, 1e12) for v in position):
            continue
        registered.add(identity)
        delta = [point - origin for point, origin in zip(position, center)]
        length = math.sqrt(sum(v * v for v in delta))
        if length <= 1e-8:
            continue
        forward = _unit(camera.get('forward'))
        if forward is not None and sum(v * u for v, u in zip(delta, forward)) / length > -.25:
            continue
        cosine = sum(v * u for v, u in zip(delta, direction)) / length
        angles[identity] = math.degrees(math.acos(max(-1, min(1, cosine))))
    if not angles or any(identity not in angles for identity in shown):
        raise ExploreError('来源照片与当前配准版本不一致。', 409)
    closest = min(angles, key=lambda identity: (angles[identity], identity))
    separation = angles[closest]
    comparable = min((identity for identity in angles if identity != closest and 12 <= angles[identity] <= 45),
                     key=lambda identity: (angles[identity], identity), default=None)
    data = (observation or {}).get('observations') or {}
    source = data.get(closest) or {}
    faces = source.get('faces')
    cue = 'face-detected' if separation <= 22.5 and type(faces) is int and faces > 0 else None
    shown = list(dict.fromkeys(shown))
    measured = {'azimuth': round(azimuth % 360, 1), 'elevation': round(elevation, 1),
                'closestAngle': round(separation, 1), 'nearbyViews': sum(value <= 25 for value in angles.values()),
                'sourcePhotoIds': shown, 'closestPhotoId': closest, 'sourceCue': cue,
                'registeredCameras': len(registered), 'orientedCameras': len(angles)}
    if comparable:
        measured['comparisonPhotoId'] = comparable
        measured['comparisonAngle'] = round(angles[comparable], 1)
    if annotation:
        measured['annotationNearby'] = sum(angles.get(identity, math.inf) <= 25 for identity in annotation['photoIds'])
    return measured


def _navigation_pose(navigation, direction):
    if navigation is None:
        return None
    if not isinstance(navigation, dict) or set(navigation) != {'kind', 'zoom', 'target'}:
        raise ExploreError('视口移动参数无效。')
    kind, zoom, target = (navigation[key] for key in ('kind', 'zoom', 'target'))
    if (not isinstance(kind, str) or kind not in NAVIGATION_KINDS or not _number(zoom, 1e-8, 1e12)
            or not isinstance(target, list) or len(target) != 3 or not all(_number(v, -1e12, 1e12) for v in target)):
        raise ExploreError('视口移动参数无效。')
    return (direction, zoom, target)


def _navigation_change(previous, current, radius):
    first, before_zoom, before_target = previous
    second, after_zoom, after_target = current
    cosine = sum(a * b for a, b in zip(first, second))
    degrees = math.degrees(math.acos(max(-1, min(1, cosine))))
    zoom_change = abs(after_zoom / before_zoom - 1) * 100
    pan_change = math.dist(before_target, after_target) * 100 / radius if radius else 0
    values = (('orbit-degrees', degrees, 9), ('view-distance-change-percent', zoom_change, 8),
              ('view-target-shift-percent', pan_change, 4))
    return tuple({'kind': name, 'value': round(value, 1)} for name, value, limit in values if limit <= value <= 1e6)


def _navigation_reading(view, check):
    movement = view.get('navigation') or []
    if not movement:
        return check
    phrases = {'orbit-degrees': '转动约 {}°', 'view-distance-change-percent': '取景距离变化约 {}%',
               'view-target-shift-percent': '观察目标位移约为场景半径的 {}%'}
    observed = '，'.join(phrases[row['kind']].format(row['value']) for row in movement)
    cue = next((row['kind'] for row in movement if row['kind'] != 'orbit-degrees'), 'orbit-degrees')
    advice = {'view-distance-change-percent': '放大后可核对局部细节，细节是否有原始观测仍以对应照片为准。',
              'view-target-shift-percent': '可在原照中对照观察焦点附近的边缘，确认轮廓是否连续。',
              'orbit-degrees': '切换到链接的原照，对照刚转到一侧的轮廓，再检查相邻照片是否覆盖同一处。'}
    first = check.focuses[0]
    focus = Reading('view_navigation', '解释实际视口操作后值得核对的证据', observed + '。' + advice[cue],
                    first.targets, evidence=first.evidence + tuple(movement))
    return replace(check, focuses=(focus, *check.focuses))


def verified_annotation(identity, annotations, alignment, allowed):
    if (not isinstance(annotations, dict) or annotations.get('schema') != ANNOTATION_SCHEMA
            or annotations.get('state') != 'ready' or not alignment):
        return None
    items = annotations.get('items')
    if not isinstance(items, list):
        return None
    matches = [item for item in items if isinstance(item, dict) and item.get('id') == identity]
    if len(matches) != 1:
        return None
    checked = verify_annotations(dict(annotations, items=matches), alignment, allowed)['items']
    if not checked:
        return None
    item = checked[0]
    result = {key: item[key] for key in ('id', 'kind', 'label')}
    result.update(item['evidence'])
    if 'reprojectionPx' in result:
        result['reprojectionPx'] = round(result['reprojectionPx'], 2)
    return result


def _citations(*ids):
    return [{'id': identity, 'title': SOURCES[identity][0], 'url': SOURCES[identity][1]} for identity in dict.fromkeys(ids)]


@dataclass(frozen=True)
class Reading:
    intent: str
    label: str
    text: str
    targets: tuple = ()
    citations: tuple = ()
    evidence: tuple = ()
    assessment: str = 'informational'


@dataclass(frozen=True)
class GuideCheck:
    key: str
    phase: str
    focuses: tuple
    question: str = ''

    def prompt(self):
        rows = [f'{code}：{entry.label}。{entry.text}' for code, entry in zip('ABC', self.focuses)]
        context = ('用户问题：' + json.dumps(_model_question(self.question), ensure_ascii=False) + '\n') if self.question else ''
        return '在已有证据范围内选择最贴合的一项。只回复一个候选字母。\n' + context + '\n'.join(rows)

    def pick(self, text):
        if not isinstance(text, str) or len(text) > 32:
            return None
        match = re.fullmatch(r'(?:ACTION\s*=\s*)?([ABC])', text.strip())
        index = ord(match[1]) - ord('A') if match else len(self.focuses)
        return self.focuses[index] if index < len(self.focuses) else None


def _model_question(question):
    # Questions are visibly transcribed user text; URLs and paths have no role in these choices.
    question = re.sub(r'\b(?:https?|file)://\S+|(?:[A-Za-z]:)?[/\\][^\s]+', '〔链接或路径〕', question)
    return question[:160]


def _target(identity):
    return {'kind': 'photo', 'id': identity}


def _visible_annotation_sources(annotation, view):
    return [identity for identity in (view or {}).get('sourcePhotoIds', []) if identity in annotation['photoIds']]


def feature_readings(annotation, view=None, *, limits=False, explain_method=False, explain_sources=False):
    visible = _visible_annotation_sources(annotation, view)
    sources = list(dict.fromkeys(visible + annotation['photoIds']))[:3]
    targets = ({'kind': 'annotation', 'id': annotation['id']}, *(_target(identity) for identity in sources))
    evidence = ({'kind': 'annotation-supporting-photos', 'value': annotation['support']},
                {'kind': 'annotation-displayed-source-photos', 'value': len(visible)})
    if view:
        evidence += ({'kind': 'azimuth', 'value': view['azimuth']}, {'kind': 'elevation', 'value': view['elevation']})
        if 'annotationNearby' in view:
            evidence += ({'kind': 'annotation-nearby-source-photos', 'value': view['annotationNearby']},)
    name = annotation['label']
    support = annotation['support']
    prefix = f'标注「{name}」由 {support} 张已配准原照支持。'
    if annotation['method'] == 'multiview-landmarks':
        basis = '工作室使用多张原照中对应的面部关键点定位该区域。'
    elif annotation['kind'] == 'face-region':
        count = len(annotation['observedPhotoIds'])
        basis = f'在 {count} 张原照里检测到面部范围，并将范围与多视角结构点关联。'
        evidence += ({'kind': 'annotation-detected-face-photos', 'value': count},)
    else:
        basis = '工作室使用已匹配的稀疏结构点定位该区域。'
    if 'pointCount' in annotation:
        basis += f'局部采样含 {annotation["pointCount"]} 个结构点。'
        evidence += ({'kind': 'annotation-sparse-points', 'value': annotation['pointCount']},)
    if 'reprojectionPx' in annotation:
        value = annotation['reprojectionPx']
        basis += f'重投影误差约 {value} 像素。'
        evidence += ({'kind': 'annotation-reprojection-px', 'value': value},)
    comparison = f'当前显示的原照中有 {len(visible)} 张支持「{name}」。先打开所链接的图像，核对该位置与相邻轮廓。' if visible else (
        f'可打开「{name}」所链接的原照核对局部轮廓。当前视角的遮挡和细节清晰度需要在原照中确认。')
    caution = f'「{name}」提供的是可核对的位置线索。对照不同照片时，可留意哪些侧面有遮挡，哪些边缘仍可直接观察。'
    if limits:
        prefix += '现有标注仅支持位置核对，无法确定所问的具体属性或成因。'
    context = prefix + basis if explain_method else prefix if limits or explain_sources else ''
    return (Reading('annotation_evidence', '说明标注位置与可核对的测量', prefix + basis, targets, evidence=evidence,
                    assessment='uncertain' if limits else 'informational'),
            Reading('annotation_compare', '从支持该标注的原照核对局部', context + comparison, targets, evidence=evidence,
                    assessment='uncertain' if limits else 'informational'),
            Reading('annotation_observation', '区分标注关联与原照可见细节',
                    context + caution,
                    targets, evidence=evidence, assessment='uncertain' if limits else 'informational'))


def _fact(topic, subject):
    label, text, source = FACTS[topic]
    return Reading(topic, label, text, tuple(_target(i) for i in subject['evidenceIds'][:3]),
                   tuple(_citations(source)), ({'kind': 'reference-background'},))


def _scope(subject):
    category = subject['category']
    names = tuple(_target(i) for i in subject['evidenceIds'][:3])
    if category == 'unknown':
        text = '现有本机照片线索不足以判断主体类别。可用清晰的全貌与侧面原照确认外形，关键历史信息需要独立出处。'
    else:
        text = '本机照片给出了类别线索。具体作品名称、年代、出处与材料需要独立记录或检查。可打开用于识别的原照核对。'
    return Reading('identity_unverified', '说明可验证范围与资料需求', text, names, assessment='uncertain')


def intro_check(subject):
    topics = OBJECT_TOPICS.get(subject['category'], ())
    if not topics:
        return None
    conclusion = f'{subject["label"]}。以下为类别背景，具体作品的身份和出处有待核实。'
    entries = tuple(Reading(fact.intent, fact.label, conclusion + fact.text, fact.targets, fact.citations, fact.evidence)
                    for fact in (_fact(key, subject) for key in topics[:2]))
    return GuideCheck('intro', 'intro', entries)


def comparison_readings(comparison):
    ref, current = comparison['referenceStep'], comparison['currentStep']
    before, after = comparison['referenceCount'], comparison['currentCount']
    difference = comparison['countDelta']
    targets = ({'kind': 'snapshot', 'step': ref}, {'kind': 'snapshot', 'step': current})
    facts = ({'kind': 'reference-step', 'value': ref}, {'kind': 'current-step', 'value': current},
             {'kind': 'reference-splats', 'value': before}, {'kind': 'current-splats', 'value': after},
             {'kind': 'comparison-splats-delta', 'value': difference})
    counts = f'参考第 {ref:,} 步有 {before:,} 个高斯基元，当前第 {current:,} 步有 {after:,} 个。'
    direction = '增加' if difference > 0 else '减少'
    change = f'两份校样的基元数量相差 {abs(difference):,}，当前{direction}。' if difference else '两份校样的基元数量相同。'
    return (
        Reading('comparison_counts', '解释两个已验证校样的基元变化',
                counts + change + '数量用于记录训练过程，外观仍可在同一视角核对。', targets, evidence=facts),
        Reading('comparison_outline', '建议在相同视角核对校样的局部轮廓',
                counts + '可定位同一个轮廓或纹理区域，再切换两份校样，观察局部外观的变化。', targets, evidence=facts),
        Reading('comparison_quality_scope', '说明目前的测量能够支持哪些结论',
                f'第 {ref:,} 步和第 {current:,} 步都是已保存校样。' + change + '要判断局部外观是否更接近真实主体，可以用同一张已配准照片逐项核对。',
                targets, evidence=facts),
    )


def view_check(view, annotation=None, subject=None):
    if view.get('comparison'):
        return GuideCheck('view', 'view', comparison_readings(view['comparison']))
    if annotation:
        return GuideCheck('view', 'view', feature_readings(annotation, view))
    azimuth, elevation = view['azimuth'], view['elevation']
    closest, angle = view['closestPhotoId'], view['closestAngle']
    count = view['nearbyViews']
    facts = ({'kind': 'azimuth', 'value': azimuth}, {'kind': 'elevation', 'value': elevation},
             {'kind': 'closest-source-angle', 'value': angle}, {'kind': 'nearby-source-cameras', 'value': count})
    suffix = ('可在相邻原照中找同一条边缘，检查它在重建中的走向是否连续。' if count >= 2
              else '请先打开最近一张原照，确认这个方向上哪些边缘实际可见。')
    basic = Reading('view_support', '说明当前视角与实际来源支持',
                    f'这一侧附近有 {count} 个已配准拍摄位置。{suffix}',
                    tuple(_target(identity) for identity in dict.fromkeys([closest] + view['sourcePhotoIds'])), evidence=facts)
    if angle >= 30:
        next_view = Reading('view_gap', '指出缺少邻近相机支持的方向并建议补拍',
                            '这一侧缺少接近的拍摄视角。可以先查看最近原照。如果这个部位需要精细重建，可沿两者之间分几步补拍，保留相邻画面的共同细节。',
                            (_target(closest), {'kind': 'coverage'}), evidence=facts, assessment='attention')
    else:
        second = view.get('comparisonPhotoId')
        comparison_targets = (_target(closest), _target(second)) if second else (_target(closest),)
        comparison_facts = facts + ({'kind': 'comparison-source-angle', 'value': view['comparisonAngle']},) if second else facts
        compare = ('可先打开最近原照，再看链接的另一张原照，比较同一边缘从两个拍摄位置是否都能辨认。' if second else
                   '可先在最近原照中找一个清晰的细节，再向邻侧转动，观察轮廓是否仍与照片对应。')
        next_view = Reading('view_compare', '从原照比较同一轮廓在两个方向的可见程度',
                            compare, comparison_targets, evidence=comparison_facts)
    choices = [next_view, basic] if angle >= 30 else [basic, next_view]
    if view['sourceCue'] == 'face-detected':
        choices.append(Reading('view_face', '指出最近原照中实际检测到的面部线索',
                               '最近的来源照片里检测到了面部区域。可先在那里核对外轮廓与面部的位置，再从邻侧比较可见范围。',
                               (_target(closest),), evidence=facts + ({'kind': 'source-face-detected', 'value': 1},)))
    else:
        choices.append(Reading('view_source', '检查可复核的对应原照',
                               '打开最近的一张已配准照片，先核对表面纹理或遮挡。原照能够帮助区分拍到的细节和视口中的模糊区域。',
                               (_target(closest),), evidence=facts))
    if subject and subject.get('evidenceIds') and subject['category'] in OBJECT_TOPICS and count > 0:
        reference = _fact(OBJECT_TOPICS[subject['category']][0], subject)
        text = f'{subject["label"]}。' + reference.text
        choices.append(Reading('view_subject_context', '从来源照片检查可能的主体类别特征', text,
                               reference.targets, reference.citations, facts + reference.evidence))
    return GuideCheck('view', 'view', tuple(choices))


def _varied_view(check, history):
    recent = [entry for entry in history if entry['type'] == 'view'][-6:]
    recent_answers = [entry for entry in history[-6:] if entry['type'] == 'answer']
    previous_text = {entry['text'] for entry in recent + recent_answers}
    useful = [focus for focus in check.focuses if focus.text not in previous_text]
    if not useful:
        return None
    if recent and any(focus.intent != recent[-1]['intent'] for focus in useful):
        useful = [focus for focus in useful if focus.intent != recent[-1]['intent']]
    priorities = {entry['intent']: index for index, entry in enumerate(recent)}
    useful.sort(key=lambda focus: priorities.get(focus.intent, -1))
    return replace(check, focuses=tuple(useful[:3]))


def answer_check(question, subject, view, annotation=None):
    query = question.casefold()
    category = subject['category']
    if re.search(r'谁做|是谁|作者|创作者|哪位艺术家|哪里出土|文物编号|哪一尊|哪位佛|哪位菩萨|哪个朝代|哪一年|真实身份|值多少钱|产权|市场价|名为|具体年代|出处|来自哪|真假|赝品|馆藏于|who made|which dynasty|provenance|authentic', query):
        scope = _scope(subject)
        support = Reading('identify_evidence', '说明确认具体作品所需的独立证据',
                          '要确认这件作品的身份，可核对铭文、原始来源或馆藏档案；照片分类与重建提供的是外观线索。',
                          scope.targets, assessment='uncertain')
        return GuideCheck('answer', 'answer', (scope, support), question)
    if view and view.get('comparison') and re.search(r'对照|比较|快照|校样|步骤|哪个阶段|reference|snapshot|compare', query):
        return GuideCheck('answer', 'answer', comparison_readings(view['comparison']), question)
    if annotation and re.search(r'这里|这个(?:区域|点|标注|位置|特征)|(?:当前|所选)的?(?:标注|区域)|这边|局部|形状|轮廓|证据|怎么标|鼻|眼|嘴|口部|面部|眶|this (?:area|feature|mark|point)|here|eye|nose|mouth', query):
        limits = bool(re.search(r'为什么|成因|真假|颜色|材质|材料|闭着|损伤|是否.*有|why|material|color|damage|closed', query))
        method = bool(re.search(r'定位|怎么标|怎么找|哪里来的位置|如何.*得出|how.*(?:locat|mark|plac)', query))
        sources = bool(re.search(r'原片|原照|照片|对应|source photo|original photo|correspond', query))
        options = feature_readings(annotation, view, limits=limits, explain_method=method, explain_sources=sources)
        return GuideCheck('answer', 'answer', options, question)
    if view and re.search(r'当前视角|角度|背面|侧面|正面|这里|这边|原照|遮挡|覆盖|看不清|camera|angle|coverage|back view', query):
        choices = view_check(view, annotation, subject).focuses[:3]
        return GuideCheck('answer', 'answer', choices, question)
    topics = OBJECT_TOPICS.get(category, ())
    selected = None
    if category == 'buddha-head' or re.search(r'佛像|佛教|菩萨|buddh|ushnisha', query):
        feature_overview = category == 'buddha-head' and re.search(
            r'哪些(?:外观)?(?:特征|细节)|有何特征|值得观察|what features|details to look for', query)
        if feature_overview or re.search(r'头顶|肉髻|耳垂|长耳|卷发|标识|发型|寓意|象征|ushnisha|earlobe|curl', query):
            selected = 'iconography'
        elif re.search(r'佛教|艺术|为什么|历史|文化|修行|意义|冥想|信仰|buddh|meaning|history|symbol', query):
            selected = 'history'
    if re.search(r'材料|材质|工艺|石头|木头|青铜|泥|怎么制作|material|carv|made of|metal|陶瓷|玻璃|porcelain', query):
        selected = ('ceramic-materials' if 'ceramic-materials' in topics else
                    'technique' if 'technique' in topics else selected)
    if category == 'bridge' and re.search(r'桥|拱|桁架|结构|杆件|bridge|truss', query):
        selected = 'engineering' if re.search(r'桁架|杆件|truss', query) else 'bridge'
    if category == 'building' and re.search(r'建筑|拱|门|窗|立面|structure|architect|window|arch', query):
        selected = 'architecture' if re.search(r'拱|柱|arch|column', query) else 'building'
    if 'ceramics' in topics and re.search(r'瓶|碗|容器|用来|形状|形制|陶器|vessel|bowl|bottle', query):
        selected = selected or 'ceramics'
    if 'sculpture' in topics and re.search(r'雕像|雕塑|造型|轮廓|sculpture|shape', query):
        selected = selected or 'sculpture'
    if category == 'skull' and re.search(r'颅骨|头骨|眼眶|下颌|眉脊|模型|复制|skull|cranium|mandible|replica', query):
        selected = 'skull-display' if re.search(r'模型|复制|replica', query) else 'skull-features'
    if category == 'dice' and re.search(r'骰|点数|相对面|dice|opposite faces', query):
        selected = 'dice-history' if re.search(r'历史|起源|history|origin', query) else 'dice-patterns'
    if not selected and re.search(r'是什么|介绍|背景|介绍一下|what is|overview', query) and topics:
        selected = topics[0]
    if selected:
        background = _fact(selected, subject)
        explanation = Reading(background.intent, background.label,
                              '作为背景资料，' + background.text + ' 这件物体的具体信息仍需独立核实。',
                              background.targets, background.citations, background.evidence)
        return GuideCheck('answer', 'answer', (background, explanation), question)
    scope = _scope(subject)
    unknown = Reading('unknown_question', '现有测量与资料没有涵盖这个问题',
                      '目前的来源照片、重建测量与已收录的参考资料无法回答这个具体问题。'
                      '可从清晰原照、物体标记或独立出处资料继续核实。', scope.targets, assessment='uncertain')
    return GuideCheck('answer', 'answer', (unknown, scope), question)


def new_exploration():
    return {'state': 'pending', 'message': '等待可核对的本机照片或视角。', 'entries': [],
            'attempted': [], 'recentViews': []}


def _record(container):
    state = container.get('exploration')
    if not isinstance(state, dict):
        state = container['exploration'] = new_exploration()
    elif 'recentViews' not in state:
        attempted = state['attempted']
        state['recentViews'] = [key for key in attempted if key.startswith('view-')][-RECENT_VIEW_SECTORS:]
        state['attempted'] = [key for key in attempted if not key.startswith('view-')]
    return state


def _has_budget(attempts, now, window, limit):
    while attempts and now - attempts[0] >= window:
        attempts.popleft()
    return len(attempts) < limit


class Exploration:
    """Own recognition and local viewing state. The FeedCoordinator owns all model calls."""
    def __init__(self, project):
        self.project = project
        self.project.shared_visual_enabled = True
        self.closed = Event()
        self.vision_cancel = Event()
        self.vision_thread = None
        self.vision_due = monotonic() + 2
        self.wanted = None
        self.views = {}
        self.interactions = {}
        self.navigation_poses = {}
        self.selections = {}
        self.selection_versions = {}
        self.pending_question = None
        self.running = None
        self.question_attempts = deque()
        self.last_question = -3
        for container in [project.data, *project.data.get('runs', [])]:
            state = _record(container)
            if state['state'] == 'running':
                state.update(state='pending', message='上次检查已结束，已验证记录仍可查看。')
            observation = container.get('visualObservation') or {}
            if observation.get('state') == 'observing' or observation.get('recognitionPending') is True:
                container.pop('visualObservation', None)

    def photos_changed(self):
        with self.project.lock:
            self.vision_due = monotonic() + 2
            self.vision_cancel.set()
            self.wanted = None
            if self.pending_question and self.pending_question[0] is None:
                self.project.history.close_question(self.pending_question[1], 'cancelled')
                _record(self.project.data).update(state='cancelled', message='照片已变更，之前暂存的问题已取消。')
                self.pending_question = None

    def close(self):
        self.closed.set()
        self.vision_cancel.set()
        with self.project.lock:
            if self.pending_question:
                self.project.history.close_question(self.pending_question[1], 'interrupted')
            if self.running and self.running[3] == 'answer':
                self.project.history.close_question(self.running[1], 'interrupted')
        if self.vision_thread:
            self.vision_thread.join(timeout=1)

    def suspend(self):
        if self.pending_question:
            container = self._container(self.pending_question[0])
            self.project.history.close_question(self.pending_question[1], 'cancelled')
            _record(container).update(state='cancelled', message='本机助手已关闭，暂存问题已取消。')
            self.pending_question = None

    def _container(self, revision):
        if revision is None:
            return self.project.data
        try:
            return self.project.lookup(revision)
        except LookupError:
            raise ExploreError('找不到该重建版本。', 404) from None

    def _current_photos(self, container):
        if container is self.project.data:
            return photo_key(_ids(row['id'] for row in container.get('photos', [])))
        return photo_key(_ids(container.get('photoIds') or []))

    def _observation(self, container):
        result = container.get('visualObservation')
        if not isinstance(result, dict) or tuple(result.get('photoKey', [])) != self._current_photos(container):
            return None
        return result

    def _subject(self, container):
        return recognition(self._observation(container), set(self._current_photos(container)))

    def pump_recognition(self):
        if self.closed.is_set() or monotonic() < self.vision_due or self.vision_thread and self.vision_thread.is_alive():
            return
        data = self.project.data
        if self._observation(data) is not None or not data.get('photos'):
            return
        photos = [self.project.photo_path(item) for item in data['photos']]
        key = self._current_photos(data)
        self.vision_cancel = Event()
        cancel = self.vision_cancel
        data['visualObservation'] = {'schema': 'gaussian-studio/vision-v1', 'engine': 'apple-vision',
                                     'state': 'observing', 'photoKey': list(key)}
        self.vision_thread = Thread(target=self._recognise, args=(photos, key, cancel), name='studio-object-observer', daemon=True)
        self.vision_thread.start()

    def _recognise(self, photos, key, cancel):
        try:
            import visual_observer
            result = visual_observer.observe_photos(photos, cancel=cancel.is_set,
                                                    on_pose_ready=lambda frames: self._publish_observation(frames, key, cancel, True))
        except (ImportError, RuntimeError, ValueError, OSError, TypeError):
            result = {'schema': 'gaussian-studio/vision-v1', 'engine': 'apple-vision', 'state': 'unavailable'}
        self._publish_observation(result, key, cancel)

    def _publish_observation(self, result, key, cancel, pending=False):
        with self.project.lock:
            data = self.project.data
            if (self.closed.is_set() or cancel.is_set() or cancel is not self.vision_cancel
                    or self._current_photos(data) != key):
                return
            if not isinstance(result, dict) or result.get('schema') != 'gaussian-studio/vision-v1' or result.get('engine') != 'apple-vision':
                result = {'schema': 'gaussian-studio/vision-v1', 'engine': 'apple-vision', 'state': 'unavailable'}
            prior = self._observation(data) or {}
            if result.get('state') != 'observed' and prior.get('state') == 'observed':
                result = prior
            record = dict(result, photoKey=list(key), recognitionPending=pending)
            data['visualObservation'] = record
            for run in data.get('runs', []):
                if self._current_photos(run) == key:
                    run['visualObservation'] = record
            self.project.save()

    def bind(self, revision):
        with self.project.lock:
            self.wanted = revision
            run = self._container(revision)
            related = self._observation(self.project.data)
            if related and related['state'] == 'observed' and self._current_photos(run) == tuple(related['photoKey']):
                run['visualObservation'] = related
                self.project.save()

    def public(self, revision):
        with self.project.lock:
            container = self._container(revision)
            state = _record(container)
            view = self.views.get(revision)
            scope = self._current_photos(container)
            entries = [{key: value for key, value in item.items() if key not in {'photoKey', 'viewContext'}} for item in state['entries']
                       if tuple(item.get('photoKey', scope)) == scope]
            enabled = self.project.data.get('aiFeedEnabled', True) is not False
            return {'state': state['state'] if enabled else 'off',
                    'message': state['message'] if enabled else '本机助手已关闭，已验证的记录仍保留。', 'entries': entries,
                    'recognition': self._subject(container), 'view': view[1] if view else None,
                    'selection': self._public_selection(revision)}

    def _public_selection(self, revision):
        annotation = self.selections.get(revision)
        if not annotation or not self._feature_revision_current(revision, self._container(revision)):
            return None
        snapshot = self.views.get(revision)
        view = snapshot[1] if snapshot else None
        if view and view.get('annotationId') != annotation['id']:
            view = None
        return {**{key: annotation[key] for key in ('id', 'kind', 'label', 'support')},
                'visiblePhotoIds': _visible_annotation_sources(annotation, view)}

    def _feature_revision_current(self, revision, container):
        return (revision is not None and revision == self.project.data.get('active') and container.get('aligned')
                and container.get('stage') in VIEW_STAGES
                and self._current_photos(container) == self._current_photos(self.project.data))

    def _annotation(self, revision, container, identity, alignment=None):
        if identity is None:
            return None
        if not isinstance(identity, str) or not ANNOTATION.fullmatch(identity):
            raise ExploreError('标注编号无效。')
        if not self._feature_revision_current(revision, container):
            raise ExploreError('请在当前已配准版本中选择标注。', 409)
        geometry = alignment if alignment is not None else self.project.run_alignment(container)
        feature = verified_annotation(identity, self.project.run_annotations(container), geometry,
                                      set(self._current_photos(container)))
        if feature is None:
            raise ExploreError('当前版本没有这条可核对的标注。', 409)
        return feature

    def _select(self, revision, annotation):
        if revision in self.selections and self.selections[revision] == annotation:
            return
        self.selections[revision] = annotation
        self.selection_versions[revision] = self.selection_versions.get(revision, 0) + 1
        self.interactions[revision] = monotonic()
        self.views.pop(revision, None)
        if self.pending_question and self.pending_question[0] == revision:
            self.project.history.close_question(self.pending_question[1], 'cancelled')
            self.pending_question = None
            state = _record(self._container(revision))
            state.update(state='cancelled', message='所选标注已变化，暂存问题已取消。')
            self.project.save()

    def update_selection(self, payload):
        if set(payload) != {'revisionId', 'annotationId'}:
            raise ExploreError('请指定要查看的标注。')
        revision, identity = payload['revisionId'], payload['annotationId']
        if not isinstance(revision, str) or not REVISION.fullmatch(revision):
            raise ExploreError('请指定重建版本。')
        with self.project.lock:
            container = self._container(revision)
            if revision != self.project.data.get('active'):
                raise ExploreError('请在当前重建版本中选择标注。', 409)
            self._select(revision, self._annotation(revision, container, identity))
            self.wanted = revision
            return self._public_selection(revision)

    def _match_selected_annotation(self, revision, annotation):
        if annotation is None:
            return None
        if revision in self.selections:
            if annotation != self.selections[revision]:
                raise ExploreError('标注选择已变化，请重新选择后再试。', 409)
        else:
            self._select(revision, annotation)
        return annotation

    def _comparison(self, revision, run, supplied):
        if supplied is None:
            return None
        if not isinstance(supplied, dict) or set(supplied) != {'referenceStep', 'currentStep'}:
            raise ExploreError('校样对照参数无效。')
        ref, current = supplied['referenceStep'], supplied['currentStep']
        if (not all(type(step) is int and 1 <= step <= 30000 for step in (ref, current))
                or ref == current):
            raise ExploreError('请使用两个不同的校样步数。')
        if not self._feature_revision_current(revision, run):
            raise ExploreError('只能解说当前重建版本的校样对照。', 409)
        latest = {item['step']: item['count'] for item in run.get('snapshots', []) if _number(item.get('count'), 1, 400_000)}
        for step in (ref, current):
            path = self.project.run_dir(run) / 'snapshots' / f'step-{step}.ply'
            if step not in latest or not path.is_file() or path.is_symlink():
                raise ExploreError('对照需要两个已保存并验证的校样。', 409)
        return {'referenceStep': ref, 'currentStep': current, 'referenceCount': latest[ref],
                'currentCount': latest[current], 'countDelta': latest[current] - latest[ref]}

    def update_view(self, payload):
        revision = payload.get('revisionId')
        if not isinstance(revision, str) or not REVISION.fullmatch(revision):
            raise ExploreError('请指定重建版本。')
        with self.project.lock:
            container = self._container(revision)
            if container.get('stage') not in VIEW_STAGES or not container.get('aligned'):
                raise ExploreError('请等待实际配准完成后再解说视角。', 409)
            alignment = self.project.run_alignment(container)
            if not alignment:
                raise ExploreError('当前版本缺少实际配准数据。', 409)
            data = {key: value for key, value in payload.items() if key not in {'annotationId', 'navigation', 'comparison'}}
            annotation = self._annotation(revision, container, payload.get('annotationId'), alignment)
            view = measure_view(data, alignment, set(self._current_photos(container)), self._observation(container), annotation)
            navigation = payload.get('navigation')
            pose = _navigation_pose(navigation, _unit(data['direction']))
            comparison = self._comparison(revision, container, payload.get('comparison'))
            self._match_selected_annotation(revision, annotation)
            sector = (int((view['azimuth'] + 15) % 360 // 30), int((view['elevation'] + 90) // 30))
            key = f'view-{sector[0]}-{sector[1]}'
            if annotation and view['annotationNearby'] > 0:
                view['annotationId'] = annotation['id']
                key = f'{key}:{annotation["id"]}'
            if comparison:
                view['comparison'] = comparison
                key = f'{key}:compare-{comparison["referenceStep"]}-{comparison["currentStep"]}'
            recent = self.views.get(revision)
            now = monotonic()
            previous = self.navigation_poses.get(revision)
            movement = ()
            if pose and previous and navigation['kind'] != 'heartbeat':
                radius = ((alignment.get('summary') or {}).get('angularCoverage') or {}).get('radius')
                movement = _navigation_change(previous, pose, radius if _number(radius, 1e-9, 1e12) else None)
            if pose and navigation['kind'] != 'heartbeat' and (movement or previous is None):
                self.navigation_poses[revision] = pose
            anchor = self.navigation_poses.get(revision)
            if anchor and pose:
                suffix = sha256(json.dumps(anchor, separators=(',', ':')).encode('ascii')).hexdigest()[:10]
                key = f'{key}:{suffix}'
            changed = not recent or recent[0] != key
            heartbeat = navigation and navigation['kind'] == 'heartbeat'
            if changed and not heartbeat:
                self.interactions[revision] = now
            if movement:
                view['navigation'] = list(movement)
            elif not changed and recent[1].get('navigation'):
                view['navigation'] = recent[1]['navigation']
            stamp = now if changed else recent[2]
            self.views[revision] = (key, view, stamp)
            self.wanted = revision
            return view

    def ask(self, payload):
        if set(payload) - {'annotationId'} != {'revisionId', 'question'}:
            raise ExploreError('请填写一条问题。')
        revision, question = payload['revisionId'], payload['question']
        if revision is not None and (not isinstance(revision, str) or not REVISION.fullmatch(revision)):
            raise ExploreError('请指定有效的重建版本。')
        if not isinstance(question, str) or not 1 <= len(question) <= 240 or not question.strip():
            raise ExploreError('请填写 1 至 240 个字符的问题。')
        question = ' '.join(question.split())
        if not question.isprintable():
            raise ExploreError('问题包含不可显示的字符。')
        with self.project.lock:
            container = self._container(revision)
            state = _record(container)
            if self.pending_question or self.running and self.running[3] == 'answer':
                raise ExploreError('请等待上一个问题完成。', 409)
            if not _has_budget(self.question_attempts, monotonic(), QUESTION_WINDOW_SECONDS, MAX_QUESTIONS):
                raise ExploreError('本机助手收到的提问较密集。请稍候再提问。', 429)
            annotation = self._annotation(revision, container, payload.get('annotationId'))
            self._match_selected_annotation(revision, annotation)
            identity = 'answer-' + uuid4().hex[:12]
            self.project.history.submit_question(revision, identity, question, photo_scope(self._current_photos(container)))
            self.wanted = revision
            self.pending_question = (revision, identity, question, annotation)
            state.update(state='pending', message='问题已进入本机助手队列。')
            self.project.save()
            return identity

    def take(self, priority, configured, enabled):
        if not enabled or self.closed.is_set():
            return None
        if priority != bool(self.pending_question):
            return None
        time = monotonic()
        revision = self.pending_question[0] if priority else self.wanted
        if not priority and revision is None:
            active = self.project.data.get('active')
            if active and self._current_photos(self._container(active)) == self._current_photos(self.project.data):
                revision = active
        container = self._container(revision)
        state = _record(container)
        current = self.views.get(revision)
        subject = self._subject(container)
        scope = self._current_photos(container)
        digest = sha256(''.join(scope).encode('ascii')).hexdigest()[:12]
        intro_key = f'intro-{subject["category"]}-{digest}'
        if (not priority and configured and revision and scope and subject['category'] in OBJECT_TOPICS
                and intro_key not in state['attempted'] and self.project.history.has_draft_introduction(photo_scope(scope), intro_key)):
            state['attempted'] = (state['attempted'] + [intro_key])[-RECENT_INTROS:]
            self.project.save()
        annotation = None
        if priority:
            revision, identity, question, annotation = self.pending_question
            if annotation and not self._feature_revision_current(revision, container):
                self.project.history.close_question(identity, 'cancelled')
                self.pending_question = None
                state.update(state='cancelled', message='重建版本已变化，暂存问题已取消。')
                self.project.save()
                return None
            self.wanted = revision
            if not configured:
                self.project.history.close_question(identity, 'failed')
                self.pending_question = None
                state.update(state='unavailable', message='请先配置工作室专用的本机 WorkSwarm 路由。')
                self.project.save()
                return None
            if time - self.last_question < 3:
                return None
            check = answer_check(question, subject, current[1] if current else None, annotation)
            self.pending_question = None
            self.last_question = time
            self.question_attempts.append(time)
        elif not configured:
            if not configured and (subject['state'] == 'likely' or current) and state['state'] != 'unavailable':
                state.update(state='unavailable', message='可查看本机证据。启用项目专用的本机 WorkSwarm 路由后可生成解说。')
                self.project.save()
            return None
        elif subject['category'] in OBJECT_TOPICS and intro_key not in state['attempted']:
            identity = intro_key
            check = intro_check(subject)
        elif (current and container.get('stage') in VIEW_STAGES and time - current[2] >= DWELL_SECONDS
              and time - self.interactions.get(revision, -math.inf) <= RECENT_INTERACTION_SECONDS):
            identity = current[0]
            if current[1].get('annotationId') and self._feature_revision_current(revision, container):
                annotation = self.selections.get(revision)
            check = view_check(current[1], annotation, subject)
            if identity in state['recentViews']:
                latest = next((item for item in reversed(state['entries']) if item.get('viewContext') == identity), None)
                identity = f'{identity}:followup'
                if latest is None or identity in state['recentViews']:
                    return None
                check = replace(check, focuses=tuple(focus for focus in check.focuses if focus.intent != latest['intent']))
                if len(check.focuses) < 2:
                    return None
            elif not current[1].get('comparison'):
                check = _navigation_reading(current[1], check)
            check = _varied_view(check, state['entries'])
        else:
            return None
        if check is None:
            return None
        if check.phase == 'intro':
            state['attempted'] = (state['attempted'] + [identity])[-RECENT_INTROS:]
        elif check.phase == 'view':
            state['recentViews'] = (state['recentViews'] + [identity])[-RECENT_VIEW_SECTORS:]
        state.update(state='running', message='WorkSwarm 本机助手正在核对眼前的证据。')
        self.running = (revision, identity, scope, check.phase)
        self.project.save()
        context = current[0] if check.phase == 'view' else None
        return (revision, identity, check, scope, self.selection_versions.get(revision, 0), annotation, context)

    def finish(self, job, result, cancelled, *, elapsed_ms=None):
        revision, identity, check, scope, selection_version, annotation, context = job
        self.running = None
        if self.closed.is_set():
            return
        container = self._container(revision)
        state = _record(container)
        moved = check.phase == 'view' and (container.get('stage') not in VIEW_STAGES or revision != self.wanted
                                           or not self.views.get(revision) or self.views[revision][0] != context)
        changed = check.phase != 'intro' and self.selection_versions.get(revision, 0) != selection_version
        if annotation and not self._feature_revision_current(revision, container):
            changed = True
        if cancelled or scope != self._current_photos(container) or moved or changed:
            if check.phase == 'answer':
                self.project.history.close_question(identity, 'cancelled')
            if check.phase == 'intro' and identity in state['attempted']:
                state['attempted'].remove(identity)
            state.update(state='cancelled', message='已切换工作对象或视角，等待新的观察。')
        elif result.get('status') == 'commented' and (selected := result.get('focus')) in check.focuses:
            entry_id = f'{identity}-{uuid4().hex[:12]}' if check.phase == 'view' else identity
            entry = {'id': entry_id, 'type': check.phase, 'createdAt': _timestamp(), 'intent': selected.intent,
                     'assessment': selected.assessment, 'text': selected.text, 'source': 'workswarm-app-role',
                     'textMode': 'verified-choice', 'citations': selected.citations, 'targets': selected.targets,
                     'evidence': selected.evidence, 'photoKey': list(scope)}
            if check.question:
                entry['question'] = check.question
            if context:
                entry['viewContext'] = context
            if elapsed_ms is not None:
                entry['elapsedMs'] = elapsed_ms
            if type(result.get('roleMs')) is int:
                entry['roleMs'] = result['roleMs']
            if annotation and {'kind': 'annotation', 'id': annotation['id']} in selected.targets:
                entry['annotationId'] = annotation['id']
            try:
                self.project.history.publish(revision, 'exploration', entry, photo_scope(scope),
                                             answered=identity if check.phase == 'answer' else None)
            except OSError:
                state.update(state='failed', message='未能保存本机解说，请检查项目存储。')
            else:
                state['entries'] = (state['entries'] + [entry])[-RECENT_MESSAGES:]
                state.update(state='healthy', message='已保存来源可核对的本机助手解说。')
        else:
            if check.phase == 'answer':
                self.project.history.close_question(identity, 'failed')
            state.update(state='unavailable' if result.get('status') == 'unavailable' else 'failed',
                         message=result.get('message') or '这次没有取得可核对的本机解释。')
        self.project.save()
