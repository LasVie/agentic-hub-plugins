"""Bounded transport to the App's optional resident local neural synthesizer."""

import io
import json
import os
import platform
import select
import struct
import subprocess
import threading
import time
import wave
from pathlib import Path


VOICE_DIRECTORY = ("Library", "Application Support", "San Francisco Pursuit", "Voice-v1")
MAX_AUDIO_BYTES = 4_000_000
FRAME = struct.Struct("!I")
VOICE_TIMEOUT = 24


class VoiceRuntimeError(RuntimeError):
    """The external voice engine could not yield playable local audio."""


def read_exactly(stream, size, deadline):
    content = bytearray()
    while len(content) < size:
        left = max(0.0, deadline - time.monotonic())
        if not select.select([stream], [], [], left)[0]:
            raise VoiceRuntimeError("local voice timed out")
        part = os.read(stream.fileno(), size - len(content))
        if not part:
            raise VoiceRuntimeError("local voice stopped")
        content.extend(part)
    return bytes(content)


def checked_wave(content):
    try:
        with wave.open(io.BytesIO(content), "rb") as source:
            frames = source.getnframes()
            if (source.getnchannels() != 1 or source.getsampwidth() != 2
                    or source.getframerate() not in {22050, 24000} or frames < 512):
                raise VoiceRuntimeError("invalid local voice WAV")
            pcm = source.readframes(frames)
            if len(pcm) != frames * 2 or not any(pcm):
                raise VoiceRuntimeError("empty local voice WAV")
    except (EOFError, wave.Error) as exc:
        raise VoiceRuntimeError("invalid local voice WAV") from exc
    return content


class LocalVoice:
    def __init__(self, directory=None):
        self.directory = directory if directory is not None else Path.home().joinpath(*VOICE_DIRECTORY)
        self.process = None
        self.lock = threading.Lock()
        self.closed = False

    def _process_for_request(self):
        python = self.directory / "venv" / "bin" / "python"
        model = self.directory / "model"
        with self.lock:
            if self.closed or platform.system() != "Darwin" or platform.machine() != "arm64":
                return None
            if self.process is not None and self.process.poll() is None:
                return self.process
            if self.process is not None:
                self._retire(self.process)
            if not python.is_file() or not (model / "model.int8.onnx").is_file():
                return None
            worker = Path(__file__).with_name("voice_worker.py")
            environment = {"HOME": str(Path.home()), "PATH": "/usr/bin:/bin",
                           "OMP_NUM_THREADS": "2", "PYTHONNOUSERSITE": "1"}
            self.process = subprocess.Popen(
                [str(python), "-u", str(worker), str(model)], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environment,
                bufsize=0, cwd=self.directory,
            )
            return self.process

    def _retire(self, process):
        if self.process is process:
            self.process = None
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=.6)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=.6)
        process.stdin.close()
        process.stdout.close()

    def render(self, text, profile, direction):
        process = None
        try:
            process = self._process_for_request()
            if process is None:
                return None
            message = json.dumps({"text": text, "profile": profile, "direction": direction}).encode() + b"\n"
            deadline = time.monotonic() + VOICE_TIMEOUT
            process.stdin.write(message)
            size = FRAME.unpack(read_exactly(process.stdout, FRAME.size, deadline))[0]
            if not 1024 <= size <= MAX_AUDIO_BYTES:
                raise VoiceRuntimeError("invalid local voice frame size")
            return checked_wave(read_exactly(process.stdout, size, deadline))
        except (OSError, ValueError, VoiceRuntimeError) as exc:
            with self.lock:
                if process is not None and self.process is process:
                    self._retire(process)
            raise VoiceRuntimeError("local neural voice unavailable") from exc

    def close(self):
        with self.lock:
            self.closed = True
            if self.process is not None:
                self._retire(self.process)
