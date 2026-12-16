"""Estimate a display frame from solved cameras and optional local visual observations."""

from dataclasses import dataclass
from itertools import combinations
from math import acos, asin, cos, degrees, hypot, isfinite, radians
from random import Random
from statistics import median


def _vector(value, size=3):
    if (isinstance(value, (tuple, list)) and len(value) == size
            and all(type(n) in (int, float) and isfinite(n) and abs(n) <= 10**12 for n in value)):
        return tuple(value)
    return None


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _scale(a, factor):
    return tuple(x * factor for x in a)


def _subtract(a, b):
    return tuple(x - y for x, y in zip(a, b))


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _unit(a):
    length = hypot(*a)
    return _scale(a, 1 / length) if length > 1e-9 else None


def _mean(vectors):
    return tuple(sum(values) / len(values) for values in zip(*vectors))


def _project(a, normal):
    return _unit(_subtract(a, _scale(normal, _dot(a, normal))))


def _angle(a, b):
    return degrees(acos(max(-1, min(1, _dot(a, b)))))


def _orientation(up, front):
    return {"schema": "gaussian-studio/orientation-v1",
            "up": [round(n, 9) for n in up], "front": [round(n, 9) for n in front]}


@dataclass
class Camera:
    id: str
    position: tuple
    forward: tuple
    up: tuple
    right: tuple
    size: tuple
    direction: tuple
    coverage: int


def _cameras(alignment):
    coverage = alignment.get("summary", {}).get("angularCoverage", {})
    origin = _vector(coverage.get("center"))
    if origin is None:
        return []
    cameras = []
    known = set()
    for item in alignment.get("cameras", []):
        photo_id = item.get("id")
        if not isinstance(photo_id, str) or photo_id in known:
            continue
        position = _vector(item.get("position"))
        u = _vector(item.get("up"))
        f = _vector(item.get("forward"))
        size = _vector(item.get("size"), 2)
        if position is None or u is None or f is None or not size or min(size) <= 0:
            continue
        forward = _unit(f)
        up = _project(u, forward) if forward else None
        direction = _unit(_subtract(position, origin))
        if not up or not direction:
            continue
        observations = item.get("observations", 0)
        cameras.append(Camera(photo_id, position, forward, up, _cross(forward, up), size,
                              direction, max(0, observations) if type(observations) is int else 0))
        known.add(photo_id)
    return cameras


