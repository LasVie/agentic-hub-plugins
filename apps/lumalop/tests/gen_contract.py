"""Run with python3 -B tests/gen_contract.py from the App directory."""

import base64
import hashlib
import os
from pathlib import Path
import struct
import sys
import tempfile
import threading
import time
import unittest
import zlib
from unittest.mock import patch

sys.path.insert(0, os.environ.get("LUMALOP_PAYLOAD", str(Path(__file__).resolve().parents[1] / "lumalop")))
from generative import engine, install_engine


def png(height=65, width=72):
    def chunk(name, content):
        return (
            struct.pack(">I", len(content))
            + name
            + content
            + struct.pack(">I", zlib.crc32(name + content))
        )

    return (
        engine.SIGNATURE
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"tEXt", b"author\0private-metadata")
        + chunk(b"IDAT", zlib.compress((b"\0" + b"\xaa\x80\x55" * width) * height))
        + chunk(b"IEND", b"")
    )


def uri(data):
    return "data:image/png;base64," + base64.b64encode(data).decode()


class GenerationContract(unittest.TestCase):
    def test_observed_steps_require_the_pinned_samplers_report(self):
        # Exercise the pinned sampler's exact line format without distributing
        # machine-specific logs. A partial run reports fewer steps than its budget.
        for expected in (4, 2):
            line = b"[I] sampling started: method=euler, steps=%d --- sampling.cpp:59\n" % expected
            self.assertEqual(engine._reported_steps(b"--steps 4\n" + line), expected)
        for text in (b"--steps 4", b"", b"sampling started: method=euler, steps=41"):
            self.assertIsNone(engine._reported_steps(text))

    def test_unsupported_mac_declines_before_creating_files_or_downloading(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "models"
            with (
                patch.object(install_engine, "ROOT", root),
                patch.object(install_engine.platform, "system", return_value="Darwin"),
                patch.object(install_engine.platform, "machine", return_value="arm64"),
                patch.object(
                    install_engine.platform,
                    "mac_ver",
                    return_value=("15.5", "", "arm64"),
                ),
                self.assertRaisesRegex(RuntimeError, "macOS 26"),
            ):
                install_engine.install()
            self.assertFalse(root.exists())

    def test_zero_is_exact_raster_without_model_or_metadata(self):
        src = png()
        with patch.object(engine, "_runtime", side_effect=AssertionError):
            result = engine.generate_edit({"source": uri(src), "strength": 0})
        decoded = base64.b64decode(result["image"].split(",")[1])
        self.assertFalse(result["generated"])
        self.assertEqual((result["width"], result["height"]), (72, 65))
        self.assertNotIn(b"private-metadata", decoded)
        self.assertEqual(result["sha256"], hashlib.sha256(decoded).hexdigest())

    def test_reject_invalid_parameters_and_bad_png(self):
        valid = {"source": uri(png())}
        for bad in (
            {"source": "https://example.com/photo"},
            {"source": uri(png()[:-2])},
            {"source": uri(png(width=32))},
            {"source": uri(png() + b"x")},
            {"references": [valid["source"]] * 5},
            {"seed": -1},
            {"strength": float("nan")},
            {"style": []},
            {"seed": True},
        ):
            with self.subTest(bad=list(bad)):
                with self.assertRaises(engine.GenerationError):
                    engine.generate_edit({**valid, **bad})

    def test_all_four_refs_work_at_zero_and_unavailable_is_explicit(self):
        source = uri(png())
        self.assertEqual(
            engine.generate_edit(
                {"source": source, "references": [source] * 4, "strength": 0}
            )["referenceCount"],
            4,
        )
        with patch.object(engine, "_runtime", return_value=None):
            with self.assertRaises(engine.GenerationError) as err:
                engine.generate_edit({"source": source, "engine": "flux"})
        self.assertEqual(err.exception.status, 503)

    def test_busy_and_sizes(self):
        with patch.object(engine, "_runtime", return_value=Path("/unused")):
            with engine.LOCK, self.assertRaises(engine.GenerationError) as err:
                engine.generate_edit({"source": uri(png()), "engine": "flux"})
        self.assertEqual(err.exception.status, 409)
        self.assertEqual(engine._scale(1024, 608), (512, 304))

    def test_stop_terminates_only_the_owned_real_child(self):
        with tempfile.TemporaryDirectory() as td, open(Path(td) / "log", "wb") as log:
            codes = []
            run = threading.Thread(
                target=lambda: codes.append(
                    engine._run_local(
                        [sys.executable, "-c", "import time; time.sleep(30)"], td, log
                    )
                )
            )
            run.start()
            try:
                until = time.monotonic() + 3
                while engine.ACTIVE_PROCESS is None and time.monotonic() < until:
                    time.sleep(0.01)
                self.assertIsNotNone(engine.ACTIVE_PROCESS)
                engine.close_generator()
                run.join(3)
                self.assertFalse(run.is_alive())
                self.assertNotEqual(codes, [0])
                self.assertIsNone(engine.ACTIVE_PROCESS)
                with self.assertRaises(engine.GenerationError):
                    engine._run_local([sys.executable, "-V"], td, log)
            finally:
                with engine.PROCESS_LOCK:
                    engine.STOPPING = False

    def test_unsupported_weights_and_no_reference_on_quick(self):
        source = uri(png())
        for weights in ([0], [float("inf")], [101], []):
            with self.assertRaises(engine.GenerationError):
                engine.generate_edit(
                    {
                        "source": source,
                        "references": [source],
                        "referenceWeights": weights,
                    }
                )
        with patch.object(engine, "_quick_available", return_value=True):
            with self.assertRaises(engine.GenerationError):
                engine.generate_edit(
                    {"source": source, "references": [], "engine": "fast"}
                )


if __name__ == "__main__":
    unittest.main()
