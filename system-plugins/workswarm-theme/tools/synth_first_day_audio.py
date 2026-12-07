"""合成「蜂巢第一天」开场短片（约 35 秒）的配乐与音效，编码为主题包内的 boot/first-day.m4a。

故事（第一人称）：走到蜂巢办公室门口 → 门后探出一只小蜜蜂向导，挥手、示意“跟我来” →
六边形玻璃门滑开，暖光涌入 → 依次遇见工程师（左）、研究员（右）、设计师（左）三位蜜蜂同事 →
一位冒失的新同事兴奋地跑来、绊倒、书本散落，害羞地挥手 → 走到自己的工位坐下 →
电脑开机，进入 WorkSwarm。

音乐：原创器乐，F 大调，100 BPM（一拍 0.6 s，一小节 2.4 s）。电钢琴和弦 + 圆润的贝斯 +
马林巴/钢片琴动机 + 轻刷与沙锤（没有底鼓）+ 钟琴点缀 + 一层柔和的合成琶音（科技感）。
段落：前奏（冷、稀疏）→ 门开（滤波张开、和弦绽放）→ 律动 A（温暖轻快，同事问候处略微让位）→
滑稽段 B（拨弦变奏，摔倒时整段音乐断开一拍）→ 尾声（安定下来，开机后缓缓上升到最终和弦）。

所有时间点都在下方 CUES 表里：每个音效和每个音乐段落都从这张表排程，改时间只改这一张表。

用法：
  python tools/synth_first_day_audio.py [输出.m4a] [--wav 预览.wav]
需要 numpy（不依赖 scipy：滤波、混响都用 FFT 实现，没有逐样本循环）；macOS 用 afconvert 编码 AAC。
"""

from __future__ import annotations

import argparse
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 48000
LENGTH = 36.2                     # 35 s 正片 + 尾音
SEED = 20261105
RNG = np.random.default_rng(SEED)
KIT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = KIT / "tests/fixtures" / "workswarm-theme-first-day" / "boot" / "first-day.m4a"

BEAT = 0.6                        # 100 BPM
BAR = 4 * BEAT
TARGET_LUFS = -17.0               # 整体响度目标
CEILING_DB = -1.5                 # 采样峰值上限（给 AAC 编码留余量，解码后仍 ≤ −1 dBFS）

# ═══════════════════════════════════════════════════════════════════════════
# CUES：全部事件时间（秒）。数值 = 时刻；二元组 = (开始, 结束)；其余元组 = 多个时刻 / 多个区间。
# 音乐段落也由这里驱动：各段的小节网格都以本段起点为锚，到下一段起点截止。
# ═══════════════════════════════════════════════════════════════════════════
CUES = {
    # ── 音乐段落 ────────────────────────────────────────────────────────────
    "intro":           0.0,            # 前奏：冷色、稀疏——空气感铺底 + 几声钢片琴 + 走廊底噪
    "groove_a":        6.6,            # 律动 A：温暖轻快的行走律动 + 马林巴动机
    "comic_b":         20.4,           # 滑稽段 B：拨弦变奏（冒失的新同事）
    "outro":           24.0,           # 尾声：走向工位、坐下，逐渐安定
    "end":             35.8,           # 结尾和弦在此衰减殆尽（主题运行时也会在末尾淡出）
    # ── 走廊与门口 ──────────────────────────────────────────────────────────
    "step_user":       (0.4, 1.0, 1.6),          # 用户走近门口的闷脚步，随后停下
    "antenna_peek":    1.2,                      # 触角从门框后探出：极轻的“嘀”
    "head_peek":       1.9,                      # 探出半个脑袋：柔和的上滑拨音
    "eyes_light":      2.6,                      # 看见用户，眼睛一亮：小闪光
    "wave_1":          (3.0, 3.9),               # 友好地挥手：三声小钟音
    "guide_steps":     (4.3, 5.2),               # 向导的小脚步（软垫“嗒嗒”）
    "follow_me":       5.0,                      # “跟我来”：马林巴上行小花腔
    "door_open":       (5.4, 6.6),               # 六边形玻璃移门柔和滑开 + 钟音；音乐随之“打开”
    # ── 办公区漫游 ──────────────────────────────────────────────────────────
    "walk_loop":       ((6.6, 8.0), (11.2, 12.2), (15.6, 16.2), (19.6, 20.4), (24.0, 26.0)),
    "office_ambience": (6.6, 29.0),              # 很低的暖色室内底噪 + 设备微嗡
    "holo_work":       (8.0, 10.6),              # 工程师（左）：全息设备的柔和嗡鸣 + 数据小音
    "headphone_lift":  9.8,                      # 摘下耳机：轻微咔嗒 + 布料摩擦
    "holo_complete":   (10.6, 11.2),             # 全息模型咬合（三下轻咔）并亮起钟音
    "tablet_swish":    12.6,                     # 研究员（右）从平板上抬头：轻“唰”
    "coffee_raise":    14.0,                     # 举杯致意：温暖的钟音
    "chart_morph":     15.0,                     # 平板图表变化：柔和的数字闪烁
    "pen_draw":        (17.2, 18.4),             # 设计师（左）用光笔画六边形：闪光滑音跟随笔画
    "hex_complete":    18.6,                     # 光六边形闭合：闪光和弦
    "hex_dissolve":    19.3,                     # 六边形消散：向下的闪烁
    # ── 冒失的新同事（中偏右） ────────────────────────────────────────────────
    "excited_bounce":  (20.4, 21.0),             # 兴奋得蹦蹦跳跳：短促的弹跳拨音
    "hurry_steps":     (20.8, 21.6),             # 急匆匆的小碎步
    "trip":            21.6,                     # 绊了一下：轻擦地 + 柔和的“呜~”上滑
    "fall_land":       21.9,                     # 软软落地“噗” + 小“啵嘤”；音乐在此断开
    "books_scatter":   (22.0, 22.15, 22.3, 22.45),  # 书本落地 + 纸页翻飞
    "shy_laugh":       23.0,                     # 害羞一笑：音乐以可爱的“啊~”乐句恢复
    "wave_clumsy":     23.3,                     # 不好意思地挥手：小小的开心钟音
    # ── 工位与开机 ──────────────────────────────────────────────────────────
    "chair_pull":      (26.2, 27.0),             # 拉出椅子：脚轮在硬地面上滚动 + 布料
    "your_seat":       27.4,                     # “这是你的座位”：温暖的短和弦
    "sit_down":        28.9,                     # 坐下：坐垫柔和下沉
    "screen_on":       (29.3, 31.5),             # 电脑开机：温暖的和弦渐强；同时开始向结尾的上升
    "final_chord":     33.8,                     # 最终温暖的解决和弦，随后衰减
}

# 同事问候时音乐略微让位（由 CUES 推导）：(开始, 结束, 衰减 dB)
DUCKS = (
    (CUES["holo_work"][0], CUES["holo_complete"][1], -2.5),          # 工程师
    (CUES["tablet_swish"] - 0.1, CUES["chart_morph"] + 0.6, -2.5),   # 研究员
    (CUES["pen_draw"][0], CUES["hex_dissolve"] + 0.4, -2.5),         # 设计师
)

# ── 和声：每个和弦给出贝斯根音、电钢琴声位、铺底声位、琶音音列 ─────────────────
CHORDS = {
    "Dm9":    {"bass": "D3",  "ep": ("F3", "A3", "C4", "E4"),  "pad": ("D3", "A3", "C4", "E4", "F4"),  "arp": ("D4", "F4", "A4", "C5", "E5")},
    "Fmaj9":  {"bass": "F2",  "ep": ("A3", "C4", "E4", "G4"),  "pad": ("F3", "C4", "E4", "G4", "A4"),  "arp": ("F4", "A4", "C5", "E5", "G5")},
    "Am7":    {"bass": "A2",  "ep": ("G3", "C4", "E4", "A4"),  "pad": ("A3", "C4", "E4", "G4"),        "arp": ("E4", "G4", "A4", "C5", "E5")},
    "Bbmaj9": {"bass": "Bb2", "ep": ("Bb3", "D4", "F4", "A4"), "pad": ("Bb3", "D4", "F4", "A4", "C5"), "arp": ("D4", "F4", "A4", "C5", "D5")},
    "C9sus4": {"bass": "C3",  "ep": ("Bb3", "D4", "F4", "G4"), "pad": ("C4", "F4", "G4", "Bb4", "D5"), "arp": ("C4", "F4", "G4", "Bb4", "D5")},
    "Gm7":    {"bass": "G2",  "ep": ("F3", "Bb3", "D4"),       "pad": ("G3", "Bb3", "D4", "F4"),       "arp": ("G4", "Bb4", "D5", "F5", "G5")},
    "Gm9":    {"bass": "G2",  "ep": ("F3", "Bb3", "D4", "A4"), "pad": ("G3", "Bb3", "D4", "F4", "A4"), "arp": ("D4", "F4", "G4", "Bb4", "D5")},
}
GROOVE_A = ("Fmaj9", "Am7", "Bbmaj9", "C9sus4", "Dm9", "Bbmaj9")   # 每个和弦一小节，最后一个延续到段尾
OUTRO = ("Fmaj9", "Bbmaj9", "Gm9", "C9sus4")                       # 尾声；C9sus4 一直挂到 final_chord

