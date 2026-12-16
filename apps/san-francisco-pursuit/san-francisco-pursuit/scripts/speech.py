"""One-use authorization for local synthesis of completed WorkSwarm dialogue."""

import hashlib
import re
import secrets
import subprocess
import tempfile
import threading
import time
import unicodedata
import wave
from collections import OrderedDict
from pathlib import Path

from voice_runtime import MAX_AUDIO_BYTES, LocalVoice, VoiceRuntimeError


SAY = Path("/usr/bin/say")
MAX_TICKETS = 32
TICKET_SECONDS = 60

# Values refer to installed macOS system voices. No voice assets ship with the App.
VOICES = {
    "director": (("Tingting", 182),),
    "dispatch": (("Grandpa (Chinese (China mainland))", 170),),
    "civilian": (("Sandy (Chinese (China mainland))", 192), ("Flo (Chinese (China mainland))", 187)),
    "officer": (("Eddy (Chinese (China mainland))", 180),),
    "military": (("Rocko (Chinese (China mainland))", 166),),
    "contact": (("Reed (Chinese (China mainland))", 180),),
    "shopkeeper": (("Shelley (Chinese (China mainland))", 184),),
}

# This cast identifies fictional speaking styles. The same actor keeps their
# vocal identity when their emotional delivery changes.
CAST = {
    "director": ("director",),
    "dispatch": ("dispatcher",),
    "civilian": ("civilian-a", "civilian-b", "civilian-c"),
    "officer": ("officer",),
    "military": ("military",),
    "contact": ("contact", "contact-b"),
    "shopkeeper": ("shopkeeper",),
}


class SpeechUnavailable(RuntimeError):
    """The installed system synthesizer did not yield an audible clip."""


class SpeechBusy(RuntimeError):
    """A system voice is already being rendered."""


def clean_dialogue(value):
    """Keep plain speech and exclude Apple's embedded speech command delimiters."""
    if not isinstance(value, str):
        return ""
    allowed_punctuation = frozenset(("。", "，", "、", "！", "？", "：", "；", "…", ".", ",", "!", "?", ":", ";", "—", "-"))
    normalized = unicodedata.normalize("NFKC", value[:180])
    normalized = re.sub(r"\[\[[^\]]*\]\]", "", normalized)
    plain = "".join(ch if ch in allowed_punctuation or unicodedata.category(ch)[0] in "LN" else " "
                    for ch in normalized)
    plain = " ".join(plain.split())
    return plain if any(unicodedata.category(ch)[0] in "LN" for ch in plain) else ""


def actor_role(context):
    role = context.get("kind")
    npc = context.get("npc", {})
    if role == "npc":
        role = "shopkeeper" if npc.get("personality") == "shopkeeper" else npc.get("role")
    return role if role in CAST else "civilian"


def actor_index(context, role, count):
    identity = str(context.get("npc", {}).get("id", role)).encode("utf-8", errors="replace")
    return hashlib.sha256(identity).digest()[0] % count


def voice_for(context):
    role = actor_role(context)
    variants = VOICES.get(role, VOICES["civilian"])
    return variants[actor_index(context, role, len(variants))]


def voice_direction(context):
    role = actor_role(context)
    state = context.get("npc", {}).get("state")
    wanted = context.get("wanted", 0)
    if state == "panic":
        delivery = "fear"
    elif state == "staggered":
        delivery = "surprise"
    elif state == "pursuit" or wanted >= 4:
        delivery = "urgency"
    elif state in {"searching", "investigating", "reporting"} or wanted >= 3:
        delivery = "warning"
    elif role == "director" and context.get("cadence") == "welcome":
        delivery = "welcome"
    else:
        delivery = "ordinary"
    cast = CAST[role]
    return cast[actor_index(context, role, len(cast))], delivery


def system_wave(text, voice, speed):
    if not SAY.is_file():
        raise SpeechUnavailable
    try:
        with tempfile.TemporaryDirectory(prefix="san-francisco-pursuit-voice-") as folder:
            target = Path(folder) / "speech.wav"
            subprocess.run(
                [str(SAY), "-v", voice, "-r", str(speed), "--file-format=WAVE",
                 "--data-format=LEI16@22050", "-f", "-", "-o", str(target)],
                input=text.encode("utf-8"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                check=True, timeout=7,
            )
            if not 4096 < target.stat().st_size <= MAX_AUDIO_BYTES:
                raise SpeechUnavailable
            with wave.open(str(target), "rb") as source:
                if source.getnframes() <= 512 or source.getframerate() != 22050 or source.getnchannels() != 1:
                    raise SpeechUnavailable
                if not any(source.readframes(source.getnframes())):
                    raise SpeechUnavailable
            return target.read_bytes()
    except (OSError, subprocess.SubprocessError, EOFError, wave.Error) as exc:
        raise SpeechUnavailable from exc


class SpeechTickets:
    def __init__(self, local_voice=None):
        self.tickets = OrderedDict()
        self.editing = threading.Lock()
        self.synthesis = threading.Lock()
        self.local_voice = LocalVoice() if local_voice is None else local_voice

    def issue(self, context, reply):
        if reply.get("source") != "workswarm":
            return None
        line = clean_dialogue(reply.get("dialogue"))
        if not line:
            return None
        now = time.monotonic()
        ticket = secrets.token_urlsafe(24)
        with self.editing:
            while self.tickets and (len(self.tickets) >= MAX_TICKETS or next(iter(self.tickets.values()))[0] <= now):
                self.tickets.popitem(last=False)
            self.tickets[ticket] = (now + TICKET_SECONDS, line, voice_for(context), voice_direction(context))
        return ticket

    def consume(self, ticket):
        if not isinstance(ticket, str) or not re.fullmatch(r"[A-Za-z0-9_-]{32}", ticket):
            raise ValueError("语音凭据无效")
        if not self.synthesis.acquire(blocking=False):
            raise SpeechBusy
        try:
            with self.editing:
                ready = self.tickets.pop(ticket, None)
            if ready is None or ready[0] < time.monotonic():
                raise ValueError("语音凭据已失效")
            _, line, system_voice, direction = ready
            try:
                samples = self.local_voice.render(line, *direction)
                if samples is not None:
                    return samples, "local-neural"
            except VoiceRuntimeError:
                # Keep the accepted WorkSwarm line audible with the existing
                # local system fallback. The response identifies its engine.
                pass
            return system_wave(line, *system_voice), "macos-system"
        finally:
            self.synthesis.release()

    def close(self):
        self.local_voice.close()
