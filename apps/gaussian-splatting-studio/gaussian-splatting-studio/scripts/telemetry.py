"""Bounded local macOS counters and rates inferred from real optimizer samples."""

import ctypes as c
import math
import os
import re
import subprocess
import sys
import threading
import time


def cpu_percent(before, after):
    if before is None or after is None:
        return None
    # Mach host_cpu_load_info counts user, system, idle and nice ticks.
    changes = [(second - first) & 0xFFFFFFFF for first, second in zip(before, after)]
    total = sum(changes)
    return round(100 * (total - changes[2]) / total, 1) if total else None


def memory_reading(output, total):
    header = re.search(r"page size of (\d+) bytes", output)
    active = re.search(r"^Pages active:\s+(\d+)\.", output, re.MULTILINE)
    wired = re.search(r"^Pages wired down:\s+(\d+)\.", output, re.MULTILINE)
    compressed = re.search(r"^Pages occupied by compressor:\s+(\d+)\.", output, re.MULTILINE)
    if not (header and active and wired and compressed and total):
        return None, None
    # Report physically used active, wired and compressed pages. Other pages
    # include reclaimable caches and free memory, so this is a defined aggregate
    # rather than Activity Monitor's application/GPU memory attribution.
    working = int(header[1]) * sum(int(match[1]) for match in (active, wired, compressed))
    if not 0 <= working <= total:
        return None, None
    return working, total - working


class MacCounters:
    def __init__(self):
        self.library = None
        self.port = None
        self.total = None
        if sys.platform != "darwin":
            return
        try:
            library = c.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
            library.mach_host_self.restype = c.c_uint32
            library.host_statistics.argtypes = (c.c_uint32, c.c_int, c.POINTER(c.c_int), c.POINTER(c.c_uint32))
            library.host_statistics.restype = c.c_int
            library.sysctlbyname.argtypes = (c.c_char_p, c.c_void_p, c.POINTER(c.c_size_t), c.c_void_p, c.c_size_t)
            library.sysctlbyname.restype = c.c_int
            physical = c.c_uint64()
            size = c.c_size_t(c.sizeof(physical))
            if library.sysctlbyname(b"hw.memsize", c.byref(physical), c.byref(size), None, 0) == 0:
                self.total = physical.value or None
            self.port = library.mach_host_self()
            self.library = library
        except (OSError, AttributeError):
            pass

    def cpu(self):
        if not self.library or not self.port:
            return None
        ticks = (c.c_uint32 * 4)()
        count = c.c_uint32(len(ticks))
        status = self.library.host_statistics(self.port, 3, c.cast(ticks, c.POINTER(c.c_int)), c.byref(count))
        return tuple(ticks) if status == 0 and count.value == 4 else None

    def memory(self):
        if not self.total:
            return None, None
        try:
            result = subprocess.run(["/usr/bin/vm_stat"], capture_output=True, text=True, check=True, timeout=1,
                                    env={**os.environ, "LC_ALL": "C"})
            return memory_reading(result.stdout, self.total)
        except (OSError, subprocess.SubprocessError):
            return None, None


class HostTelemetry:
    """Share a refresh between concurrent views without sampling for each poll."""

    def __init__(self, counters=None):
        self.counters = counters if counters is not None else MacCounters()
        self.lock = threading.Lock()
        self.last = None
        self.previous_ticks = None
        self.cached = {}

    def read(self):
        with self.lock:
            now = time.monotonic()
            if self.last is not None and now - self.last < 2.5:
                return self.cached.copy()
            ticks = self.counters.cpu()
            used, remainder = self.counters.memory()
            self.cached = {
                "measuredAt": time.time(), "logicalCores": os.cpu_count(),
                "cpuPercent": cpu_percent(self.previous_ticks, ticks),
                "unifiedTotalBytes": self.counters.total,
                "unifiedUsedBytes": used, "unifiedAvailableBytes": remainder,
                "memorySource": "vm-stat-active-wired-compressed",
                "gpuPercent": None,
                "gpuReason": "当前本机运行环境没有可核验的非特权 GPU 利用率采样。",
            }
            self.last = now
            self.previous_ticks = ticks
            return self.cached.copy()


def process_group_usage(rows, pgid):
    resident = 0
    cpu = 0.
    found = False
    for row in rows:
        parts = row.split()
        if len(parts) != 3 or parts[0] != str(pgid):
            continue
        memory, rate = int(parts[1]), float(parts[2])
        if memory < 0 or rate < 0 or not math.isfinite(rate):
            continue
        resident += memory * 1024
        cpu += rate
        found = True
    return (resident, round(cpu, 1)) if found else (None, None)


def measure_group(pgid):
    try:
        result = subprocess.run(["/bin/ps", "-A", "-o", "pgid=", "-o", "rss=", "-o", "%cpu="],
                                capture_output=True, text=True, check=True, timeout=2,
                                env={**os.environ, "LC_ALL": "C"})
        return process_group_usage(result.stdout.splitlines(), pgid)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None, None


def training_performance(run, elapsed):
    reading = {"stepsPerSecond": None, "etaSeconds": None, "sampleSeconds": None}
    if run.get("stage") != "training" or not isinstance(elapsed, (float, int)):
        return reading
    # Collect advancing, non-duplicated observations. A checkpoint and a Brush
    # log at the same step describe the same amount of optimizer work.
    observations = []
    for item in run.get("metrics", ()):
        step, tick = item.get("step"), item.get("elapsedSeconds")
        if not (type(step) is int and step > 0 and isinstance(tick, (float, int)) and 0 < tick <= elapsed + 1):
            continue
        if not observations or (step > observations[-1][0] and tick > observations[-1][1]):
            observations.append((step, tick))
    if len(observations) < 3:
        return reading
    last_step, last_tick = observations[-1]
    if elapsed - last_tick > 18:
        return reading
    recent = [item for item in observations[:-1] if 5 <= last_tick - item[1] <= 35]
    if not recent:
        return reading
    step, tick = recent[0]
    span = last_tick - tick
    speed = (last_step - step) / span
    reading["sampleSeconds"] = round(span, 1)
    reading["stepsPerSecond"] = round(speed, 1)
    remaining = run["steps"] - last_step
    if elapsed - last_tick <= 10 and last_step >= 100 and remaining > 0:
        reading["etaSeconds"] = round(max(0, remaining / speed - (elapsed - last_tick)))
    return reading