# 节奏型（单位：拍）
EP_PATTERN = ((0.0, 1.4, 0.9), (1.5, 0.45, 0.55), (2.5, 0.9, 0.75), (3.5, 0.45, 0.5))          # (起拍, 时值, 力度)
BASS_PATTERN = ((0.0, 0, 0.9, 0.9), (1.5, 0, 0.4, 0.6), (2.0, 7, 0.9, 0.8), (3.0, 0, 0.4, 0.6), (3.5, 12, 0.35, 0.5))  # (起拍, 半音, 时值, 力度)
SHAKER_VEL = (0.35, 0.15, 0.75, 0.2)                                         # 每拍四个十六分音符
ARP_ORDER = (0, 2, 4, 3, 1, 3, 4, 2)                                         # 八分音符琶音的音列走向

# 前奏钢片琴（相对 intro，秒）：上行五度像一个“问号”
INTRO_CELESTA = ((0.15, "A5", 0.7), (0.75, "E6", 0.55), (2.25, "C6", 0.5), (4.05, "D6", 0.45))

# 律动 A 的马林巴动机（相对 groove_a，单位：拍）：只在“行走”的空档出现，问候时让出空间
LEAD_A = (
    # 第 1 小节：主动机，随第一段行走（C–F–A 上行，G–F 回旋，落在 A）
    (0.0, "C5", 0.5, 0.9), (0.5, "F5", 0.5, 0.8), (1.0, "A5", 0.5, 0.9),
    (1.5, "G5", 0.25, 0.7), (1.75, "F5", 0.25, 0.7), (2.0, "A5", 1.0, 0.85),
    # 第 3 小节：动机的回应，随第二段行走
    (8.0, "D5", 0.5, 0.85), (8.5, "F5", 0.5, 0.8), (9.0, "A5", 0.25, 0.8),
    (9.25, "G5", 0.25, 0.7), (9.5, "F5", 1.0, 0.8),
    # 第 4 小节末的拾音，进入第 5 小节（第三段行走）
    (15.0, "D5", 0.5, 0.75), (15.5, "E5", 0.5, 0.7), (16.0, "F5", 1.0, 0.8),
    # 第 6 小节：六边形消散后的尾句，引向滑稽段
    (21.75, "C5", 0.25, 0.7), (22.0, "F5", 0.25, 0.75), (22.25, "A5", 0.25, 0.8), (22.5, "C6", 0.5, 0.85),
)
LEAD_OUTRO = (   # 尾声第一小节：动机的“安定版”，落回主音 F（相对 outro，拍）
    (0.0, "C5", 0.5, 0.8), (0.5, "F5", 0.5, 0.75), (1.0, "A5", 0.5, 0.8),
    (1.5, "G5", 0.25, 0.65), (1.75, "F5", 0.25, 0.65), (2.0, "E5", 0.5, 0.7), (2.5, "F5", 1.5, 0.8),
)

# 各层音乐的增益（相对值，最后统一做响度归一）
G_PAD, G_EP, G_BASS, G_MARIMBA, G_CELESTA = 0.19, 0.14, 0.18, 0.17, 0.09
G_GLOCK, G_ARP, G_SHAKER, G_BRUSH, G_RIM, G_PIZZ = 0.06, 0.12, 0.19, 0.17, 0.08, 0.14

N = int(SR * LENGTH)
t = np.arange(N) / SR
MUSIC = np.zeros((2, N))          # 音乐总线（问候时让位、摔倒时断开）
SFX = np.zeros((2, N))            # 音效总线


# ───────────────────────────── 基础工具 ─────────────────────────────

_SEMI = {"C": -9, "C#": -8, "Db": -8, "D": -7, "D#": -6, "Eb": -6, "E": -5, "F": -4, "F#": -3,
         "Gb": -3, "G": -2, "G#": -1, "Ab": -1, "A": 0, "A#": 1, "Bb": 1, "B": 2}


def note(name: str) -> float:
    pitch, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((_SEMI[pitch] + 12 * (octave - 4)) / 12)


