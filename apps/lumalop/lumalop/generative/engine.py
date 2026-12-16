"""本地 FLUX.2 Klein 多参考照片生成。仅使用 App 专用、已校验的模型。"""

import base64
import atexit
import binascii
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import threading
import time
import zlib

from .install_engine import FILES, RELEASE, ROOT
from .install_quick import ROOT as QUICK_ROOT


FLUX_STEP_LIMIT = 4
TITLE = "FLUX.2 Klein 4B · 本地最多四步生成"
LOCK = threading.Lock()
PROCESS_LOCK = threading.Lock()
ACTIVE_PROCESS = None
STOPPING = False
STYLES = {
    "cool": "Cool blue-gray shadows, natural skin tones, restrained saturation.",
    "film": "Warm analog film, gentle grain, soft highlight roll-off.",
    "natural": "Subtle photographic light, natural colors and honest skin texture.",
    "makeup": "Subtle wearable makeup, gentle blush, restrained lip color.",
    "soft": "Soft window light, delicate highlights and gently lifted shadows.",
}
SIGNATURE = b"\x89PNG\r\n\x1a\n"


class GenerationError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def close_generator():
    """Stop this App instance's worker on WorkSwarm shutdown."""
    global STOPPING
    with PROCESS_LOCK:
        STOPPING = True
        proc = ACTIVE_PROCESS
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


atexit.register(close_generator)