def _view_up(votes, tolerance):
    """Find a signed world axis whose projections agree with independent image-up observations."""
    if not votes:
        return None, []
    cosine = cos(radians(tolerance))
    stride = max(1, (len(votes) + 23) // 24)
    examples = votes[::stride]
    candidates = [item[1] for item in examples]
    candidates.extend(_cross(_cross(a.forward, u), _cross(b.forward, v))
                      for (a, u), (b, v) in combinations(examples, 2)
                      if abs(_dot(a.forward, b.forward)) < cos(radians(14)))
    candidates.append(_mean([item[1] for item in votes]))
    best_axis, best_inliers, best_score = None, [], (0, 0)
    for value in candidates:
        axis = _unit(value)
        if not axis:
            continue
        for axis in (axis, _scale(axis, -1)):
            support = []
            for record, target in votes:
                agreement = _dot(axis, target) / max(1e-8, hypot(_dot(axis, target),
                    _dot(axis, _cross(record.forward, target))))
                if agreement >= cosine and abs(_dot(axis, record.forward)) <= .8:
                    support.append((record, agreement))
            score = (len(support), sum(value for _, value in support))
            if score > best_score:
                best_axis, best_inliers, best_score = axis, [item for item, _ in support], score
    return best_axis, best_inliers


def _landmark_votes(cameras, observations):
    for camera in cameras:
        row = observations.get(camera.id, {})
        if not isinstance(row, dict) or row.get("faces") != 1 or row.get("eyesVisible") is not True:
            continue
        center = _vector(row.get("center"), 2)
        image_up = _vector(row.get("up2d"), 2)
        if not center or not image_up or not all(.13 <= n <= .87 for n in center):
            continue
        area = row.get("area")
        if type(area) not in (float, int) or not .018 <= area <= .85:
            continue
        yaw, pitch = row.get("yawDeg"), row.get("pitchDeg")
        if row.get("faceSource") == "yunet":
            if row.get("frontalEvidence") is not True:
                continue
        elif not _vector([yaw, pitch], 2) or abs(yaw) > 24 or abs(pitch) > 33:
            continue
        x = image_up[0] * camera.size[0]
        y = image_up[1] * camera.size[1]
        direction = _unit(tuple(a * x + b * y for a, b in zip(camera.right, camera.up)))
        if direction:
            yield camera, direction


def _face_front(votes, up):
    eligible = [(camera, planar) for camera, _ in votes if
                (planar := _project(camera.direction, up)) and abs(_dot(camera.direction, up)) < .65]
    # Repeated captures at effectively the same azimuth do not corroborate the front.
    sectors = []
    for index, (_, direction) in enumerate(eligible):
        group = tuple(i for i, (_, other) in enumerate(eligible) if _angle(direction, other) <= 30)
        if any(7 <= _angle(eligible[a][1], eligible[b][1]) <= 48 for a, b in combinations(group, 2)):
            sectors.append((len(group), index, group))
    if not sectors:
        return None, [], eligible
    count, anchor_index, group = max(sectors, key=lambda item: item[0])
    anchor = eligible[anchor_index][1]
    if any(other_count >= 2 and _angle(anchor, eligible[other_index][1]) > 50
           for other_count, other_index, _ in sectors):
        return None, [], eligible
    if count < max(2, (2 * len(eligible) + 2) // 3):
        return None, [], eligible
    return _unit(_mean([eligible[i][1] for i in group])), [eligible[i][0] for i in group], eligible


def _open_view(cameras, up):
    views = []
    typical_tracks = max(1, median(camera.coverage for camera in cameras))
    for camera in cameras:
        planar = _project(camera.direction, up)
        if not planar or _dot(camera.forward, camera.direction) > -.3:
            continue
        elevation = degrees(asin(max(-1, min(1, _dot(camera.direction, up)))))
        quality = min(2, camera.coverage / typical_tracks)
        views.append((abs(elevation - 8) - 3 * quality, camera, planar, elevation))
    return sorted(views, key=lambda item: (item[0], item[1].id))


def _scene_plane(alignment, cameras):
    """Offer a candidate plane only when many actual points share a camera-facing side."""
    source = alignment.get("points", [])
    stride = max(1, (len(source) + 499) // 500)
    points = [p for row in source[::stride] if (p := _vector(row[:3]))]
    if len(points) < 60:
        return None, 0
    origin = tuple(median(point[i] for point in points) for i in range(3))
    distances = [hypot(*_subtract(camera.position, origin)) for camera in cameras]
    tolerance = median(distances) * .009
    if tolerance < 1e-9:
        return None, 0
    uniform = Random(417)
    best = 0
    normal = None
    for _ in range(96):
        a, b, c = uniform.sample(points, 3)
        n = _unit(_cross(_subtract(b, a), _subtract(c, a)))
        if n is None:
            continue
        offset = _dot(a, n)
        count = sum(abs(_dot(point, n) - offset) <= tolerance for point in points)
        if count <= best:
            continue
        side = [_dot(camera.position, n) - offset for camera in cameras]
        facing = sum(distance > tolerance for distance in side) - sum(distance < -tolerance for distance in side)
        if abs(facing) < .8 * len(cameras):
            continue
        normal = n if facing > 0 else _scale(n, -1)
        best = count
    support = round(100 * best / len(points), 1)
    return (normal, support) if support >= 42 else (None, support)


def estimate_pose(alignment, visual=None):
    cameras = _cameras(alignment)
    evidence = {"registered": len(cameras), "uprightViews": 0, "faceViews": 0,
                "frontalViews": 0, "reason": "too-few-cameras"}
    result = {"state": "unavailable", "orientation": None, "upSource": None, "frontSource": "uncertain",
              "cameraId": None, "evidence": evidence, "candidates": []}
    if len(cameras) < 3:
        return result
    visual_state = visual.get("state") if isinstance(visual, dict) else None
    visual_ready = visual_state == "observed"
    observations = visual.get("observations") if visual_ready else None
    if not isinstance(observations, dict):
        observations = {}
    votes = list(_landmark_votes(cameras, observations))
    evidence["faceViews"] = len(votes)
    single = votes[0] if len(votes) == 1 else None
    face_up, face_inliers = _view_up(votes, 16)
    face_front, frontal, _ = _face_front(votes, face_up) if face_up else (None, [], [])
    corroborating = {camera.id for camera in face_inliers}
    if face_front and sum(camera.id in corroborating for camera in frontal) >= 2:
        up, up_source = face_up, "face-landmarks"
        evidence.update(uprightViews=len(face_inliers), frontalViews=len(frontal), reason="face-consensus")
    else:
        face_front, frontal = None, []
        up, inliers = _view_up([(camera, camera.up) for camera in cameras], 18)
        consensus = len(inliers) >= max(3, (3 * len(cameras) + 4) // 5)
        spread = max((_angle(a.direction, b.direction) for a, b in combinations(inliers, 2)), default=0)
        evidence["uprightViews"] = len(inliers)
        if consensus and spread >= 20:
            up_source = "capture-consensus"
        else:
            coverage = alignment.get("summary", {}).get("angularCoverage", {})
            basis = coverage.get("basis", [])
            plane = _vector(basis[2]) if coverage.get("available") and len(basis) == 3 else None
            plane = _unit(plane) if plane else None
            signs = [1 if _dot(plane, camera.up) > .35 else -1 if _dot(plane, camera.up) < -.35 else 0
                     for camera in cameras] if plane else []
            surface, support = _scene_plane(alignment, cameras)
            if surface:
                up, up_source = surface, "scene-plane"
                evidence["planeSupportPercent"] = support
            elif signs:
                up, up_source = _scale(plane, 1 if sum(signs) >= 0 else -1), "capture-plane"
                if abs(sum(signs)) < max(2, len(signs) * .35):
                    evidence["upSign"] = "ambiguous"
            elif single:
                up, up_source = single[1], "face-landmark-candidate"
            else:
                evidence["reason"] = "upright-uncertain"
                return result
        if votes:
            evidence["reason"] = "ambiguous-face-views"
        elif visual_ready:
            evidence["reason"] = "no-frontal-cue"
        else:
            evidence["reason"] = "vision-pending" if visual_state == "pending" else "vision-unavailable"
    views = _open_view(cameras, up)
    if not views:
        evidence["reason"] = "no-level-camera"
        return result
    if face_front:
        evidence["frontalSpreadDegrees"] = round(max((_angle(_project(a.direction, up), _project(b.direction, up))
                                                      for a, b in combinations(frontal, 2)), default=0), 1)
        permitted = {camera.id for camera in frontal}
        primary = min((item for item in views if item[1].id in permitted),
                      key=lambda item: _angle(item[2], face_front), default=None)
        if primary:
            result.update(state="ready", orientation=_orientation(up, face_front), upSource=up_source,
                          frontSource="face-consensus", cameraId=primary[1].id)
    if result["state"] != "ready":
        _, camera, front, _ = views[0]
        result.update(state="needs-confirmation", orientation=_orientation(up, front), upSource=up_source,
                      frontSource="representative-camera", cameraId=camera.id)
    if single and result["state"] == "needs-confirmation":
        camera, image_up = single
        front = _project(camera.direction, image_up)
        if front:
            elevation = round(degrees(asin(max(-1, min(1, _dot(camera.direction, image_up))))), 1)
            suggestion = _orientation(image_up, front)
            result.update(orientation=suggestion, upSource="face-landmark-candidate",
                          frontSource="uncertain", cameraId=camera.id)
            result["candidates"].append({"cameraId": camera.id, "orientation": suggestion,
                                         "elevationDegrees": elevation, "reason": "visual-face"})
    for _, camera, direction, elevation in views:
        if any(_angle(direction, item["orientation"]["front"]) < 38 for item in result["candidates"]):
            continue
        result["candidates"].append({"cameraId": camera.id, "orientation": _orientation(up, direction),
                                     "elevationDegrees": round(elevation, 1), "reason": "representative-camera"})
        if len(result["candidates"]) == (2 if evidence.get("upSign") == "ambiguous" else 3):
            break
    if evidence.get("upSign") == "ambiguous":
        _, camera, front, elevation = views[0]
        result["candidates"].append({"cameraId": camera.id, "orientation": _orientation(_scale(up, -1), front),
                                     "elevationDegrees": round(-elevation, 1), "reason": "invert-upright"})
    return result


def same_camera_frame(previous, current):
    """Verify stable handedness and axes by shared solved cameras, independent of origin and scale."""
    before = {camera.id: camera for camera in _cameras(previous)}
    pairs = [(old, camera) for camera in _cameras(current) if (old := before.get(camera.id))]
    if len(pairs) < 3:
        return False
    agreed = [(a, b) for a, b in pairs if _angle(a.forward, b.forward) <= 8 and _angle(a.up, b.up) <= 8]
    if len(agreed) < max(3, (4 * len(pairs) + 4) // 5):
        return False
    directions = []
    for (a, b), (c, d) in combinations(agreed, 2):
        first, second = _unit(_subtract(a.position, c.position)), _unit(_subtract(b.position, d.position))
        if first and second:
            directions.append(_angle(first, second))
    return len(directions) >= 3 and median(directions) <= 10


class PoseFrames:
    """Keep one canonical suggestion per verified solve frame during COLMAP callbacks."""

    def __init__(self, visual=None):
        self.visual = visual
        self.frames = []

    def publish(self, alignment, component=None):
        eligible = [frame for frame in self.frames if component is None or frame["component"] == component]
        tracked = next((frame for frame in reversed(eligible) if same_camera_frame(frame["anchor"], alignment)), None)
        if tracked is None:
            ordinal = len(eligible) + 1
            name = "final" if component is None else f"candidate-{component}"
            if component is not None and ordinal > 1:
                name += f"-{ordinal}"
            tracked = {"component": component, "name": name, "anchor": alignment, "pose": None}
            self.frames.append(tracked)
        pose = tracked["pose"]
        if not pose or pose["state"] != "ready":
            measured = estimate_pose(alignment, self.visual)
            if measured["state"] == "ready" or pose is None and measured["orientation"]:
                # Once a view is visible, only corroborated visual evidence can
                # supersede its provisional framing in this same coordinate frame.
                tracked["pose"] = measured
            pose = tracked["pose"] or measured
            if component is None and pose is not measured and measured["state"] == "needs-confirmation":
                # New evidence can enrich the confirmable alternatives without
                # silently replacing the view that was shown during the solve.
                pose = dict(pose, evidence=measured["evidence"], candidates=measured["candidates"])
        alignment["coordinateFrame"] = tracked["name"]
        alignment["canonicalPose"] = pose
        return alignment