def smooth(a: float, b: float, x):
    k = np.clip((x - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def _tt(dur: float):
    return np.arange(max(int(round(dur * SR)), 1)) / SR


def declick(sig, fin: float = 0.002, fout: float = 0.006):
    """给片段加 2 ms 淡入、6 ms 淡出（升余弦），任何事件都不会“咔”一声起止。"""
    sig = np.array(sig, dtype=float)
    a, r = min(int(fin * SR), len(sig) // 2), min(int(fout * SR), len(sig) // 2)
    if a > 0:
        sig[:a] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    if r > 0:
        sig[-r:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(1, r + 1) / r)
    return sig


def _place(bus, l, r, start: float, gain: float):
    i = int(round(start * SR))
    if i < 0:
        l, r, i = l[-i:], r[-i:], 0
    n = min(len(l), N - i)
    if n > 0:
        bus[0, i:i + n] += l[:n] * gain
        bus[1, i:i + n] += r[:n] * gain


def add(signal, start: float, pan=0.0, gain: float = 1.0, bus=None):
    """把单声道片段放到 start 秒处；pan −1 左 … 1 右（等功率，可为与片段等长的数组）。"""
    sig = declick(signal)
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    _place(SFX if bus is None else bus, sig * np.cos(angle), sig * np.sin(angle), start, gain)


def add_stereo(l, r, start: float, gain: float = 1.0, bus=None):
    _place(SFX if bus is None else bus, declick(l), declick(r), start, gain)


def mus(signal, start: float, pan=0.0, gain: float = 1.0):
    add(signal, start, pan, gain, MUSIC)


def _size(n: int) -> int:
    return 1 << int(np.ceil(np.log2(n + 4096)))


def spectral(x, response):
    """零相位 FFT 滤波：response(f) 给出各频率的幅度增益。"""
    size = _size(len(x))
    f = np.fft.rfftfreq(size, 1 / SR)
    return np.fft.irfft(np.fft.rfft(x, size) * response(f), size)[:len(x)]


def _bw(f, lo=None, hi=None, order=2):
    g = np.ones_like(f)
    if hi:
        g = g / np.sqrt(1 + (f / hi) ** (2 * order))
    if lo:
        g = g / np.sqrt(1 + (lo / np.maximum(f, 1.0)) ** (2 * order))
    return g


def band(x, lo=None, hi=None, order=2):
    """巴特沃斯幅度响应的带通 / 低通 / 高通（零相位）。"""
    return spectral(x, lambda f: _bw(f, lo, hi, order))


def noise(dur: float):
    return RNG.standard_normal(len(_tt(dur)))


def bandnoise(dur: float, lo=None, hi=None, order=2):
    """带限噪声，均方根归一到 1/3（峰值约为 1）。"""
    x = band(noise(dur), lo, hi, order)
    return x / (3 * np.std(x) + 1e-12)


def tv_filter(x, hi=None, lo=None, order=2, bands=24):
    """时变滤波：把信号按对数频率分成互补的若干频带（相加恰为原信号），
    每个频带再乘以随时间变化的增益——相当于截止频率逐样本变化的低通 / 高通，且完全向量化。"""
    n = len(x)
    size = _size(n)
    spec = np.fft.rfft(x, size)
    lf = np.log(np.maximum(np.fft.rfftfreq(size, 1 / SR), 1.0))
    centers = np.geomspace(30, 18000, bands)
    lc = np.log(centers)
    hi = None if hi is None else np.broadcast_to(np.asarray(hi, dtype=float), (n,))
    lo = None if lo is None else np.broadcast_to(np.asarray(lo, dtype=float), (n,))
    y = np.zeros(n)
    for k in range(bands):
        up = np.ones_like(lf) if k == 0 else (lf - lc[k - 1]) / (lc[k] - lc[k - 1])
        down = np.ones_like(lf) if k == bands - 1 else (lc[k + 1] - lf) / (lc[k + 1] - lc[k])
        w = np.clip(np.minimum(up, down), 0, 1)
        g = np.ones(n)
        if hi is not None:
            g = g / np.sqrt(1 + (centers[k] / hi) ** (2 * order))
        if lo is not None:
            g = g / np.sqrt(1 + (lo / centers[k]) ** (2 * order))
        y += np.fft.irfft(spec * w, size)[:n] * g
    return y


def convolve(x, h):
    size = 1 << int(np.ceil(np.log2(len(x) + len(h))))
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(h, size), size)[:len(x)]


def bars(start: float, chords, end: float):
    """把和弦表按小节铺开：[(小节起点, 小节终点, 和弦)]；最后一个和弦延续到 end。"""
    out = []
    for k, chord in enumerate(chords):
        b0 = start + k * BAR
        if b0 >= end - 1e-6:
            break
        out.append((b0, end if k == len(chords) - 1 else min(b0 + BAR, end), chord))
    return out


# ───────────────────────────── 乐器 ─────────────────────────────

def ep(freq: float, dur: float, vel: float = 1.0, rel: float = 0.25):
    """电钢琴（FM 合成，近似 Rhodes）：调制指数随时间衰减，起音带一点轻微的“音叉”泛音。"""
    tt = _tt(dur + rel + 0.02)
    index = (0.5 + 0.9 * vel) * np.exp(-tt * 5.0) + 0.3
    body = np.sin(2 * np.pi * freq * tt + index * np.sin(2 * np.pi * freq * tt))
    tine = 0.05 * vel * np.sin(2 * np.pi * freq * 3.0 * tt) * np.exp(-tt * 30)
    amp = (1 - np.exp(-tt * 350)) * (0.6 * np.exp(-tt * (1.2 + freq / 900)) + 0.4 * np.exp(-tt * 0.45))
    return (body + tine) * amp * (1 - smooth(dur, dur + rel, tt)) * vel


def bass(freq: float, dur: float, vel: float = 1.0, rel: float = 0.09):
    """圆润的贝斯：正弦为主，少量二、三次谐波随时间收掉，起音时音高微微下滑。"""
    tt = _tt(dur + rel + 0.02)
    ph = 2 * np.pi * np.cumsum(freq * (1 + 0.012 * np.exp(-tt * 50))) / SR
    body = np.sin(ph) + 0.2 * np.sin(2 * ph) * np.exp(-tt * 4) + 0.06 * np.sin(3 * ph) * np.exp(-tt * 8)
    amp = (1 - np.exp(-tt * 220)) * (0.55 + 0.45 * np.exp(-tt * 2.5))
    return body * amp * (1 - smooth(dur, dur + rel, tt)) * vel


def marimba(freq: float, vel: float = 1.0, dur: float = 1.4):
    """马林巴：基音 + 3.93 倍、9.2 倍泛音快速衰减，外加极短的软槌声。"""
    tt = _tt(dur)
    d = 2.0 + freq / 450
    out = np.sin(2 * np.pi * freq * tt) * np.exp(-tt * d)
    out += 0.22 * vel * np.sin(2 * np.pi * freq * 3.93 * tt) * np.exp(-tt * d * 4)
    if freq * 9.2 < 7000:
        out += 0.05 * vel * np.sin(2 * np.pi * freq * 9.2 * tt) * np.exp(-tt * d * 9)
    out *= 1 - np.exp(-tt * 1500)
    m = min(len(tt), int(0.02 * SR))
    out[:m] += bandnoise(0.02, 200, 1800)[:m] * np.exp(-tt[:m] * 250) * 0.15 * vel
    return out * vel


def celesta(freq: float, vel: float = 1.0, dur: float = 2.2):
    """钢片琴：以基音和八度为主的柔和金属音。"""
    tt = _tt(dur)
    out = (np.sin(2 * np.pi * freq * tt) * np.exp(-tt * 1.5)
           + 0.3 * np.sin(2 * np.pi * freq * 2 * tt) * np.exp(-tt * 3.4)
           + 0.08 * np.sin(2 * np.pi * freq * 3 * tt) * np.exp(-tt * 6)
           + 0.04 * np.sin(2 * np.pi * freq * 4.2 * tt) * np.exp(-tt * 10))
    return out * (1 - np.exp(-tt * 600)) * (1 - smooth(dur - 0.3, dur, tt)) * vel


def glock(freq: float, vel: float = 1.0, dur: float = 1.8):
    """钟琴：1、2.76、5.40 倍的金属泛音；高于 9 kHz 的泛音直接舍去，避免刺耳。"""
    tt = _tt(dur)
    out = np.zeros_like(tt)
    for ratio, amp, decay in ((1.0, 1.0, 1.6), (2.76, 0.22, 3.5), (5.40, 0.06, 6.0)):
        if freq * ratio < 9000:
            out += amp * np.sin(2 * np.pi * freq * ratio * tt) * np.exp(-tt * decay)
    return out * (1 - np.exp(-tt * 500)) * (1 - smooth(dur - 0.3, dur, tt)) * vel


def bell(freq: float, dur: float = 1.8, warm: float = 1.0):
    """柔和的钟音（音效用）：泛音随 warm 变暗。"""
    tt = _tt(dur)
    out = np.zeros_like(tt)
    for ratio, amp, decay in ((1.0, 1.0, 2.2), (2.0, 0.28 / warm, 3.6), (3.01, 0.1 / warm, 6.0), (4.17, 0.04 / warm, 9.0)):
        if freq * ratio < 9000:
            out += amp * np.sin(2 * np.pi * freq * ratio * tt) * np.exp(-tt * decay)
    return out * (1 - np.exp(-tt * 450)) * (1 - smooth(dur - 0.3, dur, tt))


def pluck(freq: float, vel: float = 1.0, dur: float = 0.6, bright: float = 1.0):
    """科技感的滤波拨音：加法合成的“方锯齿”，高次谐波衰减更快（等效于逐渐关闭的低通）。"""
    tt = _tt(dur)
    out = np.zeros_like(tt)
    for h in range(1, 13):
        if freq * h > 6000:
            break
        amp = (1.0 if h % 2 else 0.45) / h
        out += amp * np.sin(2 * np.pi * freq * h * tt) * np.exp(-tt * (5 + 10 * (h - 1) / bright))
    return out * (1 - np.exp(-tt * 900)) * (1 - smooth(dur - 0.1, dur, tt)) * vel * 0.7


def pizz(freq: float, vel: float = 1.0, dur: float = 0.5):
    """拨弦：谐波 1/h^1.3，越高衰减越快，起音时音高微降。"""
    tt = _tt(dur)
    ph = 2 * np.pi * np.cumsum(freq * (1 + 0.01 * np.exp(-tt * 80))) / SR
    out = np.zeros_like(tt)
    for h in range(1, 11):
        if freq * h > 6000:
            break
        out += np.sin(h * ph) / h ** 1.3 * np.exp(-tt * (7 + 4 * h))
    return out * (1 - np.exp(-tt * 1200)) * (1 - smooth(dur - 0.08, dur, tt)) * vel * 0.6


def ocarina(f0: float, f1: float, dur: float, glide: float = 0.22):
    """柔和的陶笛式长音：由 f0 滑到 f1，带轻微颤音——用来做“啊~”的小乐句（不是人声）。"""
    tt = _tt(dur + 0.25)
    f = f0 * (f1 / f0) ** smooth(0.06, 0.06 + glide, tt)
    f = f * (1 + 0.006 * np.sin(2 * np.pi * 5.2 * tt) * smooth(0.1, 0.35, tt))
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) + 0.12 * np.sin(2 * ph) + 0.04 * np.sin(3 * ph)
    return body * smooth(0, 0.05, tt) * (1 - smooth(dur, dur + 0.25, tt))


def pad(names, dur: float, cutoff=1800.0, attack: float = 0.6, release: float = 0.8,
        detune: float = 6.0, harmonics: int = 7, width: float = 0.6):
    """合成铺底：每个音两路微失谐的加法锯齿波，按谐波乘以低通增益（cutoff 可为 lambda tt: 数组，
    即随时间张开的滤波）。两路失谐分置左右，天然有宽度。返回 (左, 右)。"""
    tt = _tt(dur + release)
    fc = cutoff(tt) if callable(cutoff) else np.full_like(tt, cutoff)
    voices = [np.zeros_like(tt), np.zeros_like(tt)]
    for name in names:
        f = note(name) if isinstance(name, str) else float(name)
        for side, det in enumerate((-detune, detune)):
            f0 = f * 2 ** (det / 1200)
            drift = 1 + 0.0015 * np.sin(2 * np.pi * RNG.uniform(0.1, 0.25) * tt + RNG.random() * 6)
            ph = 2 * np.pi * f0 * np.cumsum(drift) / SR + RNG.random() * 2 * np.pi
            for h in range(1, harmonics + 1):
                if f0 * h > 7000:
                    break
                voices[side] += np.sin(h * ph) / h / np.sqrt(1 + (f0 * h / fc) ** 4)
    env = smooth(0, attack, tt) * (1 - smooth(dur, dur + release, tt)) * 0.35 / np.sqrt(len(names))
    a, b = (1 + width) / 2, (1 - width) / 2
    return (voices[0] * a + voices[1] * b) * env, (voices[1] * a + voices[0] * b) * env


def shaker(vel: float = 1.0):
    tt = _tt(0.09)
    return bandnoise(0.09, 3000, 8000) * smooth(0, 0.007, tt) * np.exp(-tt * 50) * vel


def brush(vel: float = 1.0):
    tt = _tt(0.28)
    return bandnoise(0.28, 600, 5000) * smooth(0, 0.004, tt) * np.exp(-tt * 15) * vel


def rim(vel: float = 1.0):
    """柔和的边击：木质感的短音，不是硬鼓。"""
    tt = _tt(0.08)
    body = 0.6 * np.sin(2 * np.pi * 820 * tt) * np.exp(-tt * 90) + 0.25 * np.sin(2 * np.pi * 1650 * tt) * np.exp(-tt * 160)
    return (body + bandnoise(0.08, 1000, 4000) * np.exp(-tt * 400) * 0.5) * vel


# ───────────────────────────── 音效素材 ─────────────────────────────

def footstep(bright: float = 700.0, weight: float = 1.0):
    """闷闷的脚步：脚跟（低频噪声 + 低沉的“咚”）+ 45 ms 后更轻的脚尖。"""
    tt = _tt(0.24)
    heel = bandnoise(0.24, 50, bright) * smooth(0, 0.004, tt) * np.exp(-tt * 38)
    thump = np.sin(2 * np.pi * 68 * tt) * smooth(0, 0.005, tt) * np.exp(-tt * 30)
    t2 = np.maximum(tt - 0.045, 0)
    toe = bandnoise(0.24, 120, bright * 1.7) * smooth(0.045, 0.048, tt) * np.exp(-t2 * 60)
    return (heel * 0.8 + thump * 0.3) * weight + toe * 0.4


def pat(pitch: float = 1.0):
    """小蜜蜂软垫脚的“嗒”：极短的中频软噪声 + 一点音高。"""
    tt = _tt(0.05)
    x = bandnoise(0.05, 500 * pitch, 2000 * pitch) * smooth(0, 0.002, tt) * np.exp(-tt * 150)
    return x * 0.7 + 0.5 * np.sin(2 * np.pi * 720 * pitch * tt) * np.exp(-tt * 130)


def tik(freq: float):
    tt = _tt(0.12)
    body = np.sin(2 * np.pi * freq * tt) * np.exp(-tt * 45) + 0.3 * np.sin(2 * np.pi * 2 * freq * tt) * np.exp(-tt * 80)
    return body + bandnoise(0.12, 2000, 6000) * np.exp(-tt * 900) * 0.1


def rise_pluck(f0: float, f1: float, dur: float = 0.6, glide: float = 0.12):
    tt = _tt(dur)
    ph = 2 * np.pi * np.cumsum(f0 * (f1 / f0) ** smooth(0, glide, tt)) / SR
    body = np.sin(ph) + 0.25 * np.sin(2 * ph) * np.exp(-tt * 12) + 0.08 * np.sin(3 * ph) * np.exp(-tt * 20)
    return body * smooth(0, 0.006, tt) * np.exp(-tt * 6)


def twinkle(names, spacing: float, decay: float = 0.8, dur: float = 0.9, trem: float = 0.0):
    """一串细小的钢片琴颗粒（闪光）；trem>0 时加数字感的微颤。"""
    total = spacing * (len(names) - 1) + dur
    out = np.zeros(len(_tt(total)))
    for k, name in enumerate(names):
        g = celesta(note(name) if isinstance(name, str) else name, decay ** k, dur)
        i = int(k * spacing * SR)
        out[i:i + len(g)] += g[:len(out) - i]
    if trem:
        out *= 1 - trem * (0.5 + 0.5 * np.sin(2 * np.pi * 22 * _tt(total)))
    return out


def blip(freq: float, dur: float = 0.16):
    """圆润的数据小音：慢起音的正弦，略微上滑，没有尖锐的“哔”。"""
    tt = _tt(dur)
    ph = 2 * np.pi * np.cumsum(freq * (0.96 + 0.04 * smooth(0, 0.03, tt))) / SR
    return (np.sin(ph) + 0.12 * np.sin(2 * ph)) * smooth(0, 0.012, tt) * np.exp(-tt * 22)


def tok(freq: float = 1100.0):
    """模型咬合的软“咔”。"""
    tt = _tt(0.07)
    body = np.sin(2 * np.pi * freq * tt) * np.exp(-tt * 120) + 0.35 * np.sin(2 * np.pi * freq * 1.7 * tt) * np.exp(-tt * 200)
    return body * 0.7 + bandnoise(0.07, 1500, 5000) * np.exp(-tt * 700) * 0.3


def rustle(dur: float, lo: float = 900, hi: float = 4500):
    """布料摩擦：带通噪声 × 颗粒状的随机起伏。"""
    tt = _tt(dur)
    grains = band(noise(dur), None, 35) ** 2
    grains /= grains.max() + 1e-12
    return bandnoise(dur, lo, hi) * (0.3 + 0.7 * grains) * smooth(0, 0.03, tt) * (1 - smooth(dur - 0.06, dur, tt))


def swish(dur: float, f0: float, f1: float):
    """轻“唰”：带通噪声的中心频率由 f0 扫到 f1，包络中间最响。"""
    tt = _tt(dur)
    fc = f0 * (f1 / f0) ** (tt / dur)
    x = tv_filter(noise(dur), hi=fc * 1.6, lo=fc * 0.6)
    x /= 3 * np.std(x) + 1e-12
    return x * np.sin(np.pi * np.clip(tt / dur, 0, 1)) ** 2


def roomtone(dur: float, hi: float = 260.0, air: float = 0.12):
    """室内底噪：低频的暖色噪声 + 一点点中频空气声。"""
    return bandnoise(dur, 30, hi) + air * bandnoise(dur, 400, 1400)


def door_glide(dur: float):
    """气动移门：亮度先升后降的柔和气流声 + 低沉的滑轨电机音 + 末尾软软的停位。"""
    tt = _tt(dur)
    prog = np.clip(tt / dur, 0, 1)
    air = tv_filter(noise(dur), hi=350 + 1150 * np.sin(np.pi * prog), lo=120)
    air /= 3 * np.std(air) + 1e-12
    motor_f = 88 + 38 * smooth(0, 0.45 * dur, tt) - 22 * smooth(0.55 * dur, dur, tt)
    ph = 2 * np.pi * np.cumsum(motor_f) / SR
    motor = 0.3 * np.sin(ph) + 0.1 * np.sin(2 * ph)
    env = smooth(0, 0.18, tt) * (1 - smooth(dur - 0.45, dur, tt))
    stop_t = np.maximum(tt - (dur - 0.22), 0)
    stop = np.sin(2 * np.pi * 95 * stop_t) * np.exp(-stop_t * 25) * (tt > dur - 0.22) * 0.35
    return (air * 0.8 + motor) * env + stop


def holo_whirr(dur: float):
    """全息设备：一组在 A/E 上的柔和正弦（与和声相容），缓慢起伏；带通噪声做轻微的“旋转”感。"""
    tt = _tt(dur)
    tone = np.zeros_like(tt)
    for f, amp in ((440, 0.5), (659.3, 0.3), (880, 0.12)):
        ff = f * (1 + 0.004 * np.sin(2 * np.pi * 0.7 * tt) + 0.01 * smooth(0, dur, tt))
        tone += amp * np.sin(2 * np.pi * np.cumsum(ff) / SR)
    tone *= 0.75 + 0.25 * np.sin(2 * np.pi * 3.1 * tt)
    whirr = bandnoise(dur, 450, 1600) * (0.6 + 0.4 * np.sin(2 * np.pi * 7.5 * tt))
    return (tone * 0.5 + whirr * 0.35) * smooth(0, 0.45, tt) * (1 - smooth(dur - 0.5, dur, tt))


def scuff():
    tt = _tt(0.2)
    grit = np.abs(band(noise(0.2), None, 80))
    grit /= grit.max() + 1e-12
    return bandnoise(0.2, 250, 2600) * (0.5 + 0.5 * grit) * smooth(0, 0.015, tt) * np.exp(-tt * 16)


def whoop():
    """柔和的“呜~”上滑（滑哨感，但很轻）。"""
    tt = _tt(0.42)
    f = 420 * 2.2 ** smooth(0, 0.22, tt) * (1 + 0.01 * np.sin(2 * np.pi * 9 * tt))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + 0.1 * np.sin(2 * ph)) * smooth(0, 0.03, tt) * (1 - smooth(0.24, 0.42, tt))


