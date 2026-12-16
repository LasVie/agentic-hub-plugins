import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";

// An EXIF orientation and fictitious 0° latitude. No personal location is used.
function withExif(jpeg) {
  const tiff = Buffer.alloc(92);
  tiff.write("II");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  function tag(offset, id, type, count, value) {
    tiff.writeUInt16LE(id, offset);
    tiff.writeUInt16LE(type, offset + 2);
    tiff.writeUInt32LE(count, offset + 4);
    tiff.writeUInt32LE(value, offset + 8);
  }
  tag(10, 0x0112, 3, 1, 6);
  tag(22, 0x8825, 4, 1, 38);
  tiff.writeUInt16LE(2, 38);
  tag(40, 1, 2, 2, "N".charCodeAt(0));
  tag(52, 2, 5, 3, 68);
  for (const pos of [72, 80, 88]) tiff.writeUInt32LE(1, pos);
  const payload = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const header = Buffer.from([255, 225, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([
    jpeg.subarray(0, 2),
    header,
    payload,
    jpeg.subarray(2),
  ]);
}

export async function checkFileFidelity({
  page,
  test,
  action,
  button,
  evidenceLog,
}) {
  await test("Unsupported RAW and undecodable HEIC preserve the open photo", async () => {
    const id = await page.evaluate(() => E.book.id);
    const failures = {};
    for (const [name, mime, msg] of [
      ["样本.dng", "image/x-adobe-dng", "不支持此照片来源"],
      ["损坏.heic", "image/heic", "无法解码图片"],
    ]) {
      await page
        .locator("#sourceInput")
        .setInputFiles({
          name,
          mimeType: mime,
          buffer: Buffer.from("invalid test pixels"),
        });
      await page.waitForFunction(
        (wanted) =>
          document.getElementById("eventText").textContent.includes(wanted),
        msg,
      );
      const result = await page.evaluate(() => ({
        id: E.book.id,
        message: document.getElementById("eventText").textContent,
      }));
      assert.equal(result.id, id);
      failures[mime] = result.message;
    }
    evidenceLog.unsupportedInputs = failures;
  });
  await test("Oriented JPEG, sRGB conversion, metadata removal and exact PNG export", async () => {
    const original = await page.evaluate(async () => {
      const portrait = await D.loadImg("assets/flower-portrait.jpg");
      const input = D.resized(portrait, 320);
      return {
        width: input.width,
        height: input.height,
        jpeg: input.toDataURL("image/jpeg", 0.96).split(",")[1],
      };
    });
    const jpeg = withExif(Buffer.from(original.jpeg, "base64"));
    const sourceHash = createHash("sha256").update(jpeg).digest("hex");
    await page.locator("#sourceInput").setInputFiles({
      name: "相机方向GPS.jpg",
      mimeType: "image/jpeg",
      buffer: jpeg,
    });
    await page.waitForFunction(
      () => src()?.name === "相机方向GPS.jpg" && !!E.analysis.method,
    );
    const info = await page.evaluate(async ({ jpeg, width, height }) => {
      const img = await D.loadImg("data:image/jpeg;base64," + jpeg);
      const expected = D.create(height, width),
        g = D.ctx(expected);
      g.translate(height, 0);
      g.rotate(Math.PI / 2);
      g.drawImage(img, 0, 0);
      const actual = D.resized(src().img, 1000);
      if (actual.width !== expected.width || actual.height !== expected.height)
        throw Error("Decoded EXIF dimensions are wrong");
      const a = D.ctx(actual).getImageData(0, 0, height, width).data;
      const b = g.getImageData(0, 0, height, width).data;
      let max = 0;
      for (let i = 0; i < a.length; i++)
        max = Math.max(max, Math.abs(a[i] - b[i]));
      return {
        width: actual.width,
        height: actual.height,
        orientationMaxChannelError: max,
      };
    }, original);
    assert.equal(info.orientationMaxChannelError, 0);
    await page.getByRole("tab", { name: "调色" }).click();
    await page.locator(".look").filter({ hasText: "清冷蓝调" }).click();
    async function exportImage(format, quality) {
      await action("export");
      const selectors = page.locator("#dialog select");
      await selectors.nth(0).selectOption(format);
      if (quality) await selectors.nth(1).selectOption(quality);
      await page.waitForFunction(
        () => !document.querySelector("#dialog .primary").disabled,
      );
      const pending = page.waitForEvent("download");
      await button("保存图像").click();
      return fs.readFile(await (await pending).path());
    }
    const png = await exportImage("png");
    const high = await exportImage("jpeg", "0.98");
    const low = await exportImage("jpeg", "0.8");
    assert(high.length > low.length);
    assert(
      !high.includes(Buffer.from("Exif\0\0")) &&
        !low.includes(Buffer.from("Exif\0\0")),
    );
    const chunks = [];
    for (let at = 8; at + 12 <= png.length; at += 12 + png.readUInt32BE(at))
      chunks.push(png.toString("ascii", at + 4, at + 8));
    assert(
      !chunks.includes("eXIf") &&
        !chunks.includes("iTXt") &&
        !chunks.includes("tEXt"),
    );
    const verify = await page.evaluate(async (encoded) => {
      const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const hex = (b) =>
        Array.from(new Uint8Array(b), (i) =>
          i.toString(16).padStart(2, "0"),
        ).join("");
      const originalBytes = b64(src().data.split(",")[1]);
      const hash = hex(await crypto.subtle.digest("SHA-256", originalBytes));
      const decoded = await D.loadImg("data:image/png;base64," + encoded);
      const wanted = rawRender(1000, true).edited;
      const actual = D.resized(decoded, 1000),
        w = actual.width,
        h = actual.height;
      const a = D.ctx(actual).getImageData(0, 0, w, h).data;
      const b = D.ctx(wanted).getImageData(0, 0, w, h).data;
      let max = 0;
      for (let i = 0; i < a.length; i++)
        max = Math.max(max, Math.abs(a[i] - b[i]));
      const patch = D.create(16, 16);
      const p3 = patch.getContext("2d", { colorSpace: "display-p3" });
      if (p3.getContextAttributes().colorSpace !== "display-p3")
        throw Error("Display P3 canvas unavailable");
      p3.fillStyle = "color(display-p3 0.5 0.4 0.3)";
      p3.fillRect(0, 0, 16, 16);
      const p3File = await D.asset(
        patch.toDataURL("image/png"),
        "Display-P3.png",
      );
      const swatch = D.ctx(D.resized(p3File.img, 16)).getImageData(
        8,
        8,
        1,
        1,
      ).data;
      return {
        sha256: hash,
        pngMaxChannelError: max,
        dimensions: [w, h],
        p3ToSrgb: Array.from(swatch.slice(0, 3)),
      };
    }, png.toString("base64"));
    assert.equal(verify.pngMaxChannelError, 0);
    assert.deepEqual(verify.dimensions, [original.height, original.width]);
    assert.equal(verify.sha256, sourceHash);
    // D65 matrix from Display P3 linear primaries to sRGB with the sRGB transfer function.
    const linear = (c) => ((c + 0.055) / 1.055) ** 2.4;
    const input = [0.5, 0.4, 0.3].map(linear);
    const matrix = [
      [1.22494, -0.22494, 0],
      [-0.042057, 1.042057, 0],
      [-0.019638, -0.078636, 1.098274],
    ];
    const expected = matrix.map((row) =>
      Math.round(
        255 *
          (1.055 *
            row.reduce((sum, v, i) => sum + v * input[i], 0) ** (1 / 2.4) -
            0.055),
      ),
    );
    assert(expected.every((v, i) => Math.abs(v - verify.p3ToSrgb[i]) <= 2));
    evidenceLog.fileFidelity = {
      ...info,
      ...verify,
      p3Expected: expected,
      pngChunks: chunks,
      sourceContainsGps: true,
      exportedJpegContainsExif: false,
      jpegBytesAt98: high.length,
      jpegBytesAt80: low.length,
    };
  });
  await test("Aborted browser storage transaction preserves its previous value", async () => {
    const result = await page.evaluate(async () => {
      await shelf("fidelity-rollback", { state: "old" }, true);
      const put = IDBObjectStore.prototype.put;
      let rejected = false;
      IDBObjectStore.prototype.put = function (...args) {
        const req = put.apply(this, args);
        queueMicrotask(() => this.transaction.abort());
        return req;
      };
      try {
        await shelf("fidelity-rollback", { state: "interrupted" }, true);
      } catch {
        rejected = true;
      } finally {
        IDBObjectStore.prototype.put = put;
      }
      return { rejected, stored: await shelf("fidelity-rollback") };
    });
    assert.deepEqual(result, { rejected: true, stored: { state: "old" } });
    evidenceLog.saveInterruption = {
      ...result,
      method: "Abort a real transaction in the isolated browser test profile.",
    };
  });
  await test("Injected storage quota failure preserves the document and its downloadable copy", async () => {
    const before = await page.evaluate(() => {
      window.fidelityNormalOpen = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function () {
        throw new DOMException("本次测试存储配额不足", "QuotaExceededError");
      };
      return E.book.id;
    });
    try {
      const event = page.waitForEvent("download");
      await action("save");
      await button("保存项目副本").click();
      const copy = JSON.parse(
        await fs.readFile(await (await event).path(), "utf8"),
      );
      await page.waitForFunction(() =>
        document
          .getElementById("eventText")
          .textContent.includes("当前编辑仍保留"),
      );
      const id = await page.evaluate(() => E.book.id);
      assert.equal(id, before);
      assert(copy.assets.length > 0);
      evidenceLog.storageQuota = {
        sameDocument: id === before,
        projectCopyHasSource: !!copy.assets.length,
        method:
          "Injected QuotaExceededError at IndexedDB.open; the OS disk was not filled.",
      };
    } finally {
      await page.evaluate(() => {
        IDBFactory.prototype.open = window.fidelityNormalOpen;
        delete window.fidelityNormalOpen;
      });
    }
  });
}
