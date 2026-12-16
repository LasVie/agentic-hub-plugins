"""离线运行 Google Magenta 的风格编码器与条件图像生成网络。"""

import json
import sys
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter
from PIL import Image, ImageOps


def predict(interpreter, values):
    inputs = interpreter.get_input_details()
    for tensor in inputs:
        value = next((v for v in values if tuple(v.shape) == tuple(tensor["shape"])), None)
        if value is None:
            raise ValueError("模型输入形状不符。")
        interpreter.set_tensor(tensor["index"], value.astype(tensor["dtype"], copy=False))
    interpreter.invoke()
    return interpreter.get_tensor(interpreter.get_output_details()[0]["index"])


def interpreter(path):
    model = Interpreter(model_path=str(path), num_threads=3)
    model.allocate_tensors()
    return model


def square_input(image, size):
    rgb = image.convert("RGB")
    factor = min(size / rgb.width, size / rgb.height)
    w, h = max(1, round(rgb.width * factor)), max(1, round(rgb.height * factor))
    pixels = np.array(rgb.resize((w, h), Image.Resampling.LANCZOS), dtype=np.float32) / 255
    top, left = (size - h) // 2, (size - w) // 2
    # Preserve aspect ratio. Mirrored edges avoid artificial letterbox color.
    padded = np.pad(
        pixels, ((top, size - h - top), (left, size - w - left), (0, 0)), mode="symmetric"
    )
    return padded[None], (left, top, left + w, top + h)


def main(model_dir, job_dir):
    spec = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    encoder = interpreter(model_dir / "prediction.tflite")
    decoder = interpreter(model_dir / "transfer.tflite")
    original = Image.open(job_dir / "original.png").convert("RGB")
    enc_size = int(encoder.get_input_details()[0]["shape"][1])
    dec_size = next(
        int(t["shape"][1]) for t in decoder.get_input_details() if t["shape"][-1] == 3
    )
    base_code = predict(encoder, [square_input(original, enc_size)[0]])
    codes = []
    for index in range(len(spec["weights"])):
        ref = Image.open(job_dir / f"reference{index}.png").convert("RGB")
        style = ImageOps.fit(ref, (enc_size, enc_size), method=Image.Resampling.LANCZOS)
        codes.append(predict(encoder, [np.asarray(style, dtype=np.float32)[None] / 255]))
    style_code = sum(code * w for code, w in zip(codes, spec["weights"]))
    amount = spec["strength"]
    content, rect = square_input(original, dec_size)
    synthesized = predict(decoder, [content, base_code * (1 - amount) + style_code * amount])[0]
    predicted = Image.fromarray((np.clip(synthesized, 0, 1) * 255).round().astype(np.uint8)).crop(
        rect
    )
    predicted = predicted.resize((spec["width"], spec["height"]), Image.Resampling.LANCZOS)
    # With a small strength even reconstruction errors from the network should fade away.
    base = original.resize(predicted.size, Image.Resampling.LANCZOS)
    result = Image.blend(base, predicted, amount)
    result.save(job_dir / "variant.png", format="PNG")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
