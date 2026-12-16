"""Author viewport anchors in the unchanged reconstruction frame from native observations."""

from dataclasses import dataclass
from itertools import combinations
import math
import re


SCHEMA = "gaussian-studio/annotations-v1"
PHOTO = re.compile(r"[0-9a-f]{64}\Z")
IDENTITY = re.compile(r"[a-z][a-z0-9-]{0,47}\Z")
FRAME = re.compile(r"(?:final|candidate-[0-9]+(?:-[0-9]+)?)\Z")
LABELS = {"face-eyes": "双眼观测位置", "face-nose": "鼻部观测位置", "face-mouth": "嘴部观测位置",
          "face-region": "照片对应的面部区域", "sparse-region": "多视角结构区"}
METHODS = {"face-eyes": "multiview-landmarks", "face-nose": "multiview-landmarks",
           "face-mouth": "multiview-landmarks", "face-region": "sparse-structure", "sparse-region": "sparse-structure"}
HEIGHT_LABELS = {"upper": "较高结构区", "middle": "中部结构区", "lower": "较低结构区"}


def frame_of(alignment):
    frame = alignment.get("coordinateFrame", "final")
    return frame if isinstance(frame, str) and FRAME.fullmatch(frame) else "final"


def result(frame, items=(), pending=False):
    return {"schema": SCHEMA, "state": "ready" if items else "pending" if pending else "needs-evidence",
            "coordinateFrame": frame, "items": list(items)}


def number(value, lo, hi):
    return type(value) in (int, float) and math.isfinite(value) and lo <= value <= hi


def photo_key(value):
    return isinstance(value, str) and PHOTO.fullmatch(value)


