"""Reproduce the fixed-source FLUX direction comparison or a four-reference portrait edit."""

import argparse
import base64
import hashlib
import io
import json
import resource
from PIL import Image
from gen_quality import ROOT, PAYLOAD, generate_edit, metrics, output_directory, photo


INSTRUCTIONS = (
    ("first-edit", "Use evening cyan-blue side light on the studio backdrop."),
    ("first-warm", "Use warm amber window light on the studio backdrop."),
)
PRESERVE = " Keep the same face, pink flower and camera composition."


def run(out, name, references, weights, prompt, style, seed, strength):
    source_name = "flower-portrait.jpg"
    original, source = photo(PAYLOAD / "assets" / source_name, 512)
    result = generate_edit(
        {
            "engine": "flux",
            "source": source,
            "references": [photo(path, 512)[1] for path in references],
            "referenceWeights": weights,
            "style": style,
            "seed": seed,
            "strength": strength,
            "prompt": prompt,
        },
    )
    data = base64.b64decode(result.pop("image").partition(",")[2])
    image = Image.open(io.BytesIO(data)).convert("RGB")
    assert (
        result["generated"]
        and result["sha256"] == hashlib.sha256(data).hexdigest()
        and 1 <= result["observedSteps"] <= 4
        and image.size == (result["width"], result["height"])
        and max(image.size) <= 512
        and result["referenceCount"] == len(references)
    )
    (out / (name + ".png")).write_bytes(data)
    result.update(
        quality=metrics(original, image),
        source=source_name,
        references=[path.name for path in references],
        referenceWeights=weights,
        instruction=prompt,
        strength=strength,
        peakChildResidentMiB=round(
            resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / 1024**2, 2
        ),
    )
    (out / (name + ".json")).write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n"
    )
    print(name, result["elapsedSeconds"], result["sha256"], flush=True)
    return image


def compare_instructions(strength):
    out = output_directory("flux-directions")
    outputs = [
        run(
            out,
            name,
            [PAYLOAD / "assets/blue-hour.jpg"],
            [1],
            text + PRESERVE,
            "natural",
            391,
            strength,
        )
        for name, text in INSTRUCTIONS
    ]
    comparison = metrics(*outputs)
    assert (
        comparison["rgbMeanAbsChange8bit"] > 0.1
    ), "The two text directions produced indistinguishable images."
    (out / "first-directions-comparison.json").write_text(
        json.dumps(comparison, indent=2) + "\n"
    )
    print(comparison)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strength", type=float, default=1.0)
    parser.add_argument("--multi-reference", action="store_true")
    args = parser.parse_args()
    if args.multi_reference:
        run(
            output_directory("flux-four-refs"),
            "four-ref-low",
            [ROOT / "tests/fixtures/rocket.jpg", ROOT / "tests/fixtures/coffee.png",
             ROOT / "tests/fixtures/camera.png", PAYLOAD / "assets/blue-hour.jpg"],
            [0.40, 0.27, 0.20, 0.13],
            "Add cool and soft studio lighting only to the background." + PRESERVE,
            "natural",
            392,
            0.48,
        )
    else:
        compare_instructions(args.strength)
