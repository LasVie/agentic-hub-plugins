"""将本地视频按文件大小上限实施 H.264 两遍编码，并核验成品字节数。"""

import argparse, math, os, shutil, subprocess, tempfile
from pathlib import Path
from common import fresh_output, main_guard, save_json


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("video")
    p.add_argument("output")
    p.add_argument("--mib", required=True, type=float)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--audio-kbps", type=int, default=96)
    a = p.parse_args()
    if (
        not math.isfinite(a.mib)
        or not 0 < a.mib <= 32768
        or not 16 <= a.audio_kbps <= 320
    ):
        raise ValueError("体积上限或音频码率无效")
    binary = shutil.which(a.ffmpeg)
    if not binary:
        raise ValueError(
            "需要支持 libx264 与 AAC 的 FFmpeg，可用 --ffmpeg 指定本机程序"
        )
    src = Path(a.video).resolve(strict=True)
    if not src.is_file() or src.suffix.lower() not in {
        ".mp4",
        ".mov",
        ".m4v",
        ".mkv",
        ".webm",
        ".avi",
    }:
        raise ValueError("请输入本地 MP4、MOV、MKV、WebM 或 AVI")
    base = [
        binary,
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        str(src),
    ]

    def call(cmd):
        r = subprocess.run(cmd, capture_output=True, text=True, errors="replace")
        if r.returncode:
            raise ValueError("FFmpeg 未完成：" + r.stderr.strip()[-350:])
        return r.stdout

    progress = call(
        base
        + [
            "-map",
            "0:V:0",
            "-map",
            "0:a:0?",
            "-c",
            "copy",
            "-progress",
            "pipe:1",
            "-f",
            "null",
            os.devnull,
        ]
    )
    times = [
        int(line[12:])
        for line in progress.splitlines()
        if line.startswith("out_time_us=") and line[12:].lstrip("-").isdigit()
    ]
    if not times or max(times) <= 0:
        raise ValueError("无法取得有效媒体时长")
    duration = max(times) / 1000000
    limit = int(a.mib * 1024**2)
    audio = a.audio_kbps * 1000
    rate = min(80000000, int(limit * 8 * 0.94 / duration) - audio)
    if rate < 40000:
        raise ValueError("上限对于该时长和音频码率过低，请提高上限或降低 --audio-kbps")
    with fresh_output(a.output) as out, tempfile.TemporaryDirectory() as tmp:
        target = out / "video.mp4"
        prefix = str(Path(tmp) / "x264")
        for attempt in range(1, 4):
            opts = [
                "-map",
                "0:V:0",
                "-c:v",
                "libx264",
                "-b:v",
                str(rate),
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-pix_fmt",
                "yuv420p",
                "-preset",
                "medium",
                "-passlogfile",
                prefix,
                "-map_metadata",
                "-1",
                "-map_chapters",
                "-1",
            ]
            call(base + opts + ["-pass", "1", "-an", "-f", "null", os.devnull])
            call(
                base
                + opts
                + [
                    "-pass",
                    "2",
                    "-map",
                    "0:a:0?",
                    "-c:a",
                    "aac",
                    "-b:a",
                    str(audio),
                    "-movflags",
                    "+faststart",
                    "-y",
                    str(target),
                ]
            )
            size = target.stat().st_size
            if 0 < size <= limit:
                break
            rate = int(rate * limit / max(size, 1) * 0.88)
            if rate < 40000 or attempt == 3:
                raise ValueError("重试后无法满足体积上限，请提高上限")
        save_json(
            out / "size-report.json",
            {
                "上限字节": limit,
                "成品字节": size,
                "探测时长秒": duration,
                "视频目标比特每秒": rate,
                "音频目标比特每秒": audio,
                "编码尝试数": attempt,
            },
        )
    print(f"已生成 MP4，{size} 字节，上限 {limit} 字节")


if __name__ == "__main__":
    main_guard(main)