def _run_local(args, folder, log):
    global ACTIVE_PROCESS
    with PROCESS_LOCK:
        if STOPPING:
            raise GenerationError("应用正在关闭，生成已取消。", 503)
        proc = subprocess.Popen(
            args,
            cwd=folder,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        ACTIVE_PROCESS = proc
    try:
        try:
            return proc.wait(timeout=600)
        except subprocess.TimeoutExpired as exc:
            proc.kill()
            proc.wait()
            raise GenerationError("本地生成超时，已终止本次任务。", 504) from exc
    finally:
        with PROCESS_LOCK:
            ACTIVE_PROCESS = None


def _runtime():
    try:
        info = json.loads((ROOT / "installation.json").read_text(encoding="utf-8"))
        if info.get("runtime") != RELEASE or info.get("files") != {
            k: v[2] for k, v in FILES.items()
        }:
            return None
        binary = (ROOT / info["binary"]).resolve()
        if (
            not binary.is_relative_to((ROOT / "runtime").resolve())
            or not binary.is_file()
        ):
            return None
        if any(
            (ROOT / key).stat().st_size != val[1]
            for key, val in FILES.items()
            if key != "runtime.zip"
        ):
            return None
        return binary
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def generator_status():
    flux, fast = bool(_runtime()), _quick_available()
    return {
        "available": flux or fast,
        "busy": LOCK.locked(),
        "fluxAvailable": flux,
        "fastAvailable": fast,
        "title": TITLE if flux else "参考风格神经生成 · 本机",
        "model": "FLUX.2-klein-4B-Q4_0" if flux else "Magenta-Arbitrary-256-fp16",
        "maxReferences": 4,
        "maxEdge": 512,
        "instruction": "生成在这台 Mac 上运行。按使用说明安装轻量参考风格引擎或 5.22 GB 的 FLUX 生成引擎。",
    }


def _quick_available():
    return (QUICK_ROOT / "quick.verified").is_file() and (
        QUICK_ROOT / "python/bin/python"
    ).is_file()


def _png(data_url):
    if not isinstance(data_url, str) or not data_url.startswith(
        "data:image/png;base64,"
    ):
        raise GenerationError("请使用本机照片预览生成的 PNG。")
    encoded = data_url.partition(",")[2]
    if len(encoded) > 6 * 1024 * 1024:
        raise GenerationError("输入图片过大，请缩小后重试。", 413)
    try:
        raw = base64.b64decode(encoded, validate=True)
        if raw[:8] != SIGNATURE or raw[8:16] != b"\0\0\0\rIHDR":
            raise ValueError("header")
        width, height, depth, color, comp, filt, interlace = struct.unpack(
            ">IIBBBBB", raw[16:29]
        )
        if not (
            64 <= width <= 1024
            and 64 <= height <= 1024
            and depth == 8
            and color in (2, 6)
            and (comp, filt, interlace) == (0, 0, 0)
        ):
            raise ValueError("dimensions")
        pos = 8
        chunks = []
        compressed = bytearray()
        seen_end = False
        while pos + 12 <= len(raw):
            length = int.from_bytes(raw[pos : pos + 4], "big")
            end = pos + 12 + length
            if end > len(raw):
                raise ValueError("length")
            tag = raw[pos + 4 : pos + 8]
            dat = raw[pos + 8 : end - 4]
            if zlib.crc32(raw[pos + 4 : end - 4]) != int.from_bytes(
                raw[end - 4 : end], "big"
            ):
                raise ValueError("crc")
            if tag == b"IHDR" and pos != 8:
                raise ValueError("header")
            if tag in (b"IHDR", b"IDAT", b"IEND"):
                chunks.append(raw[pos:end])
            if tag == b"IDAT":
                compressed.extend(dat)
            if tag == b"IEND":
                seen_end = end == len(raw) and not dat
                break
            pos = end
        expected = height * (1 + width * (4 if color == 6 else 3))
        decomp = zlib.decompressobj()
        pixels = decomp.decompress(compressed, expected + 1)
        if (
            not seen_end
            or not decomp.eof
            or decomp.unused_data
            or len(pixels) != expected
        ):
            raise ValueError("pixels")
        # Only transfer raster chunks to the model. Drop metadata, including GPS/text.
        return SIGNATURE + b"".join(chunks), width, height
    except (ValueError, struct.error, binascii.Error, zlib.error) as exc:
        raise GenerationError(
            "PNG 必须为 64 至 1024 像素、完整的 8 位 RGB/RGBA 照片。"
        ) from exc


def _scale(width, height):
    scale = min(1.0, 512 / max(width, height))
    return tuple(max(64, round(x * scale / 16) * 16) for x in (width, height))


def _reported_steps(log):
    # Accept only the pinned sampler's numeric report. Other log content is private.
    values = re.findall(
        rb"\bsampling started: method=euler, steps=([1-9][0-9]?)\b", log
    )
    if values and int(values[-1]) <= FLUX_STEP_LIMIT:
        return int(values[-1])
    return None


def generate_edit(payload, *, diagnostic=None):
    if not isinstance(payload, dict):
        raise GenerationError("生成请求无效。")
    seed = payload.get("seed", 1)
    strength = payload.get("strength", 0.72)
    refs = payload.get("references", [])
    style = payload.get("style", "natural")
    prompt = payload.get("prompt", "")
    if (
        type(seed) is not int
        or not 0 <= seed <= 2147483647
        or type(strength) not in (int, float)
        or not math.isfinite(strength)
        or not 0 <= strength <= 1
        or not isinstance(refs, list)
        or len(refs) > 4
        or not isinstance(style, str)
        or style not in STYLES
        or not isinstance(prompt, str)
        or len(prompt) > 480
        or any(ord(c) < 32 for c in prompt)
    ):
        raise GenerationError("请检查随机种子、生成强度、参考数量和编辑说明。")
    source, width, height = _png(payload.get("source"))
    references = [_png(ref)[0] for ref in refs]
    choice = payload.get("engine", "auto")
    if choice not in ("auto", "fast", "flux"):
        raise GenerationError("未知的生成引擎。")
    weights = payload.get("referenceWeights", [1] * len(refs))
    if (
        not isinstance(weights, list)
        or len(weights) != len(refs)
        or any(
            type(w) not in (int, float) or not math.isfinite(w) or not 0 <= w <= 100
            for w in weights
        )
        or (weights and sum(weights) <= 0)
    ):
        raise GenerationError("参考权重必须与参考照片对应，且至少启用一个。")
    result = {"seed": seed, "model": None, "referenceCount": len(refs)}
    if strength == 0:
        return {
            **result,
            "generated": False,
            "width": width,
            "height": height,
            "elapsedSeconds": 0,
            "sha256": hashlib.sha256(source).hexdigest(),
            "image": "data:image/png;base64,"
            + base64.b64encode(source).decode("ascii"),
        }
    binary = _runtime()
    fast = choice == "fast" or (
        choice == "auto" and binary is None and _quick_available()
    )
    if fast and not _quick_available():
        raise GenerationError("轻量生成引擎尚未安装。", 503)
    if not fast and binary is None:
        raise GenerationError("尚未安装本机生成引擎。请按使用说明完成一次性安装。", 503)
    if fast and not refs:
        raise GenerationError(
            "本机轻量神经生成需要至少一张风格参考图；也可以安装支持文字生成的 FLUX 引擎。"
        )
    if not LOCK.acquire(blocking=False):
        raise GenerationError("上一张照片仍在生成，请稍后重试。", 409)
    try:
        t0 = time.monotonic()
        width, height = _scale(width, height)
        with tempfile.TemporaryDirectory(prefix="lumalop-local-edit-") as tmp:
            folder = Path(tmp)
            original = folder / "original.png"
            original.write_bytes(source)
            output = folder / "variant.png"
            instruction = (
                "Photographic edit of the FIRST portrait. Keep its person, facial structure, "
                "expression, camera angle, composition, clothing and identifying details. "
                "Borrow only the lighting, color or mood from any later reference images. "
                + STYLES[style]
                + " Requested edit: "
                + prompt
            )
            args = [
                str(binary),
                "--diffusion-model",
                str(ROOT / "klein.gguf"),
                "--vae",
                str(ROOT / "vae.safetensors"),
                "--llm",
                str(ROOT / "qwen.gguf"),
                "-i",
                str(original),
                "-r",
                str(original),
            ]
            active_weights = []
            for index, data in enumerate(references):
                ref = folder / f"reference{index}.png"
                ref.write_bytes(data)
                if weights[index] > 0:
                    args.extend(["-r", str(ref)])
                    active_weights.append(weights[index])
            if active_weights:
                proportions = ", ".join(
                    f"image {i+2}: {w/sum(active_weights):.0%}"
                    for i, w in enumerate(active_weights)
                )
                instruction += (
                    " Style emphasis among the example images: " + proportions + "."
                )
            args.extend(
                [
                    "-p",
                    instruction,
                    "-W",
                    str(width),
                    "-H",
                    str(height),
                    "--strength",
                    str(strength),
                    "--cfg-scale",
                    "1",
                    "--sampling-method",
                    "euler",
                    "--steps",
                    str(FLUX_STEP_LIMIT),
                    "--diffusion-fa",
                    "--seed",
                    str(seed),
                    "-o",
                    str(output),
                ]
            )
            if fast:
                job = {
                    "width": width,
                    "height": height,
                    "strength": strength,
                    "weights": [w / sum(weights) for w in weights],
                }
                (folder / "job.json").write_text(json.dumps(job), encoding="utf-8")
                args = [
                    str(QUICK_ROOT / "python/bin/python"),
                    "-B",
                    str(Path(__file__).with_name("quick_worker.py")),
                    str(Path(__file__).parent),
                    str(folder),
                ]
            result["model"] = (
                "Magenta-Arbitrary-256-fp16" if fast else "FLUX.2-klein-4B-Q4_0"
            )
            result["instructionConditioning"] = not fast
            result["seedUsed"] = not fast
            with (folder / "engine.log").open("wb") as log:
                code = _run_local(args, folder, log)
            # Only the local QA harness supplies a callback for its licensed fixtures.
            # The browser API cannot enable logging or supply a filesystem path.
            if diagnostic is not None or not fast:
                with (folder / "engine.log").open("rb") as log:
                    log.seek(0, 2)
                    log.seek(max(0, log.tell() - 65536))
                    reported = log.read()
                if not fast:
                    result["stepBudget"] = FLUX_STEP_LIMIT
                    steps = _reported_steps(reported)
                    if steps is not None:
                        result["observedSteps"] = steps
                if diagnostic is not None:
                    diagnostic(reported.decode("utf-8", errors="replace"))
            if code or not output.is_file():
                raise GenerationError(f"本地生成引擎未返回图像（退出码 {code}）。", 503)
            if output.stat().st_size > 4 * 1024 * 1024:
                raise GenerationError("本地引擎返回的图像超出预览限制。", 502)
            img = output.read_bytes()
            # Revalidate output and remove the CLI's embedded generation-text metadata.
            img, out_w, out_h = _png(
                "data:image/png;base64," + base64.b64encode(img).decode("ascii")
            )
            if (out_w, out_h) != (width, height):
                raise GenerationError("本地引擎返回了意外的图像尺寸。", 502)
            return {
                **result,
                "generated": True,
                "width": out_w,
                "height": out_h,
                "elapsedSeconds": round(time.monotonic() - t0, 3),
                "sha256": hashlib.sha256(img).hexdigest(),
                "image": "data:image/png;base64,"
                + base64.b64encode(img).decode("ascii"),
            }
    except OSError as exc:
        raise GenerationError(
            "本地文件或生成引擎不可用，请检查空间和安装状态。", 503
        ) from exc
    finally:
        LOCK.release()
