"""Measure saved Gaussian centres around a verified viewport anchor."""

from dataclasses import dataclass
import math
import os
from pathlib import Path
import stat
import struct
from threading import BoundedSemaphore

from annotations import IDENTITY, number
from reconstruct import gaussian_layout
from studio_project import REVISION_ID, STEPS_MAX, StudioError


SCHEMA = "gaussian-studio/region-inspection-v1"
GRID = 4
RADII = (0.25, 0.5, 0.75, 1.0)
SCAN_PERMISSION = BoundedSemaphore(1)


@dataclass(frozen=True)
class Snapshot:
    path: Path
    count: int
    size: int


def snapshot_for(project, run, step):
    selected = next((snapshot for snapshot in run.get("snapshots", []) if snapshot.get("step") == step), None)
    if selected is None:
        raise StudioError("这个训练步数没有已保存的高斯快照。", 404)
    directory = project.run_dir(run) / "snapshots"
    path = directory / f"step-{step}.ply"
    resolved = path.resolve()
    if (not path.is_file() or path.is_symlink() or not resolved.is_relative_to(project.root.resolve())
            or type(selected.get("count")) is not int or type(selected.get("bytes")) is not int):
        raise StudioError("所选高斯快照缺少可核对的本机文件。", 404)
    return Snapshot(resolved, selected["count"], selected["bytes"])


def _unchanged(stat_before, stat_after):
    return (stat_before.st_dev, stat_before.st_ino, stat_before.st_size, stat_before.st_mtime_ns,
            stat_before.st_ctime_ns) == (stat_after.st_dev, stat_after.st_ino, stat_after.st_size,
                                       stat_after.st_mtime_ns, stat_after.st_ctime_ns)


def measure_region(snapshot, position, radius):
    occupied = set()
    annuli = [0 for _ in RADII]
    bands_squared = tuple(value * value for value in RADII)
    x, y, z = position
    left, right, bottom, top, back, front = x - radius, x + radius, y - radius, y + radius, z - radius, z + radius
    open_flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(snapshot.path, open_flags), "rb") as source:
        before = os.fstat(source.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_size != snapshot.size:
            raise ValueError("snapshot size changed")
        count, fields = gaussian_layout(source, before.st_size)
        if count != snapshot.count:
            raise ValueError("snapshot centre count changed")
        stride = 4 * len(fields)
        x_offset, y_offset, z_offset = (4 * fields.index(key) for key in ("x", "y", "z"))
        rows = min(8192, max(1, 512 * 1024 // stride))
        unpack = struct.Struct("<f").unpack_from
        for offset in range(0, count, rows):
            wanted = min(rows, count - offset) * stride
            block = source.read(wanted)
            if len(block) != wanted:
                raise ValueError("snapshot changed during inspection")
            for start in range(0, wanted, stride):
                a = unpack(block, start + x_offset)[0]
                b = unpack(block, start + y_offset)[0]
                c = unpack(block, start + z_offset)[0]
                if not all(map(math.isfinite, (a, b, c))):
                    raise ValueError("nonfinite Gaussian centre")
                if not (left <= a <= right and bottom <= b <= top and back <= c <= front):
                    continue
                u, v, w = (a - x) / radius, (b - y) / radius, (c - z) / radius
                distance = u * u + v * v + w * w
                if distance > 1:
                    continue
                band = next(index for index, edge in enumerate(bands_squared) if distance <= edge)
                annuli[band] += 1
                cell = tuple(min(GRID - 1, int((axis + 1) * GRID / 2)) for axis in (u, v, w))
                occupied.add(cell)
        if not _unchanged(before, snapshot.path.lstat()):
            raise ValueError("snapshot changed during inspection")
    return {
        "radius": radius, "centres": sum(annuli), "totalCentres": count, "occupiedCells": len(occupied),
        "totalCells": GRID**3, "gridSize": GRID,
        "radialBands": [{"maxRadiusFraction": edge, "centres": amount} for edge, amount in zip(RADII, annuli)],
    }, occupied


def inspect_region(project, request):
    required = {"revisionId", "annotationId", "step"}
    if not isinstance(request, dict) or set(request) - required - {"comparisonStep"} or not required <= set(request):
        raise StudioError("请指定已保存版本、区域标注和高斯快照。")
    revision, identifier, step, comparison = (request.get(key) for key in
                                               ("revisionId", "annotationId", "step", "comparisonStep"))
    if (not isinstance(revision, str) or not REVISION_ID.fullmatch(revision)
            or not isinstance(identifier, str) or not IDENTITY.fullmatch(identifier)
            or type(step) is not int or not 1 <= step <= STEPS_MAX
            or ("comparisonStep" in request and
                (type(comparison) is not int or not 1 <= comparison <= STEPS_MAX or comparison == step))):
        raise StudioError("区域检查参数或对照快照步数无效。")

    with project.lock:
        run = project.lookup(revision)
        if project.closing or not run.get("aligned"):
            raise StudioError("请等待版本完成配准后再检查区域。", 409)
        selected = snapshot_for(project, run, step)
        reference = snapshot_for(project, run, comparison) if comparison else None
        available = project.run_annotations(run)
        if available.get("state") == "pending":
            raise StudioError("正在验证区域的来源照片，请稍后再检查。", 409)
        target = next((item for item in available.get("items", []) if item["id"] == identifier), None)
        if target is None:
            raise StudioError("找不到属于此版本的已验证区域标注。", 404)
        position, radius = target["position"], target["radius"]
        if not number(radius, 1.e-9, 1.e9):
            raise StudioError("这个区域无法建立有效的检查范围。")
        frame = available["coordinateFrame"]

    if not SCAN_PERMISSION.acquire(blocking=False):
        raise StudioError("另一个区域正在检查，请稍后重试。", 429)
    try:
        region, occupied = measure_region(selected, position, radius)
        result = {"schema": SCHEMA, "revisionId": revision, "annotationId": identifier,
                  "coordinateFrame": frame, "step": step, "region": region}
        if reference:
            other, prior_cells = measure_region(reference, position, radius)
            result["comparison"] = {"step": comparison, "region": other,
                                    "centresDelta": region["centres"] - other["centres"],
                                    "occupiedCellsDelta": len(occupied) - len(prior_cells),
                                    "sharedOccupiedCells": len(occupied & prior_cells)}
        return result
    except (OSError, ValueError) as exc:
        raise StudioError("高斯快照的内容不完整或已改变，无法检查区域。", 409) from exc
    finally:
        SCAN_PERMISSION.release()
