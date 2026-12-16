import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

// Preserve presentation time from each original compositor frame. Encode into a
// broadly playable 15 fps MP4, including held frames during still moments.
export async function startFilm(page, out, filename) {
  const temp = await mkdtemp(join(tmpdir(), "luma-atelier-film-")),
    cdp = await page.context().newCDPSession(page);
  const frames = [],
    writes = [],
    start = performance.now();
  cdp.on("Page.screencastFrame", (packet) => {
    void cdp
      .send("Page.screencastFrameAck", { sessionId: packet.sessionId })
      .catch(() => {});
    const file = join(temp, String(frames.length).padStart(5, "0") + ".jpg");
    frames.push({ file, time: packet.metadata.timestamp });
    writes.push(writeFile(file, Buffer.from(packet.data, "base64")));
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 80,
    maxWidth: 1440,
    maxHeight: 900,
    everyNthFrame: 2,
  });
  return async () => {
    await cdp.send("Page.stopScreencast");
    await cdp.detach();
    await Promise.all(writes);
    assert(
      frames.length > 10 && frames.every((f) => Number.isFinite(f.time)),
      "No genuine compositor timestamps.",
    );
    const list = [];
    for (let i = 0; i < frames.length; i++) {
      list.push(
        "file '" + frames[i].file + "'",
        "duration " +
          Math.max(
            0.001,
            i + 1 < frames.length
              ? frames[i + 1].time - frames[i].time
              : 1 / 15,
          ).toFixed(5),
      );
    }
    list.push("file '" + frames.at(-1).file + "'");
    const manifest = join(temp, "frames.txt"),
      output = join(out, filename);
    await writeFile(manifest, list.join("\n") + "\n");
    execFileSync("ffmpeg", [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      manifest,
      "-vf",
      "scale=1440:900:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1440:900:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=15,format=yuv420p",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-movflags",
      "+faststart",
      output,
    ]);
    const stream = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=r_frame_rate,width,height,duration,nb_frames",
          "-of",
          "json",
          output,
        ],
        { encoding: "utf8" },
      ),
    ).streams[0];
    assert.equal(stream.r_frame_rate, "15/1");
    assert(Number(stream.duration) > 2);
    const record = {
      ...stream,
      file: filename,
      sourceFrames: frames.length,
      sourceDuration: frames.at(-1).time - frames[0].time,
      elapsed: (performance.now() - start) / 1000,
      sha256: createHash("sha256").update(await readFile(output)).digest("hex"),
    };
    await rm(temp, { recursive: true }); // A fresh private directory created only by this test.
    return record;
  };
}