def _height_range(alignment):
    pose = alignment.get("canonicalPose")
    if not isinstance(pose, dict):
        return None
    frame, proof = pose.get("orientation"), pose.get("evidence")
    if not isinstance(frame, dict) or not isinstance(proof, dict):
        return None
    up = frame.get("up")
    total, agreeing = proof.get("registered"), proof.get("uprightViews")
    measured = (pose.get("upSource") == "face-landmarks" and pose.get("state") == "ready"
                or pose.get("upSource") == "capture-consensus" and type(total) is int and type(agreeing) is int
                and total >= 6 and agreeing >= .7 * total)
    if (not measured or not isinstance(up, list) or len(up) != 3 or not all(number(x, -1, 1) for x in up)
            or not math.isclose(math.hypot(*up), 1, abs_tol=.001)):
        return None
    rows = alignment.get("points", ())
    if not isinstance(rows, (tuple, list)):
        return None
    stride = max(1, (len(rows) + 1499) // 1500)
    heights = sorted(sum(v * axis for v, axis in zip(point[:3], up)) for point in rows[::stride]
                     if isinstance(point, (tuple, list)) and len(point) >= 3
                     and all(number(v, -1e9, 1e9) for v in point[:3]))
    if len(heights) < 40:
        return None
    limits = [heights[round((len(heights) - 1) * q)] for q in (.08, .3, .7, .92)]
    if limits[-1] - limits[0] < 1e-6 or limits[2] - limits[1] < .15 * (limits[-1] - limits[0]):
        return None
    return up, limits


def _regional_height(position, radius, measured):
    if measured is None:
        return None
    up, (floor, lower, upper, ceiling) = measured
    height = sum(v * axis for v, axis in zip(position, up))
    if height < floor - radius or height > ceiling + radius:
        return None
    if height + radius < lower:
        return "lower"
    if height - radius > upper:
        return "upper"
    if lower + radius <= height <= upper - radius:
        return "middle"
    return None


def verified(value, alignment, allowed):
    """Fail closed on malformed or stale sidecar/worker output without a live pose association."""
    frame = frame_of(alignment)
    if not isinstance(value, dict) or value.get("schema") != SCHEMA or value.get("coordinateFrame") != frame:
        return result(frame)
    sources = {row.get("id") for row in alignment.get("cameras", ())}.intersection(allowed)
    items = value.get("items")
    if not isinstance(items, list):
        return result(frame)
    accepted, used = [], set()
    height_range = _height_range(alignment) if any(isinstance(x, dict) and x.get("kind") == "sparse-region"
                                                    for x in items[:8]) else None
    for item in items[:8]:
        if not isinstance(item, dict):
            continue
        kind, identifier = item.get("kind"), item.get("id")
        if (not isinstance(kind, str) or kind not in LABELS or not isinstance(identifier, str)
                or not IDENTITY.fullmatch(identifier) or identifier in used):
            continue
        position, radius, evidence = item.get("position"), item.get("radius"), item.get("evidence")
        if (not isinstance(position, list) or len(position) != 3 or not all(number(n, -1e9, 1e9) for n in position)
                or not number(radius, 1e-9, 1e9) or not isinstance(evidence, dict)
                or evidence.get("method") != METHODS[kind]):
            continue
        ids = evidence.get("photoIds")
        support = evidence.get("support")
        if (not isinstance(ids, list) or not 2 <= len(ids) <= 8 or not all(photo_key(photo) and photo in sources for photo in ids)
                or len(set(ids)) != len(ids) or type(support) is not int or support != len(ids)):
            continue
        proof = {"method": METHODS[kind], "photoIds": ids, "support": support}
        if kind in {"face-eyes", "face-nose", "face-mouth"}:
            error = evidence.get("reprojectionPx")
            if not number(error, 0, 32):
                continue
            proof["reprojectionPx"] = error
        else:
            count = evidence.get("pointCount")
            if type(count) is not int or not 1 <= count <= 100_000:
                continue
            proof["pointCount"] = count
            observed = evidence.get("observedPhotoIds", [])
            if kind == "face-region":
                if not isinstance(observed, list) or not observed or not all(photo in ids for photo in observed):
                    continue
                proof["observedPhotoIds"] = observed
        label = LABELS[kind]
        if kind == "sparse-region" and re.fullmatch(r"sparse-region-[1-3]", identifier):
            band = _regional_height(position, radius, height_range)
            if band:
                label = HEIGHT_LABELS[band]
                proof["spatialBand"] = band
            label = f"{label} {identifier[-1]}"
        accepted.append({"id": identifier, "kind": kind, "label": label,
                         "position": position, "radius": radius, "evidence": proof})
        used.add(identifier)
    return result(frame, accepted)


@dataclass
class Camera:
    id: str
    position: object
    axes: object
    size: object
    focal: object
    principal: object

    def ray(self, uv, np):
        pixel = np.asarray((uv[0] * self.size[0], (1 - uv[1]) * self.size[1]))
        xy = (pixel - self.principal) / self.focal
        direction = np.asarray((xy[0], xy[1], 1.0)) @ self.axes
        return self, pixel, direction / np.linalg.norm(direction)

    def reprojection(self, point, pixel, np):
        x, y, depth = self.axes @ (point - self.position)
        if depth <= 1e-8:
            return math.inf
        return float(np.linalg.norm(self.principal + self.focal * (np.asarray((x, y)) / depth) - pixel))


def _cameras(alignment, np):
    cameras = {}
    for item in alignment.get("cameras", ()):
        key = item.get("id")
        if not photo_key(key):
            continue
        try:
            position, forward, up = (np.asarray(item[k], dtype=float) for k in ("position", "forward", "up"))
            size, focal, principal = (np.asarray(item[k], dtype=float) for k in ("size", "focal", "principal"))
        except (KeyError, ValueError, TypeError):
            continue
        if (any(vec.shape != (3,) or not np.all(np.isfinite(vec)) for vec in (position, forward, up))
                or any(vec.shape != (2,) or not np.all(np.isfinite(vec)) for vec in (size, focal, principal))
                or np.any(size < 32) or np.any(focal < 1)):
            continue
        right = np.cross(forward, up)
        if min(float(np.linalg.norm(right)), float(np.linalg.norm(forward))) < .8:
            continue
        forward /= np.linalg.norm(forward)
        right /= np.linalg.norm(right)
        down = np.cross(forward, right)
        cameras[key] = Camera(key, position, np.vstack((right, down, forward)), size, focal, principal)
    return cameras


def _intersection(rays, np):
    normal = np.zeros((3, 3))
    offset = np.zeros(3)
    for camera, _, ray in rays:
        residual = np.eye(3) - np.outer(ray, ray)
        normal += residual
        offset += residual @ camera.position
    try:
        return np.linalg.solve(normal, offset)
    except np.linalg.LinAlgError:
        return None


def _point_evidence(cameras, observations, feature, geometry, scale, np):
    rays = []
    cosine = math.cos(math.radians(6))
    for key, measurement in observations.items():
        uv = measurement.get("landmarks", {}).get(feature)
        if key in cameras and isinstance(uv, list) and len(uv) == 2 and all(number(n, 0, 1) for n in uv):
            camera, pixel, ray = cameras[key].ray(uv, np)
            limit = min(24, max(3, .015 * np.linalg.norm(camera.size)))
            rays.append((camera, pixel, ray, limit))
    if len(rays) < 2:
        return None

    def inliers(point):
        checked = [(row, row[0].reprojection(point, row[1], np)) for row in rays]
        return [(row, error) for row, error in checked if error <= row[3]]

    best = None
    for a, b in combinations(rays, 2):
        if abs(float(a[2] @ b[2])) >= cosine:
            continue
        point = _intersection((a[:3], b[:3]), np)
        if point is None or not np.all(np.isfinite(point)):
            continue
        supported = inliers(point)
        if len(supported) < max(2, (2 * len(rays) + 2) // 3):
            continue
        refined = _intersection([row[:3] for row, _ in supported], np)
        if refined is None or not np.all(np.isfinite(refined)):
            continue
        support = inliers(refined)
        if len(support) < len(supported):
            continue
        if np.min(np.linalg.norm(geometry - refined, axis=1)) > scale * .1:
            continue
        error = float(np.median([error for _, error in support]))
        score = (len(support), -error)
        if best is None or score > best[0]:
            best = score, refined, {row[0].id: error for row, error in support}
    return best[1:] if best else None


def _world_item(identifier, kind, point, radius, source_ids, **extra):
    photos = sorted(source_ids)[:8]
    return {"id": identifier, "kind": kind, "label": LABELS[kind], "position": [float(n) for n in point],
            "radius": float(radius), "evidence": {"method": METHODS[kind], "photoIds": photos,
                                                "support": len(photos), **extra}}


def _face_anchors(cameras, geometry, observations, scale, np):
    face_axes = (
        ("face-eyes", ("right-eye", "left-eye")),
        ("face-nose", ("nose",)),
        ("face-mouth", ("right-mouth", "left-mouth")),
    )
    candidates = []
    for kind, names in face_axes:
        points = [_point_evidence(cameras, observations, name, geometry, scale, np) for name in names]
        if not all(point is not None for point in points):
            continue
        sources = set.intersection(*(set(point[1]) for point in points))
        proximity = float(np.linalg.norm(points[0][0] - points[-1][0]))
        if len(sources) < 2 or proximity > scale * .3:
            continue
        selected = sorted(sources)[:8]
        error = max(float(np.median([p[1][source] for source in selected])) for p in points)
        center = np.asarray([p[0] for p in points]).mean(axis=0)
        candidates.append(_world_item(kind, kind, center, max(scale * .008, proximity / 2),
                                      selected, reprojectionPx=round(error, 2)))
    return candidates


def _face_patch(tracks, cameras, observations, scale, np):
    best = None
    for photo, observation in observations.items():
        box = observation.get("faceBounds")
        if photo not in cameras or not isinstance(box, list) or len(box) != 4:
            continue
        center = ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
        size = (box[2] - box[0], box[3] - box[1])
        if not all(.03 < side <= .9 for side in size):
            continue
        candidates = []
        width, height = cameras[photo].size
        for point, sources in tracks:
            pixel = sources.get(photo)
            if pixel is None:
                continue
            u, v = pixel[0] / width, 1 - pixel[1] / height
            error = math.hypot((u - center[0]) / size[0], (v - center[1]) / size[1])
            if error <= .27:
                candidates.append((error, point, sources))
        if len(candidates) < 4:
            continue
        median = np.median(np.asarray([row[1] for row in candidates]), axis=0)
        for error, point, sources in sorted(candidates, key=lambda row: row[0])[:12]:
            if float(np.linalg.norm(point - median)) > scale * .12:
                continue
            score = (len(sources), -error)
            if best is None or score > best[0]:
                best = score, point, sources, len(candidates), photo
    if best:
        _, center, sources, count, observed = best
        keep = [observed] + [photo for photo in sorted(sources) if photo != observed][:7]
        return _world_item("face-region", "face-region", center, scale * .035, keep,
                           pointCount=count, observedPhotoIds=[observed])
    return None


def measure(alignment, native_tracks, observations, np):
    cameras = _cameras(alignment, np)
    tracks = [(np.asarray(point, dtype=float), {photo: uv for photo, uv in sources.items() if photo in cameras})
              for point, sources in native_tracks]
    tracks = [(point, sources) for point, sources in tracks
              if len(sources) >= 2 and point.shape == (3,) and np.all(np.isfinite(point))]
    frame = frame_of(alignment)
    if len(tracks) < 12:
        return result(frame)
    geometry = np.asarray([point for point, _ in tracks])
    center = np.median(geometry, axis=0)
    scale = float(np.median([np.linalg.norm(camera.position - center) for camera in cameras.values()]))
    if not number(scale, 1e-6, 1e9):
        return result(frame)
    items = _face_anchors(cameras, geometry, observations, scale, np)
    if not items and (patch := _face_patch(tracks, cameras, observations, scale, np)):
        items.append(patch)
    local_radius = max(scale * .026, 1e-6)
    central = np.linalg.norm(geometry - center, axis=1)
    cutoff = float(np.percentile(central, 88))
    ranked = sorted(range(len(tracks)), key=lambda index: (-len(tracks[index][1]), central[index], index))
    count = 0
    for index in ranked[:512]:
        point, source = tracks[index]
        if central[index] > cutoff or any(np.linalg.norm(point - item["position"]) < scale * .13 for item in items):
            continue
        in_patch = int(np.count_nonzero(np.linalg.norm(geometry - point, axis=1) < local_radius))
        if in_patch < 3:
            continue
        count += 1
        items.append(_world_item(f"sparse-region-{count}", "sparse-region", point, local_radius, source,
                                 pointCount=in_patch))
        if count >= 3:
            break
    return verified(result(frame, items), alignment, cameras)
