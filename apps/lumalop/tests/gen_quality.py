"""Run actual installed generators, preserve outputs and measure source/variant pairs."""

import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import resource
import statistics
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps


ROOT = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("LUMALOP_PAYLOAD", ROOT / "lumalop"))
sys.path.insert(0, str(PAYLOAD))
from generative.engine import generate_edit


def output_directory(engine):
    folder = ROOT / "test-packages"
    folder.mkdir(exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix=f"{engine}-", dir=folder))
    print("Local generation output", out, flush=True)
    return out


def photo(path, edge):
    image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    image.save(buf, "PNG")
    return image, "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def metrics(base, result):
    base = base.resize(result.size, Image.Resampling.LANCZOS)
    a = np.asarray(base, dtype=float)
    b = np.asarray(result, dtype=float)
    x = np.asarray(base.convert("L").filter(ImageFilter.GaussianBlur(1.5)), dtype=float)
    y = np.asarray(result.convert("L").filter(ImageFilter.GaussianBlur(1.5)), dtype=float)
    return {
        "rgbMeanAbsChange8bit": round(float(abs(a - b).mean()), 3),
        "fractionPixelsChanged": round(float(np.any(a != b, axis=2).mean()), 4),
        "luminanceCorrelation": round(float(np.corrcoef(x.ravel(), y.ravel())[0, 1]), 4),
        "meanColorDeltaRGB": [round(float(v), 2) for v in (b - a).mean(axis=(0, 1))],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", choices=("fast", "flux"), required=True)
    ap.add_argument("--limit", type=int, choices=range(1,4), default=3)
    ap.add_argument("--edge", type=int, default=384)
    args = ap.parse_args()
    fixture = PAYLOAD / "assets"
    out = output_directory(args.engine)
    names = ["flower-portrait.jpg", "afternoon.jpg", "blue-hour.jpg"][: args.limit]
    refs = [
        photo(ROOT / "tests/fixtures" / name, args.edge)[1]
        for name in ["coffee.png", "rocket.jpg", "camera.png"]
    ]
    cases = [
        (
            "warm-film",
            "film",
            [0.85, 0.15, 0],
            "Warm film and soft morning sunlight. Keep natural facial features.",
        ),
        (
            "cool-hour",
            "cool",
            [0.12, 0.88, 0],
            "Blue-hour surroundings and cooler shadows with authentic skin.",
        ),
        (
            "soft-silver",
            "soft",
            [0.05, 0.05, 0.9],
            "Soft light and a restrained near-monochrome silver look. Preserve the subject.",
        ),
    ]
    rows = []
    sheet = Image.new("RGB", (4 * 176, len(names) * 146 + 26), "white")
    draw = ImageDraw.Draw(sheet)
    for col, title in enumerate(["Original", "Warm film", "Blue hour", "Soft silver"]):
        draw.text((col * 176 + 5, 4), title, fill="black")
    for i, name in enumerate(names):
        baseline, src = photo(fixture / name, args.edge)
        sheet.paste(ImageOps.contain(baseline, (164, 121)), (5, 26 + 146 * i))
        draw.text((5, 148 + 146 * i), name, fill="black")
        for j, (label, style, weights, prompt) in enumerate(cases):
            row = generate_edit(
                {
                    "engine": args.engine,
                    "source": src,
                    "references": refs,
                    "referenceWeights": weights,
                    "prompt": prompt,
                    "style": style,
                    "seed": 71,
                    "strength": 0.52,
                },
            )
            data = base64.b64decode(row.pop("image").partition(",")[2])
            result = Image.open(io.BytesIO(data)).convert("RGB")
            row.update(metrics(baseline, result))
            row.update(
                source=name,
                case=label,
                weights=weights,
                sourceSha256=hashlib.sha256((fixture / name).read_bytes()).hexdigest(),
            )
            if not row["generated"] or row["fractionPixelsChanged"] < 0.05:
                raise AssertionError(f"No substantial generated result for {name}/{label}")
            if row["sha256"] != hashlib.sha256(data).hexdigest():
                raise AssertionError("Returned generation hash has changed")
            rows.append(row)
            if i == 0 or args.engine == "flux":
                (out / (Path(name).stem + "-" + label + ".png")).write_bytes(data)
            sheet.paste(ImageOps.contain(result, (164, 121)), ((j + 1) * 176 + 5, 26 + 146 * i))
            print(
                args.engine,
                name,
                label,
                row["elapsedSeconds"],
                row["luminanceCorrelation"],
                flush=True,
            )
        variants = [r["sha256"] for r in rows[-len(cases) :]]
        if len(set(variants)) != len(variants):
            raise AssertionError("Three reference assignments produced an identical result")
    # Reference-conditioned models warrant a controlled test that keeps source,
    # strength, instruction, seed and the reference pixels identical.
    _, control_src = photo(fixture / names[0], args.edge)
    pair = []
    for weights in [[0.90, 0.10], [0.10, 0.90]]:
        row = generate_edit(
            {
                "engine": args.engine,
                "source": control_src,
                "references": refs[:2],
                "referenceWeights": weights,
                "prompt": "Balance photographic reference styles.",
                "style": "natural",
                "seed": 9,
                "strength": 0.60,
            }
        )
        data = base64.b64decode(row.pop("image").partition(",")[2])
        pair.append((row, Image.open(io.BytesIO(data)).convert("RGB")))
    comparison = metrics(pair[0][1], pair[1][1])
    if comparison["rgbMeanAbsChange8bit"] < 0.1:
        raise AssertionError("Reference-weight changes had no measurable effect")
    report = {
        "engine": args.engine,
        "inputs": len(names),
        "variants": len(rows),
        "edge": args.edge,
        "referenceSwap": comparison,
        "referenceSwapHashes": [r[0]["sha256"] for r in pair],
        "seconds": {
            "median": statistics.median(r["elapsedSeconds"] for r in rows),
            "max": max(r["elapsedSeconds"] for r in rows),
        },
        "runs": rows,
    }
    report["peakChildResidentMiB"] = round(
        resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        / (1024**2 if platform.system() == "Darwin" else 1024),
        2,
    )
    (out / "measurements.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    )
    sheet.save(out / "comparison.jpg", quality=88, optimize=True)
    print("Reference-weight difference", comparison, flush=True)


if __name__ == "__main__":
    main()