def pomf():
    """软垫上的落地：低频下滑的“噗” + 低通噪声的软冲击。"""
    tt = _tt(0.5)
    ph = 2 * np.pi * np.cumsum(50 + 70 * np.exp(-tt * 25)) / SR
    body = np.sin(ph) * smooth(0, 0.006, tt) * np.exp(-tt * 9)
    puff = bandnoise(0.5, 60, 450) * smooth(0, 0.008, tt) * np.exp(-tt * 16)
    return body * 0.9 + puff * 0.7


def boing(freq: float = 300.0):
    tt = _tt(0.55)
    f = freq * (1 + 0.05 * np.sin(2 * np.pi * 13 * tt) * np.exp(-tt * 5)) * (1 + 0.15 * np.exp(-tt * 30))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + 0.2 * np.sin(2 * ph)) * smooth(0, 0.004, tt) * np.exp(-tt * 7)


def bounce(freq: float):
    """小小的弹跳拨音：起音处由低约 3 个半音迅速弹上去。"""
    tt = _tt(0.22)
    ph = 2 * np.pi * np.cumsum(freq * (0.82 + 0.18 * smooth(0, 0.035, tt))) / SR
    return (np.sin(ph) + 0.3 * np.sin(2 * ph) * np.exp(-tt * 30)) * smooth(0, 0.003, tt) * np.exp(-tt * 18)


def book_thud(size: float = 1.0):
    tt = _tt(0.3)
    body = bandnoise(0.3, 70, 700 / size) * smooth(0, 0.003, tt) * np.exp(-tt * 28)
    knock = np.sin(2 * np.pi * (150 / size) * tt) * np.exp(-tt * 35) * 0.6
    slap = bandnoise(0.3, 700, 2800) * np.exp(-tt * 110) * 0.25
    return body + knock + slap


