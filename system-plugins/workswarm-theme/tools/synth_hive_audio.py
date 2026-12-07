"""合成「蜂巢协同」开场声音，并编码为主题包内的 boot/hive-boot.m4a。

时间点与 boot/scene.js 的开场时间线对齐：
  0.2–1.65s 小蜜蜂由右向中飞入（振翅嗡声，声像右→中）
  1.1–2.1s  光迹勾出六边形标志，每点亮一个顶点响一声钟音（D 大九和弦上行）
  2.0–3.6s  蜂巢逐环生长（木琴般的轻点，五声音阶）
  2.6–5.4s  蜂群涌出、连线（多声部轻柔嗡声 + 稀疏高频闪光）
  4.4s      列阵、字标出现（暖色和弦铺开 + 钟音 + 低频托底）
  5.45–6.95s 镜头推入（上扬的气流声与泛音），随后由主题运行时淡出

用法：python tools/synth_hive_audio.py [输出路径]（需要 numpy；macOS 用 afconvert 编码 AAC）
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 48000
LENGTH = 8.2
RNG = np.random.default_rng(20261104)
KIT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = KIT / "theme-sources" / "workswarm-theme-hive" / "boot" / "hive-boot.m4a"

t = np.arange(int(SR * LENGTH)) / SR
left = np.zeros_like(t)
right = np.zeros_like(t)


def note(name: str) -> float:
    names = {"C": -9, "C#": -8, "D": -7, "D#": -6, "E": -5, "F": -4, "F#": -3, "G": -2, "G#": -1, "A": 0, "A#": 1, "B": 2}
    pitch, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((names[pitch] + 12 * (octave - 4)) / 12)


def smooth(a: float, b: float, x):
    k = np.clip((x - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def add(signal, start: float, pan: float = 0.0, gain: float = 1.0):
    """把单声道片段放到 start 秒处；pan -1 左 … 1 右（等功率）。"""
    i = int(start * SR)
    n = min(len(signal), len(t) - i)
    if n <= 0:
        return
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    left[i:i + n] += signal[:n] * np.cos(angle) * gain
    right[i:i + n] += signal[:n] * np.sin(angle) * gain


def add_panned(signal, pan_curve, gain: float = 1.0):
    angle = (np.clip(pan_curve, -1, 1) + 1) * np.pi / 4
    left[:] += signal * np.cos(angle) * gain
    right[:] += signal * np.sin(angle) * gain


def lowpass(x, cutoff):
    """一阶低通；cutoff 可为逐样本数组。"""
    cutoff = np.broadcast_to(np.asarray(cutoff, dtype=float), x.shape)
    a = 1 - np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += a[i] * (x[i] - acc)
        y[i] = acc
    return y


def saw(phase):
    return 2 * (phase % 1.0) - 1


def bell(freq: float, dur: float = 1.6, bright: float = 1.0):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    env = np.exp(-tt * 3.2) * (1 - np.exp(-tt * 400))
    partials = [(1.0, 1.0, 1.0), (2.756, 0.32 * bright, 1.8), (5.404, 0.12 * bright, 3.2), (2.0, 0.18, 1.2)]
    out = np.zeros(n)
    for ratio, amp, decay in partials:
        out += amp * np.sin(2 * np.pi * freq * ratio * tt) * np.exp(-tt * 3.2 * decay)
    return out * env


def plip(freq: float, dur: float = 0.35):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = freq * (1 + 0.03 * np.exp(-tt * 60))
    ph = np.cumsum(f) / SR
    body = np.sin(2 * np.pi * ph) + 0.25 * np.sin(2 * np.pi * 4.0 * ph) * np.exp(-tt * 40)
    return body * np.exp(-tt * 14) * (1 - np.exp(-tt * 900))


def buzz(base: float, wobble: float, seed: int):
    """一只蜜蜂的振翅声：带颤音的锯齿波 + 振翅调幅，经低通柔化。"""
    rng = np.random.default_rng(seed)
    vib = 1 + 0.025 * np.sin(2 * np.pi * (5.5 + rng.random()) * t + rng.random() * 6) + wobble
    ph = np.cumsum(base * vib) / SR
    tone = 0.6 * saw(ph) + 0.4 * np.sin(2 * np.pi * ph)
    am = 0.75 + 0.25 * np.sin(2 * np.pi * (base * 0.5) * t)
    return lowpass(tone * am, 1600)


# 1. 底层：D 低音与 D 大九和弦铺底，滤波逐渐打开。
pad = np.zeros_like(t)
for name, amp in (("D2", 0.5), ("A2", 0.32), ("D3", 0.3), ("F#3", 0.22), ("A3", 0.2), ("C#4", 0.14), ("E4", 0.12)):
    f = note(name)
    for det in (-0.06, 0.06):
        ph = 2 * np.pi * f * (1 + det / 100) * t + RNG.random() * 6
        pad += amp * (0.7 * np.sin(ph) + 0.3 * np.sin(2 * ph) * 0.3)
pad_env = 0.22 * smooth(0.0, 2.2, t) + 0.25 * smooth(4.2, 4.8, t) + 0.2 * smooth(5.5, 6.6, t)
pad_env *= 1 - smooth(7.0, 8.1, t)
pad = lowpass(pad * pad_env, 500 + 2600 * smooth(1.0, 6.6, t))
add(pad, 0, 0.0, 0.5)

# 2. 主角振翅：右侧飞入，盘旋时变轻，5.4s 后向右上方离开。
hero = buzz(232, -0.05 * smooth(0.2, 1.6, t) + 0.06 * smooth(5.4, 6.3, t), 1)
hero_env = (smooth(0.15, 0.9, t) * (1 - 0.6 * smooth(1.5, 2.1, t)) + 0.5 * smooth(5.35, 5.6, t)) * (1 - smooth(5.9, 6.6, t))
hero_pan = 0.85 - 0.85 * smooth(0.2, 1.65, t) + 0.9 * smooth(5.4, 6.4, t)
add_panned(hero * hero_env, hero_pan, 0.13)

# 3. 标志顶点钟音：与 inOutCubic 勾边同步。
def in_out_cubic(x):
    x = np.clip(x, 0, 1)
    return np.where(x < 0.5, 4 * x ** 3, 1 - (-2 * x + 2) ** 3 / 2)

grid = np.linspace(0, 1, 2001)
progress = in_out_cubic(grid) * 6
for k, name in enumerate(("D5", "F#5", "A5", "C#6", "E6", "A6", "D7")):
    when = 1.1 + grid[np.searchsorted(progress, min(k, 5.999))] * 1.0 if k < 6 else 2.1
    add(bell(note(name), 1.8, 0.8 + 0.05 * k), when, -0.5 + k / 6, 0.075 if k < 6 else 0.09)

# 4. 蜂巢生长：每环几声轻点，五声音阶随机。
scale = ("D5", "E5", "F#5", "A5", "B5", "D6", "E6", "F#6")
for ring in range(1, 9):
    for _ in range(min(6 * ring, 4 + ring // 2)):
        when = 2.0 + ring * 0.16 + RNG.random() * 0.12
        add(plip(note(scale[RNG.integers(len(scale))])), when, RNG.uniform(-0.8, 0.8), 0.05 * (1 - ring / 12))

# 5. 蜂群：多声部嗡声由弱到强，再收成低语。
swarm = np.zeros_like(t)
for v in range(12):
    voice = buzz(RNG.uniform(250, 370), 0.0, 100 + v)
    swarm += voice * (0.6 + 0.4 * np.sin(2 * np.pi * RNG.uniform(0.3, 0.9) * t + v))
swarm_env = smooth(2.5, 3.6, t) * (1 - 0.55 * smooth(4.3, 4.9, t)) * (1 - smooth(5.6, 6.4, t))
swarm = lowpass(swarm * swarm_env, 900 + 500 * smooth(2.5, 3.6, t))
half = len(swarm) // 2
add(np.concatenate([swarm[half:], swarm[:half]]) * swarm_env, 0, -0.45, 0.012)
add(swarm, 0, 0.45, 0.012)

# 6. 网络连线上的闪光：稀疏的高频“叮”。
for _ in range(26):
    when = RNG.uniform(3.0, 5.5)
    n = int(0.08 * SR)
    tt = np.arange(n) / SR
    glint = np.sin(2 * np.pi * RNG.uniform(2400, 4200) * tt) * np.exp(-tt * 70)
    add(glint, when, RNG.uniform(-0.9, 0.9), 0.02)

# 7. 列阵与字标：钟音 + 低频托底。
add(bell(note("D6"), 2.6, 1.0) + 0.7 * bell(note("A6"), 2.6, 0.8), 4.42, 0.0, 0.11)
n = int(1.6 * SR)
tt = np.arange(n) / SR
add(np.sin(2 * np.pi * 55 * tt * (1 - 0.04 * tt)) * np.exp(-tt * 3.5) * (1 - np.exp(-tt * 120)), 4.4, 0.0, 0.22)

# 8. 推入：上扬的带通气流声与泛音。
noise = RNG.standard_normal(len(t))
sweep = smooth(5.4, 6.9, t)
whoosh = lowpass(noise, 300 + 5200 * sweep) - lowpass(noise, 120 + 1800 * sweep)
whoosh *= smooth(5.35, 6.5, t) * (1 - smooth(6.7, 7.6, t))
add_panned(whoosh, 0.15 * np.sin(2 * np.pi * 0.7 * t), 0.09)
shimmer = np.zeros_like(t)
for name in ("A5", "D6", "F#6", "A6", "C#7"):
    f = note(name) * (1 + 0.08 * sweep)
    shimmer += np.sin(2 * np.pi * np.cumsum(f) / SR)
add(shimmer * smooth(5.6, 6.8, t) * (1 - smooth(6.9, 8.0, t)), 0, 0.0, 0.018)

# 混响：合成的立体声衰减脉冲响应。
ir_len = int(2.4 * SR)
tt = np.arange(ir_len) / SR
ir_env = np.exp(-tt * 2.6)
# 低频部分两声道共用同一段响应，否则随机噪声对低音和弦的增益左右不一，声像会偏。
ir_m = lowpass(RNG.standard_normal(ir_len), 5000)
ir_low = lowpass(ir_m, 250)
ir_l = lowpass(RNG.standard_normal(ir_len), 5000)
ir_r = lowpass(RNG.standard_normal(ir_len), 5000)
ir_l = (ir_low + ir_l - lowpass(ir_l, 250)) * ir_env
ir_r = (ir_low + ir_r - lowpass(ir_r, 250)) * ir_env
ir_l /= np.sqrt(np.sum(ir_l ** 2)); ir_r /= np.sqrt(np.sum(ir_r ** 2))


def convolve(x, h):
    size = 1 << int(np.ceil(np.log2(len(x) + len(h))))
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(h, size), size)[:len(x)]


wet_l, wet_r = convolve(left, ir_l), convolve(right, ir_r)
out = np.stack([left * 0.82 + wet_l * 0.3, right * 0.82 + wet_r * 0.3], axis=1)
out *= (1 - smooth(LENGTH - 0.5, LENGTH, t))[:, None]
out *= 10 ** (-3 / 20) / np.max(np.abs(out))


def main() -> None:
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUT
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "hive-boot.wav"
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes((out * 32767).astype("<i2").tobytes())
        if target.suffix == ".wav":
            target.write_bytes(wav.read_bytes())
        else:
            subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "160000", str(wav), str(target)], check=True)
    peak = 20 * np.log10(np.max(np.abs(out)))
    rms = 20 * np.log10(np.sqrt(np.mean(out ** 2)))
    print(f"{target}  {LENGTH:.1f}s  peak {peak:.1f} dBFS  rms {rms:.1f} dBFS  {target.stat().st_size} bytes")


if __name__ == "__main__":
    main()
