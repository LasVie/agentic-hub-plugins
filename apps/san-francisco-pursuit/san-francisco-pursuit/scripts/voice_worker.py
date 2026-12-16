"""Render the App's fictional Mandarin cast using the installed Kokoro model."""

import io
import json
import select
import sys
import wave
from array import array
from pathlib import Path

from voice_runtime import FRAME, MAX_AUDIO_BYTES


# Stable speaker IDs select Kokoro presets. Delivery changes pace without
# changing the actor. The game gives the director its own acoustic space.
PROFILES = {
    "director": (63, .88),
    "dispatcher": (96, 1.03),
    "civilian-a": (19, 1.06),
    "civilian-b": (62, .98),
    "civilian-c": (89, 1.07),
    "officer": (41, 1.06),
    "military": (84, .95),
    "contact": (66, .99),
    "contact-b": (99, .94),
    "shopkeeper": (31, 1.01),
}
PACE = {"ordinary": 1, "welcome": .96, "warning": 1.06,
        "surprise": 1.12, "fear": 1.15, "urgency": 1.19}


def load_voice(root):
    import sherpa_onnx as onnx

    zh_rules = ("phone-zh.fst", "date-zh.fst", "number-zh.fst")
    config = onnx.OfflineTtsConfig(
        model=onnx.OfflineTtsModelConfig(
            kokoro=onnx.OfflineTtsKokoroModelConfig(
                model=str(root / "model.int8.onnx"),
                voices=str(root / "voices.bin"),
                tokens=str(root / "tokens.txt"),
                lexicon=",".join(str(root / filename) for filename in ("lexicon-us-en.txt", "lexicon-zh.txt")),
            ),
            num_threads=2, debug=False, provider="cpu",
        ),
        rule_fsts=",".join(str(root / filename) for filename in zh_rules),
        max_num_sentences=1,
    )
    if not config.validate():
        raise ValueError("invalid local voice configuration")
    return onnx.OfflineTts(config)


def render(model, message):
    text = message["text"]
    if not isinstance(text, str) or not 1 <= len(text) <= 180:
        raise ValueError("malformed line")
    speaker, speed = PROFILES[message["profile"]]
    audio = model.generate(text, sid=speaker, speed=speed * PACE[message["direction"]])
    samples = audio.samples
    peak = max(map(abs, samples), default=0)
    if not .0002 < peak <= 4:
        raise ValueError("silent or invalid samples")
    gain = 32767 * min(.88 / peak, 2.2)
    pcm = array("h", (int(sample * gain) for sample in samples))
    if sys.byteorder != "little":
        pcm.byteswap()
    encoded = io.BytesIO()
    with wave.open(encoded, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(audio.sample_rate)
        output.writeframes(pcm.tobytes())
    data = encoded.getvalue()
    if len(data) > MAX_AUDIO_BYTES:
        raise ValueError("clip too large")
    return data


def main(model_path):
    model = None
    stream = sys.stdout.buffer
    # Reclaim the worker's memory when there has been no speech for a while.
    while select.select([sys.stdin], [], [], 95)[0]:
        frame = sys.stdin.buffer.readline(8192)
        if not frame:
            return
        try:
            if model is None:
                model = load_voice(model_path)
            samples = render(model, json.loads(frame))
        except (TypeError, ValueError, RuntimeError, KeyError, OSError, ImportError):
            samples = b""
        stream.write(FRAME.pack(len(samples)))
        stream.write(samples)
        stream.flush()
        if not samples:
            return


if __name__ == "__main__":
    main(Path(sys.argv[1]))