def flutter(dur: float = 0.6):
    """纸页翻飞：带通噪声 × 逐渐变慢的扑扇起伏。"""
    tt = _tt(dur)
    am = (0.5 + 0.5 * np.sin(2 * np.pi * np.cumsum(22 - 12 * tt / dur) / SR)) ** 3
    return bandnoise(dur, 1000, 4500) * am * smooth(0, 0.04, tt) * np.exp(-tt * 4) * (1 - smooth(dur - 0.1, dur, tt))


def caster_roll(dur: float):
    """椅子脚轮在硬地面上滚动：低频隆隆声 × 粗糙起伏 + 轮子转动的轻微周期性颗粒。"""
    tt = _tt(dur)
    grit = np.abs(band(noise(dur), None, 45))
    grit /= grit.max() + 1e-12
    rot = 0.5 + 0.5 * np.cos(2 * np.pi * np.cumsum(9 - 4 * tt / dur) / SR)
    ticks = bandnoise(dur, 400, 1800) * rot ** 8 * 0.3
    return (bandnoise(dur, 90, 700) * (0.5 + 0.5 * grit) + ticks) * smooth(0, 0.08, tt) * (1 - smooth(dur - 0.25, dur, tt))


def cushion():
    """坐垫下沉：慢起音的低频“噗” + 极轻的气压杆声。"""
    tt = _tt(0.65)
    body = bandnoise(0.65, 40, 320) * smooth(0, 0.03, tt) * np.exp(-tt * 7)
    thump = np.sin(2 * np.pi * 62 * tt) * smooth(0, 0.02, tt) * np.exp(-tt * 10) * 0.5
    gas = bandnoise(0.65, 400, 1500) * smooth(0.05, 0.12, tt) * np.exp(-np.maximum(tt - 0.05, 0) * 9) * 0.12
    return body + thump + gas


# ───────────────────────────── 音乐编排 ─────────────────────────────

def pad_chord(b0: float, b1: float, chord: str, gain: float = 1.0, cutoff=2200.0):
    l, r = pad(CHORDS[chord]["pad"], b1 - b0 + 0.15, cutoff=cutoff, attack=0.35, release=0.6)
    add_stereo(l, r, b0, G_PAD * gain, MUSIC)


def comp(b0: float, b1: float, chord: str, vel: float = 1.0, pattern=EP_PATTERN):
    """电钢琴伴奏：按节奏型弹和弦，音符轻微错开（像手指先后落下），左右略展开。"""
    voicing = CHORDS[chord]["ep"]
    for beat, dur, v in pattern:
        when = b0 + beat * BEAT
        if when >= b1 - 0.02:
            continue
        d = min(dur * BEAT, b1 - when + 0.1)
        for k, name in enumerate(voicing):
            mus(ep(note(name), d, vel * v), when + 0.007 * k, -0.22 + 0.44 * k / (len(voicing) - 1), G_EP)


def bassline(b0: float, b1: float, chord: str, vel: float = 1.0, pattern=BASS_PATTERN):
    root = note(CHORDS[chord]["bass"])
    for beat, semis, dur, v in pattern:
        when = b0 + beat * BEAT
        if when >= b1 - 0.02:
            continue
        mus(bass(root * 2 ** (semis / 12), min(dur * BEAT, b1 - when), vel * v), when, 0.0, G_BASS)


def shakers(b0: float, b1: float, vel: float = 1.0, fade_to: float | None = None):
    k = 0
    while b0 + k * BEAT / 4 < b1 - 0.02:
        when = b0 + k * BEAT / 4
        v = vel if fade_to is None else vel + (fade_to - vel) * (when - b0) / (b1 - b0)
        mus(shaker(SHAKER_VEL[k % 4] * v * RNG.uniform(0.85, 1.1)), when + RNG.uniform(-0.004, 0.004), 0.3, G_SHAKER)
        k += 1


def brushes(b0: float, b1: float, vel: float = 1.0, rim_on_four: bool = False):
    for beat in (1, 3):
        when = b0 + beat * BEAT
        if when < b1 - 0.02:
            mus(brush(vel * RNG.uniform(0.85, 1.0)), when, -0.15, G_BRUSH)
    if rim_on_four and b0 + 3.5 * BEAT < b1 - 0.02:
        mus(rim(vel * 0.7), b0 + 3.5 * BEAT, 0.1, G_RIM)


def arp(b0: float, b1: float, chord: str, vel=0.6, step: float = BEAT / 2, bright=1.0, start: float | None = None):
    """科技感琶音：八分（或十六分）音符走和弦音，左右交替。vel / bright 可为 (起, 止) 做渐变。"""
    notes = CHORDS[chord]["arp"]
    v0, v1 = vel if isinstance(vel, tuple) else (vel, vel)
    r0, r1 = bright if isinstance(bright, tuple) else (bright, bright)
    k = 0
    while b0 + k * step < b1 - 0.02:
        when = b0 + k * step
        if start is None or when >= start - 1e-6:
            x = (when - b0) / max(b1 - b0, 1e-6)
            name = notes[ARP_ORDER[k % len(ARP_ORDER)]]
            mus(pluck(note(name), v0 + (v1 - v0) * x, 0.5, r0 + (r1 - r0) * x), when, 0.35 if k % 2 else -0.35, G_ARP)
        k += 1


def lead(events, t0: float, double: float = 0.0):
    """马林巴旋律（事件单位：拍，相对 t0）；double>0 时高八度叠一层很轻的钢片琴。"""
    for beat, name, dur, v in events:
        when = t0 + beat * BEAT
        mus(marimba(note(name), v, max(dur * BEAT + 0.6, 0.9)), when, -0.08, G_MARIMBA)
        if double:
            mus(celesta(note(name) * 2, v * double, 1.2), when + 0.004, 0.18, G_CELESTA)


def render_music():
    c = CUES
    d0, d1 = c["door_open"]

    # 1. 前奏：Dm9 冷色铺底（滤波很暗，只留空气感）+ 几声钢片琴
    intro_len = d0 - c["intro"] + 0.3
    l, r = pad(CHORDS["Dm9"]["pad"], intro_len, cutoff=lambda tt: 650 + 300 * smooth(0, intro_len, tt),
               attack=2.2, release=0.9, harmonics=5, width=0.8)
    add_stereo(l, r, c["intro"], G_PAD * 0.75, MUSIC)
    for k, (dt, name, v) in enumerate(INTRO_CELESTA):
        mus(celesta(note(name), v, 2.4), c["intro"] + dt, 0.1 if k % 2 else -0.1, G_CELESTA * 1.5)

    # 2. 门开：音乐“打开”——Bb 大九和弦随滤波张开暖暖地铺开（IV → I 进入律动）
    bloom = d1 - d0
    l, r = pad(CHORDS["Bbmaj9"]["pad"], bloom + 0.15, cutoff=lambda tt: 420 * 10 ** (1.1 * smooth(0, bloom, tt)),
               attack=bloom * 0.75, release=0.6, harmonics=8)
    add_stereo(l, r, d0, G_PAD * 1.5, MUSIC)
    for k, name in enumerate(CHORDS["Bbmaj9"]["ep"]):
        mus(ep(note(name), bloom - 0.15, 0.5), d0 + 0.15 + 0.06 * k, -0.2 + 0.4 * k / 3, G_EP)
    mus(bass(note("Bb2"), bloom - 0.15, 0.5, rel=0.2), d0 + 0.12, 0.0, G_BASS)
    mus(glock(note("F6"), 0.5), d0 + 0.75, -0.2, G_GLOCK)

    # 3. 律动 A：电钢琴 + 贝斯 + 铺底 + 沙锤 / 轻刷 + 琶音；马林巴动机只在行走空档出现
    ga, cb = c["groove_a"], c["comic_b"]
    for k, (b0, b1, chord) in enumerate(bars(ga, GROOVE_A, cb)):
        pad_chord(b0, b1, chord, 0.8)
        comp(b0, b1, chord, 0.8 if k == 0 else 0.9)                # 第一小节和门开的余音叠在一起，稍轻一点
        bassline(b0, b1, chord, 0.9 if k == 0 else 1.0)
        shakers(b0, b1, 0.8 if k == 0 else 1.0)
        brushes(b0, b1, 1.0, rim_on_four=k % 2 == 1)
        arp(b0, b1, chord, 0.55 if k < 2 else 0.65)
    lead(LEAD_A[:6], ga, double=0.35)                    # 第一次出现的动机叠一层高八度钢片琴，更亮一些
    lead(LEAD_A[6:], ga)
    mus(glock(note("A6"), 0.45), ga + 2.0 * BEAT, 0.25, G_GLOCK)

    # 4. 滑稽段 B：Gm7 → C7 的拨弦，跟着冒失同事的蹦跳；小碎步时马林巴急急上行；绊倒时挂一个悬念音
    fall = c["fall_land"]
    pizz_events = (
        (0.0, "G2", 1.0), (0.5, ("F3", "Bb3", "D4"), 0.6), (1.0, "C3", 1.0), (1.5, ("E3", "Bb3", "D4"), 0.6),
        (2.0, "C3", 0.9), (2.0, ("Bb3", "E4"), 0.7),
    )
    for beat, names, v in pizz_events:
        names = names if isinstance(names, tuple) else (names,)
        for k, name in enumerate(names):
            mus(pizz(note(name), v), cb + beat * BEAT + 0.008 * k, 0.15 + 0.1 * k, G_PIZZ * (1.4 if len(names) == 1 else 0.7))
    for k, name in enumerate(("C5", "D5", "E5", "G5")):              # 急急忙忙的上行
        mus(marimba(note(name), 0.6 + 0.08 * k, 0.6), cb + (1.0 + 0.25 * k) * BEAT, 0.2, G_MARIMBA * 0.8)
    mus(marimba(note("A5"), 0.75, 0.8), cb + 2.0 * BEAT, 0.2, G_MARIMBA * 0.8)
    for beat in (0.5, 1.5):
        mus(rim(0.6), cb + beat * BEAT, 0.1, G_RIM)
    l, r = pad(CHORDS["Gm7"]["pad"], fall - cb, cutoff=1200, attack=0.3, release=0.3)
    add_stereo(l, r, cb, G_PAD * 0.5, MUSIC)
    # （fall_land → shy_laugh 之间音乐总线整体静音，见 master()）

    # 5. 恢复：Gm9 → C9sus4 的轻柔和弦 + 陶笛式“啊~”下滑 + 钢片琴应答，落到尾声的 F
    sl, ou = c["shy_laugh"], c["outro"]
    half = sl + (ou - sl) * 0.6
    for k, name in enumerate(CHORDS["Gm9"]["ep"]):
        mus(ep(note(name), half - sl, 0.55), sl + 0.01 * k, -0.2 + 0.4 * k / 3, G_EP)
    for k, name in enumerate(CHORDS["C9sus4"]["ep"]):
        mus(ep(note(name), ou - half + 0.1, 0.45), half + 0.01 * k, -0.2 + 0.4 * k / 3, G_EP)
    mus(bass(note("G2"), half - sl, 0.7), sl, 0.0, G_BASS)
    mus(bass(note("C3"), ou - half, 0.6), half, 0.0, G_BASS)
    mus(ocarina(note("D6"), note("Bb5"), 0.45), sl + 0.02, -0.05, 0.07)
    mus(celesta(note("C6"), 0.6, 1.2), half, 0.15, G_CELESTA * 1.2)
    mus(celesta(note("A5"), 0.55, 1.4), half + 0.2, 0.15, G_CELESTA * 1.2)
    l, r = pad(CHORDS["Gm9"]["pad"], ou - sl, cutoff=1300, attack=0.25, release=0.5)
    add_stereo(l, r, sl, G_PAD * 0.6, MUSIC)

    # 6. 尾声：F → Bb → Gm → C9sus4，越走越安静；开机（screen_on）起琶音与铺底慢慢上升
    fc = c["final_chord"]
    s0 = c["screen_on"][0]
    outro_bars = bars(ou, OUTRO, fc)
    for k, (b0, b1, chord) in enumerate(outro_bars):
        if k == 0:                                         # 继续走路：轻一点的律动 + 动机的“安定版”
            pad_chord(b0, b1, chord, 0.8)
            comp(b0, b1, chord, 0.85)
            bassline(b0, b1, chord, 0.85)
            shakers(b0, b1, 0.7)
            brushes(b0, b1, 0.6)
            lead(LEAD_OUTRO, b0, double=0.25)
        elif k == 1:                                       # 拉椅子：和弦拉长，沙锤渐弱
            pad_chord(b0, b1, chord, 0.9)
            comp(b0, b1, chord, 0.8, ((0.0, 2.3, 0.75), (2.5, 1.4, 0.5)))
            bassline(b0, b1, chord, 0.85, ((0.0, 0, 2.2, 0.9), (2.5, 7, 1.4, 0.6)))
            shakers(b0, b1, 0.5, fade_to=0.1)
        elif k == 2:                                       # 坐下、开机：长和弦，琶音从开机处进入
            pad_chord(b0, b1, chord, 0.9)
            comp(b0, b1, chord, 0.65, ((0.0, 4.0, 0.9),))
            bassline(b0, b1, chord, 0.75, ((0.0, 0, 4.0, 1.0),))
            arp(b0, b1, chord, (0.25, 0.5), bright=(1.0, 1.6), start=s0)
        else:                                              # 上升：十六分琶音、贝斯脉动、铺底渐强并张开
            dur = b1 - b0
            l, r = pad(CHORDS[chord]["pad"], dur, cutoff=lambda tt: 900 * 4 ** smooth(0, dur, tt),
                       attack=0.5, release=0.25, harmonics=8)
            ramp = 0.45 + 0.55 * np.clip(_tt(dur + 0.25) / dur, 0, 1)   # 从开机和弦的余音接过来，一路渐强
            add_stereo(l * ramp, r * ramp, b0, G_PAD * 2.2, MUSIC)
            l, r = pad(CHORDS[chord]["pad"], dur, cutoff=1100, attack=0.6, release=0.25)
            add_stereo(l, r, b0, G_PAD * 0.7, MUSIC)
            comp(b0, b1, chord, 0.7, ((0.0, 2.0, 0.75), (2.0, 1.0, 0.65), (3.0, 0.5, 0.75), (3.5, 0.5, 0.85), (4.0, 0.4, 0.95)))
            arp(b0, b1, chord, (0.5, 0.95), step=BEAT / 4, bright=(1.6, 3.0))
            k2 = 0
            while b0 + k2 * BEAT / 2 < b1 - 0.05:          # 贝斯：四分音符 → 最后一拍八分音符
                when = b0 + k2 * BEAT / 2
                if k2 % 2 == 0 or when >= b1 - BEAT - 1e-6:
                    x = (when - b0) / dur
                    mus(bass(note("C2"), 0.22, 0.45 + 0.4 * x), when, 0.0, G_BASS * 1.1)
                k2 += 1
            for j, name in enumerate(("C6", "D6", "E6")):  # 钟琴拾音，引入最终和弦
                mus(glock(note(name), 0.35 + 0.1 * j, 0.8), fc - (3 - j) * BEAT / 4, -0.15 + 0.15 * j, G_GLOCK)
    # 上升的气声：很轻的噪声，截止频率由暗到亮，在最终和弦处自然收进去
    rise = fc - s0
    tt = _tt(rise + 0.3)
    prog = np.clip(tt / rise, 0, 1)
    env = prog ** 2.2 * (1 - smooth(rise, rise + 0.25, tt))
    hi = 300 * 14 ** prog ** 1.5
    add_stereo(tv_filter(noise(rise + 0.3), hi=hi, lo=150) * env, tv_filter(noise(rise + 0.3), hi=hi, lo=150) * env,
               s0, 0.035, MUSIC)

    # 7. 最终和弦：Fmaj9，在 end 之前衰减殆尽
    ring = c["end"] - fc
    mus(bass(note("F2"), ring - 1.3, 0.9, rel=1.3), fc, 0.0, G_BASS)
    mus(bass(note("F1"), ring - 1.5, 0.5, rel=1.5), fc, 0.0, G_BASS)
    for k, name in enumerate(("F3",) + CHORDS["Fmaj9"]["ep"]):
        mus(ep(note(name), ring - 1.2, 0.9, rel=1.2), fc + 0.012 * k, -0.25 + 0.5 * k / 4, G_EP)
    l, r = pad(CHORDS["Fmaj9"]["pad"], ring - 1.3, cutoff=lambda tt: 2600 - 1500 * smooth(0, ring, tt),
               attack=0.12, release=1.3, harmonics=8)
    add_stereo(l, r, fc, G_PAD * 1.6, MUSIC)
    mus(marimba(note("F5"), 0.8, 2.0), fc, -0.1, G_MARIMBA * 0.8)
    mus(celesta(note("A5"), 0.7, ring), fc + 0.03, 0.15, G_CELESTA * 1.3)
    mus(glock(note("F6"), 0.6, ring), fc + 0.05, 0.25, G_GLOCK)
    mus(celesta(note("C6"), 0.45, ring - 0.4), fc + 0.45, -0.2, G_CELESTA)


def render_sfx():
    c = CUES

    # 走廊：用户走近门口（很闷），向导从门后右侧探出
    for k, when in enumerate(c["step_user"]):
        add(footstep(420, 0.9), when, 0.06 if k % 2 else -0.06, 0.36)
    add(tik(note("E6")), c["antenna_peek"], 0.45, 0.11)
    add(tik(note("A6")), c["antenna_peek"] + 0.09, 0.5, 0.065)
    add(rise_pluck(note("A4"), note("D5")), c["head_peek"], 0.4, 0.11)
    add(twinkle(("E6", "A6", "D7"), 0.04, 0.7, 0.7, trem=0.2), c["eyes_light"], 0.35, 0.075)
    w0, w1 = c["wave_1"]
    for k, name in enumerate(("C6", "A5", "C6")):
        add(bell(note(name), 1.2), w0 + k * (w1 - w0) / 2.6, 0.3, 0.08 - 0.01 * k)
    g0, g1 = c["guide_steps"]
    when = g0
    while when < g1:
        x = (when - g0) / (g1 - g0)
        add(pat(1.0 + RNG.uniform(-0.06, 0.06)), when + RNG.uniform(-0.01, 0.01), 0.35 - 0.25 * x, 0.06)
        when += 0.11
    for k, name in enumerate(("D5", "F5", "A5", "C6")):
        add(marimba(note(name), 0.6 + 0.1 * k, 1.0), c["follow_me"] + 0.07 * k, 0.2, 0.09)

    # 门：气动移门滑开（声像由左向右随门移动）+ 一声温和的钟音
    d0, d1 = c["door_open"]
    glide = door_glide(d1 - d0)
    add(glide, d0, np.linspace(-0.3, 0.4, len(glide)), 0.28)
    add(bell(note("D6"), 2.0, 1.4) + 0.6 * bell(note("F6"), 2.0, 1.6), d0 + 0.12, 0.05, 0.065)

    # 走廊底噪（前奏）→ 办公室底噪（门开后），立体声去相关
    hall = d1 - c["intro"]
    tt = _tt(hall)
    env = smooth(0, 1.0, tt) * (1 - smooth(hall - 1.0, hall, tt))
    add_stereo(roomtone(hall, 380, 0.2) * env, roomtone(hall, 380, 0.2) * env, c["intro"], 0.020)
    a0, a1 = c["office_ambience"]
    amb = a1 - a0 + 0.8
    tt = _tt(amb)
    env = smooth(0, 0.8, tt) * (1 - smooth(amb - 1.6, amb, tt))
    hum = np.zeros_like(tt)
    for f, amp in ((110, 1.0), (220, 0.45), (330, 0.15)):
        hum += amp * np.sin(2 * np.pi * f * tt + RNG.random() * 6)
    hum *= 0.7 + 0.3 * np.sin(2 * np.pi * 0.13 * tt)
    for side in range(2):
        sig = (roomtone(amb, 240, 0.15) + 0.06 * hum) * env
        _place(SFX, *((sig, np.zeros_like(sig)) if side == 0 else (np.zeros_like(sig), sig)), a0 - 0.8, 0.024)

    # 行走：用户脚步（约 0.55 s 一步）+ 向导在前方的小碎步
    for s, e in c["walk_loop"]:
        k, when = 0, s
        while when < e - 0.05:
            add(footstep(650, 1.0), when + RNG.uniform(-0.01, 0.01), 0.05 if k % 2 else -0.05, 0.60)
            when += 0.55
            k += 1
        when = s + 0.07
        while when < e:
            add(pat(1.05 + RNG.uniform(-0.05, 0.05)), when + RNG.uniform(-0.01, 0.01), 0.15, 0.06)
            when += 0.14

    # 工程师（左）：全息嗡鸣 + 数据小音；摘耳机；模型咬合并亮起
    h0, h1 = c["holo_work"]
    add(holo_whirr(h1 - h0 + 0.3), h0, -0.5, 0.15)
    blips = ("C5", "A4", "E5", "C5", "G5", "E5")                # 只用 Fmaj9 与 Am7 共有的音，和声上不打架
    for k, name in enumerate(blips):
        add(blip(note(name)), h0 + 0.25 + k * (h1 - h0 - 0.6) / (len(blips) - 1) + RNG.uniform(-0.04, 0.04),
            -0.5 + RNG.uniform(-0.12, 0.12), 0.20)
    add(tok(1500) * 0.5, c["headphone_lift"], -0.45, 0.15)
    add(rustle(0.2), c["headphone_lift"] + 0.02, -0.45, 0.13)
    hc0, hc1 = c["holo_complete"]
    for k in range(3):
        add(tok(950 + 120 * k), hc0 + 0.1 * k, -0.5, 0.12)
    chime_at = hc0 + 0.32
    for k, name in enumerate(("A5", "C6", "E6")):
        add(bell(note(name), 1.6), chime_at + 0.04 * k, -0.45, 0.08)
    l, r = pad(("A4", "E5"), hc1 - chime_at, cutoff=3000, attack=0.05, release=0.5, harmonics=4)
    add_stereo(l * 0.8, r * 0.3, chime_at, 0.17)

    # 研究员（右）：抬头、举杯、图表变化
    add(swish(0.36, 500, 2200), c["tablet_swish"], 0.5, 0.20)
    add(bell(note("G5"), 2.0, 1.6) + 0.45 * bell(note("D6"), 2.0, 1.6), c["coffee_raise"], 0.5, 0.14)
    add(twinkle(("G5", "A5", "C6", "D6", "F6", "G6"), 0.035, 0.85, 0.6, trem=0.3), c["chart_morph"], 0.55, 0.085)
    add(swish(0.3, 1200, 2600) * 0.4, c["chart_morph"] - 0.05, 0.55, 0.08)

    # 设计师（左）：光笔画六边形——跟随六条边逐级上行的柔和滑音 + 闪光颗粒；闭合；消散
    p0, p1 = c["pen_draw"]
    dur = p1 - p0
    tt = _tt(dur + 0.2)
    prog = np.clip(tt / dur, 0, 1)
    path = ("D5", "E5", "F5", "A5", "C6", "D6")                 # 每条边一个台阶（Dm9 的五声音列）
    seg = np.minimum((prog * 6).astype(int), 5)
    frac = prog * 6 - seg
    f = np.array([note(n) for n in path])
    freq = f[seg] * (f[np.minimum(seg + 1, 5)] / f[seg]) ** smooth(0.7, 1.0, frac)
    ph = 2 * np.pi * np.cumsum(freq * (1 + 0.004 * np.sin(2 * np.pi * 8 * tt))) / SR
    stroke = (np.sin(ph) + 0.15 * np.sin(2 * ph)) * smooth(0, 0.1, tt) * (1 - smooth(dur, dur + 0.2, tt))
    stroke *= 0.8 + 0.2 * np.sin(2 * np.pi * 12 * tt)
    add(stroke, p0, -0.45 + 0.18 * np.cos(2 * np.pi * prog), 0.075)
    when = p0 + 0.05
    while when < p1:
        x = (when - p0) / dur
        name = ("D6", "E6", "F6", "A6", "C6", "D6")[RNG.integers(6)]
        add(celesta(note(name), RNG.uniform(0.4, 0.8), 0.5), when, -0.45 + 0.18 * np.cos(2 * np.pi * x) + RNG.uniform(-0.1, 0.1), 0.05)
        when += RNG.uniform(0.06, 0.1)
    hx = c["hex_complete"]
    for k, name in enumerate(("Bb5", "D6", "F6", "A6")):
        add(glock(note(name), 0.8 - 0.1 * k, 1.6), hx + 0.025 * k, -0.4 + 0.12 * k, 0.075)
    add(celesta(note("F5"), 0.8, 1.6), hx, -0.3, 0.075)
    l, r = pad(("D5", "F5", "A5"), 0.4, cutoff=2600, attack=0.08, release=0.6, harmonics=4)
    add_stereo(l, r, hx, 0.22)
    add(twinkle(("A6", "F6", "D6", "C6", "A5", "F5", "D5"), 0.055, 0.85, 0.6), c["hex_dissolve"],
        np.linspace(-0.4, -0.2, len(_tt(0.055 * 6 + 0.6))), 0.068)
    fz = 0.7
    tt = _tt(fz)
    add(bandnoise(fz, 2000, 5000) * smooth(0, 0.05, tt) * np.exp(-tt * 6), c["hex_dissolve"], -0.35, 0.009)

    # 冒失的新同事（中偏右）：蹦跳、小碎步、绊倒、落地、书本散落、害羞挥手
    e0, e1 = c["excited_bounce"]
    names = ("G5", "Bb5", "D6", "Bb5", "D6", "G6")
    for k, name in enumerate(names):
        add(bounce(note(name)), e0 + k * (e1 - e0) / len(names), 0.3 + (0.08 if k % 2 else -0.08), 0.16)
    hs0, hs1 = c["hurry_steps"]
    when = hs0
    while when < hs1:
        x = (when - hs0) / (hs1 - hs0)
        add(pat(1.15 + RNG.uniform(-0.06, 0.06)), when + RNG.uniform(-0.008, 0.008), 0.4 - 0.15 * x, 0.10)
        when += 0.08
    add(scuff(), c["trip"], 0.3, 0.11)
    add(whoop(), c["trip"] + 0.03, 0.3, 0.05)
    add(pomf(), c["fall_land"], 0.25, 0.36)
    add(boing(note("D4")), c["fall_land"] + 0.08, 0.25, 0.05)
    for k, when in enumerate(c["books_scatter"]):
        add(book_thud(0.9 + 0.12 * k), when, (0.15, 0.4, 0.05, 0.3)[k % 4], 0.20 - 0.01 * k)
    add(flutter(0.6), c["books_scatter"][-1] + 0.06, 0.2, 0.05)
    add(glock(note("Bb5"), 0.7, 1.2), c["wave_clumsy"], 0.3, 0.12)
    add(glock(note("D6"), 0.8, 1.4), c["wave_clumsy"] + 0.07, 0.3, 0.12)

    # 工位：拉椅子、“这是你的座位”、坐下
    ch0, ch1 = c["chair_pull"]
    roll = caster_roll(ch1 - ch0)
    add(roll, ch0, np.linspace(0.15, 0.0, len(roll)), 0.40)
    add(rustle(0.25, 700, 3500), ch1 - 0.2, 0.05, 0.08)
    ys = c["your_seat"]
    for k, name in enumerate(("F4", "A4", "C5")):
        add(ep(note(name), 0.7, 0.6, rel=0.6), ys + 0.02 * k, -0.15 + 0.15 * k, 0.13)
    add(celesta(note("F5"), 0.6, 1.4), ys + 0.06, 0.0, 0.09)
    add(cushion(), c["sit_down"], 0.0, 0.38)

    # 开机：温暖柔和的和弦渐强（与 Gm9 相容的 Bb–D–F–A 声位），最后一点钟琴闪光
    so0, so1 = c["screen_on"]
    sd = so1 - so0
    l, r = pad(("Bb3", "D4", "F4", "A4", "D5"), sd - 0.2,
               cutoff=lambda tt: 500 + 2800 * smooth(0, 0.9, tt) - 1100 * smooth(1.1, sd, tt),
               attack=0.75, release=1.2, harmonics=7, width=0.5)
    add_stereo(l, r, so0, 0.19)
    add(glock(note("A5"), 0.5, 1.6), so0 + 0.65, -0.1, 0.035)
    add(glock(note("D6"), 0.45, 1.6), so0 + 0.75, 0.1, 0.035)
    tt = _tt(sd)
    add(np.sin(2 * np.pi * 98 * tt) * smooth(0, 0.6, tt) * (1 - smooth(0.8, sd, tt)), so0, 0.0, 0.05)


# ───────────────────────────── 母带与测量 ─────────────────────────────

def make_ir(dur: float = 2.2):
    """合成的立体声混响：中低频衰减慢、高频衰减快；250 Hz 以下两声道共用，避免低音声像漂移。"""
    tt = _tt(dur)
    slow = np.exp(-tt * 3.0) * (1 - np.exp(-tt * 300))
    fast = np.exp(-tt * 6.0) * (1 - np.exp(-tt * 300))
    low = band(noise(dur), None, 250)
    irs = []
    for _ in range(2):
        mid, high = band(noise(dur), 250, 2500), band(noise(dur), 2500, 7000)
        ir = (low + mid) * slow + high * fast * 0.6
        irs.append(ir / np.sqrt(np.sum(ir ** 2)))
    return irs


def _rolling_max(x, w: int):
    """以每个样本为起点、长度 w 的滑动最大值（van Herk / Gil-Werman，向量化）。"""
    n = len(x)
    xp = np.concatenate([x, np.full((-n) % w + w, -np.inf)]).reshape(-1, w)
    prefix = np.maximum.accumulate(xp, axis=1).ravel()
    suffix = np.maximum.accumulate(xp[:, ::-1], axis=1)[:, ::-1].ravel()
    return np.maximum(suffix[:n], prefix[w - 1:w - 1 + n])


def limit(out, ceiling: float, half: float = 0.008):
    """前瞻峰值限幅：所需增益先取 ±half 窗口内最小值，再做同宽滑动平均——平滑且峰值处不超限。"""
    w = int(half * SR)
    peak = np.max(np.abs(out), axis=0)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    g = -_rolling_max(np.concatenate([np.full(w, -1.0), -need]), 2 * w + 1)[:len(need)]
    c = np.concatenate([[0.0], np.cumsum(np.concatenate([np.ones(w), g, np.ones(w)]))])
    g = (c[2 * w + 1:] - c[:-(2 * w + 1)]) / (2 * w + 1)
    return out * g[:out.shape[1]]


def _k_weight(f):
    """ITU-R BS.1770 K 加权（48 kHz 系数）的幅度响应。"""
    z = np.exp(-2j * np.pi * f / SR)
    h1 = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z ** 2) / (1 - 1.69065929318241 * z + 0.73248077421585 * z ** 2)
    h2 = (1 - 2 * z + z ** 2) / (1 - 1.99004745483398 * z + 0.99007225036621 * z ** 2)
    return np.abs(h1 * h2)


def lufs(out) -> float:
    """BS.1770 积分响度（400 ms 块、75% 重叠、绝对 −70 / 相对 −10 LU 门限）。"""
    power = sum(spectral(ch, _k_weight) ** 2 for ch in out)
    block, hop = int(0.4 * SR), int(0.1 * SR)
    c = np.concatenate([[0.0], np.cumsum(power)])
    starts = np.arange(0, len(power) - block, hop)
    ms = (c[starts + block] - c[starts]) / block
    ms = ms[-0.691 + 10 * np.log10(ms + 1e-20) > -70]
    ms = ms[-0.691 + 10 * np.log10(ms + 1e-20) > -0.691 + 10 * np.log10(np.mean(ms)) - 10]
    return -0.691 + 10 * np.log10(np.mean(ms))


def master(music, sfx):
    """混响、问候让位、摔倒断开、去直流、结尾淡出、响度归一与限幅。"""
    c = CUES
    ir_l, ir_r = make_ir()
    m = np.stack([music[0] * 0.85 + convolve(music[0], ir_l) * 0.30, music[1] * 0.85 + convolve(music[1], ir_r) * 0.30])
    s = np.stack([sfx[0] * 0.9 + convolve(sfx[0], ir_l) * 0.22, sfx[1] * 0.9 + convolve(sfx[1], ir_r) * 0.22])
    duck = np.ones(N)
    for a, b, db in DUCKS:
        duck *= 1 - (1 - 10 ** (db / 20)) * smooth(a - 0.3, a, t) * (1 - smooth(b, b + 0.5, t))
    # 滑稽的“断开”：音乐（连同它的混响尾巴）在 fall_land 干脆地停下，shy_laugh 时再回来
    mute = 1 - smooth(c["fall_land"], c["fall_land"] + 0.03, t) * (1 - smooth(c["shy_laugh"] - 0.02, c["shy_laugh"], t))
    out = m * (duck * mute) + s
    out = np.stack([band(ch, 28, 15000, order=2) for ch in out])        # 去直流 / 超低频，柔化极高频
    out *= 1 - smooth(c["end"] - 0.4, LENGTH - 0.05, t)                 # 结尾淡出，混响尾巴也收干净
    out -= out.mean(axis=1, keepdims=True)
    out *= 10 ** ((TARGET_LUFS - lufs(out)) / 20)
    return limit(out, 10 ** (CEILING_DB / 20))


def render():
    MUSIC[:] = 0
    SFX[:] = 0
    render_music()
    render_sfx()
    return master(MUSIC, SFX)


def write_wav(path: Path, out):
    dither = (RNG.random(out.shape) - RNG.random(out.shape)) / 32767        # TPDF 抖动
    pcm = np.clip(np.round((out + dither) * 32767), -32768, 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.T.tobytes())


def read_wav(path: Path):
    """读取 16-bit PCM WAV（afconvert 解码出的是 WAVE_FORMAT_EXTENSIBLE，wave 模块不认，这里手动解析）。"""
    raw = path.read_bytes()
    pos, channels, data = 12, 2, b""
    while pos + 8 <= len(raw):
        tag, size = raw[pos:pos + 4], int.from_bytes(raw[pos + 4:pos + 8], "little")
        if tag == b"fmt ":
            channels = int.from_bytes(raw[pos + 10:pos + 12], "little")
        elif tag == b"data":
            data = raw[pos + 8:pos + 8 + size]
        pos += 8 + size + (size & 1)
    pcm = np.frombuffer(data[:len(data) // (2 * channels) * 2 * channels], dtype="<i2").astype(float) / 32768
    return pcm.reshape(-1, channels).T


def main() -> None:
    ap = argparse.ArgumentParser(description="合成「蜂巢第一天」开场配乐与音效")
    ap.add_argument("out", nargs="?", default=str(DEFAULT_OUT), help="输出 .m4a（默认写入主题包 boot/first-day.m4a）")
    ap.add_argument("--wav", help="同时写出 48 kHz 立体声 16-bit WAV 供试听")
    args = ap.parse_args()
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)

    out = render()
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "first-day.wav"
        write_wav(wav, out)
        if args.wav:
            Path(args.wav).parent.mkdir(parents=True, exist_ok=True)
            Path(args.wav).write_bytes(wav.read_bytes())
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "160000", "-q", "127", str(wav), str(target)], check=True)
        # 解码回来复核：AAC 编码后的峰值
        back = Path(tmp) / "decoded.wav"
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16", str(target), str(back)], check=True)
        dec = read_wav(back)

    peak = 20 * np.log10(np.max(np.abs(out)))
    rms = 20 * np.log10(np.sqrt(np.mean(out ** 2)))
    dec_peak = 20 * np.log10(np.max(np.abs(dec)) + 1e-12)
    print(f"{target}  {LENGTH:.1f}s  peak {peak:.2f} dBFS (AAC 解码后 {dec_peak:.2f})  rms {rms:.1f} dBFS  "
          f"{lufs(out):.1f} LUFS  dc {np.abs(out.mean(axis=1)).max():.1e}  {target.stat().st_size} bytes")


if __name__ == "__main__":
    main()
