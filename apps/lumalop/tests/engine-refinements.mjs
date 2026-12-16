import assert from "node:assert/strict";
import { generateDemo } from "./local-generation.mjs";
import path from "node:path";

export async function checkRoleRetry(page, event, trigger) {
  const snapshot = () => page.evaluate(() => ({
    state: JSON.stringify(E.book.state),
    revision: E.book.revision,
    receipt: E.lastReceipt ?? null,
  }));
  const before = await snapshot();
  const replies = [];
  for (let i = 0; i < 2; i++) {
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/api/assist") && r.request().method() === "POST",
      { timeout: 16000 },
    );
    if (i === 0) await trigger();
    else await page.getByRole("button", { name: "重试", exact: true }).click();
    const result = await response;
    const req = result.request().postDataJSON();
    assert(result.status() >= 400);
    assert.equal(req.event, event);
    await page.getByRole("button", { name: "重试", exact: true }).waitFor();
    assert.deepEqual(await snapshot(), before);
    replies.push({
      status: result.status(), event: req.event, revision: req.revision,
      documentId: req.documentId, candidates: req.candidates.map((option) => option.id),
    });
  }
  assert.deepEqual(replies[0], replies[1]);
  return { replies, roleReceiptPreserved: true, documentPreserved: true };
}

export async function checkRefinements({
  page,
  test,
  importPhoto,
  fixtures,
  payload,
  action,
  button,
  evidenceLog,
}) {
  const portrait = path.join(payload, "assets/flower-portrait.jpg");
  const { raw: generated, receipt } = await generateDemo(page, "fast");
  evidenceLog.generatedSample = receipt;
  await test("Brush, crop, comparison, style and generated-layer candidates each change visible photo pixels", async () => {
    async function measure(event) {
      return page.evaluate((event) => {
        const context = LumaAI.context(event);
        const evidence = new Set(context.evidence.map((fact) => fact.id));
        const frame = (withDraft) => {
          const c = rawRender(240, withDraft).edited;
          return D.ctx(c).getImageData(0, 0, c.width, c.height).data;
        };
        const base = frame(false);
        const previous = E.draft;
        const options = [];
        try {
          for (const candidate of context.candidates) {
            E.draft = candidate;
            const preview = frame(true);
            let changed = 0;
            let largest = 0;
            for (let i = 0; i < preview.length; i += 4) {
              const diff = Math.max(
                Math.abs(preview[i] - base[i]),
                Math.abs(preview[i + 1] - base[i + 1]),
                Math.abs(preview[i + 2] - base[i + 2]),
              );
              if (diff > 1) changed++;
              largest = Math.max(diff, largest);
            }
            options.push({
              id: candidate.id,
              changed,
              largest,
              evidence: candidate.evidence,
              grounded: candidate.evidence.every((id) => evidence.has(id)),
              edits: candidate.edits,
            });
          }
        } finally {
          E.draft = previous;
        }
        return { event, size: base.length / 4, options };
      }, event);
    }
    await importPhoto(portrait);
    await page.evaluate(() => {
      E.book.state.strokes.push({
        kind: "protect", pts: [[0.5, 0.45]], r: 0.12, feather: 60, erase: false,
      });
    });
    const cases = [await measure("brush")];
    await page.evaluate(() => {
      E.book.state.crop = "vertical";
    });
    cases.push(await measure("crop"), await measure("compare"));
    await page.locator(".look").filter({ hasText: "清冷蓝调" }).click();
    cases.push(await measure("style"));
    await page.evaluate(async (base64) => {
      const result = await D.asset("data:image/png;base64," + base64, "本机生成验证样片");
      E.book.state.gen = E.book.put(result);
      E.book.state.genOpacity = 75;
    }, generated.toString("base64"));
    cases.push(await measure("generation"));
    evidenceLog.contextPreviews = cases;
    let roleRequests = 0;
    const countRole = (request) => {
      if (new URL(request.url()).pathname === "/api/assist") roleRequests++;
    };
    page.on("request", countRole);
    const covered = await page.evaluate(async () => {
      const saved = E.book.state.strokes;
      const wasQuiet = E.quiet;
      try {
        E.book.state.strokes = Array.from({ length: 11 }, (_, index) => ({
          kind: "protect", pts: [[0, index / 10], [1, index / 10]],
          r: 0.12, feather: 0, erase: false,
        }));
        const mask = getRegionMask(190, 190);
        const data = D.ctx(mask).getImageData(0, 0, 190, 190).data;
        let clear = 0;
        for (let i = 3; i < data.length; i += 4) clear += data[i] !== 255;
        const offered = LumaAI.context("brush").candidates.map((c) => c.id);
        const receipt = E.lastReceipt;
        E.quiet = true;
        LumaAI.schedule("mask");
        const quietStatus = document.getElementById("aiStatus").textContent;
        LumaAI.schedule("mask", true);
        const limit = performance.now() + 3000;
        while (
          !document.getElementById("aiStatus").textContent.includes("已核对预览像素") &&
          performance.now() < limit
        ) await new Promise((ok) => setTimeout(ok, 30));
        return {
          partiallyCoveredPixels: clear,
          offered,
          quietStatus,
          checkedStatus: document.getElementById("aiStatus").textContent,
          receiptPreserved: receipt === E.lastReceipt,
        };
      } finally {
        E.book.state.strokes = saved;
        E.quiet = wasQuiet;
      }
    });
    page.off("request", countRole);
    evidenceLog.allPixelsProtected = { ...covered, roleRequests };
    assert.equal(covered.partiallyCoveredPixels, 0);
    assert.deepEqual(covered.offered, []);
    assert(covered.quietStatus.includes("安静模式"));
    assert.equal(covered.checkedStatus, "已核对预览像素");
    assert(covered.receiptPreserved && roleRequests === 0);
    for (const sample of cases) {
      assert(sample.options.length >= 2);
      assert.equal(new Set(sample.options.map((option) => option.id)).size, sample.options.length);
      for (const option of sample.options) {
        assert(option.grounded && option.evidence.length > 0, JSON.stringify(sample));
        assert(option.changed > 0 && option.largest > 1, JSON.stringify(sample));
      }
    }
  });
  await test("Reference complexion protection reduces cheek and skin changes in real review cases 6 and 12", async () => {
    const measurements = [];
    for (const name of ["higginbotham.jpg", "jemison.jpg"]) {
      await importPhoto(path.join(fixtures, name));
      const r = await page.evaluate(async () => {
        const [warm, cool] = window.reviewReferences;
        E.book.state.refs = [
          { id: E.book.put(warm), role: "light", weight: 100 },
          { id: E.book.put(cool), role: "color", weight: 100 },
        ];
        const candidate = LumaAI.context("reference").candidates.find(
          (v) => v.id === "match",
        );
        const base = D.resized(src().img, 430),
          w = base.width,
          h = base.height;
        const pixel = (c) => D.ctx(c).getImageData(0, 0, w, h).data;
        const original = pixel(base),
          face = E.analysis.faces[0];
        const m = pixel(LumaEngine.regionMask(face, "skin", w, h)),
          box = face.bbox;
        const results = {};
        for (const forceCpu of [false, true]) {
          function draw(params) {
            const dst = D.create(w, h);
            const { backend } = LumaEngine.renderTo(dst, base, params, {
              faces: E.analysis.faces,
              personMask: E.analysis.personMask,
              forceCpu,
            });
            return { backend, bytes: pixel(dst) };
          }
          const old = draw({ ...candidate.edits, gradeProtect: 0 }),
            updated = draw(candidate.edits);
          const acc = { skin: [0, 0, 0], cheek: [0, 0, 0], away: [0, 0, 0] };
          let maxFarDifference = 0;
          for (let i = 0; i < original.length; i += 4) {
            const x = ((i / 4) % w) / w,
              y = Math.floor(i / (4 * w)) / h;
            const xf = (x - box.x) / box.w,
              yf = (y - box.y) / box.h;
            const cmp = (arr) =>
              (Math.abs(arr[i] - original[i]) +
                Math.abs(arr[i + 1] - original[i + 1]) +
                Math.abs(arr[i + 2] - original[i + 2])) /
              3;
            const skin = m[i + 3] >= 248,
              cheek =
                skin &&
                yf > 0.46 &&
                yf < 0.8 &&
                ((xf > 0.15 && xf < 0.42) || (xf > 0.58 && xf < 0.85));
            const far = xf < -0.2 || xf > 1.2 || yf < -0.4 || yf > 1.3;
            for (const key of [
              ...(skin ? ["skin"] : []),
              ...(cheek ? ["cheek"] : []),
              ...(far ? ["away"] : []),
            ]) {
              acc[key][0]++;
              acc[key][1] += cmp(old.bytes);
              acc[key][2] += cmp(updated.bytes);
            }
            if (far)
              for (let k = 0; k < 3; k++)
                maxFarDifference = Math.max(
                  maxFarDifference,
                  Math.abs(old.bytes[i + k] - updated.bytes[i + k]),
                );
          }
          results[old.backend] = Object.fromEntries(
            Object.entries(acc).map(([key, [n, a, b]]) => [
              key,
              { n, before: +(a / n).toFixed(2), after: +(b / n).toFixed(2) },
            ]),
          );
          results[old.backend].maxFarDifference = maxFarDifference;
        }
        E.book.state.refs[0].role = "skin";
        const explicit = LumaAI.context("reference").candidates.find(
          (v) => v.id === "match",
        ).edits.gradeProtect;
        return {
          defaultGuard: candidate.edits.gradeProtect,
          explicitSkin: explicit ?? null,
          results,
        };
      });
      await page.getByRole("tab", { name: "人像" }).click();
      const dial = page.getByRole("slider", {
        name: "参考调色保留肤色",
        exact: true,
      });
      await dial.evaluate((el) => {
        el.value = "35";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      r.manualDial = await page.evaluate(
        () => E.book.state.params.gradeProtect,
      );
      measurements.push({ name, ...r });
    }
    evidenceLog.complexionProtection = measurements;
    for (const entry of measurements) {
      assert(
        entry.defaultGuard === 72 &&
          entry.explicitSkin === null &&
          entry.manualDial === 35,
      );
      for (const data of Object.values(entry.results)) {
        assert(data.cheek.n > 30 && data.skin.n > 100);
        assert(
          data.cheek.after < data.cheek.before * 0.65 &&
            data.skin.after < data.skin.before * 0.65,
          JSON.stringify(entry),
        );
        assert(data.maxFarDifference <= 1);
      }
    }
  });
  await test("Horizontal side light, feather falloff and measured recommendation evidence", async () => {
    await importPhoto(path.join(fixtures, "astronaut.png"));
    const result = await page.evaluate(() => {
      const a = src(),
        base = D.resized(a.img, 320),
        out = D.create(base.width, base.height),
        stats = {};
      for (const forceCpu of [true, false]) {
        const mode = LumaEngine.renderTo(
          out,
          base,
          { sideLight: 70 },
          { forceCpu },
        );
        const positive = D.measure(out).side;
        LumaEngine.renderTo(out, base, { sideLight: -70 }, { forceCpu });
        stats[mode.backend] = { positive, negative: D.measure(out).side };
      }
      const stroke = {
        r: 0.12,
        pts: [[0.5, 0.5]],
        erase: false,
        kind: "protect",
      };
      const edge = (feather) => {
        const mask = D.paint([{ ...stroke, feather }], "protect", 256, 256);
        const d = D.ctx(mask).getImageData(0, 0, 256, 256).data;
        let partial = 0,
          opaque = 0;
        for (let i = 3; i < d.length; i += 4) {
          partial += d[i] > 4 && d[i] < 251;
          opaque += d[i] >= 251;
        }
        return { partial, opaque };
      };
      E.book.state.strokes = [{ ...stroke, feather: 70 }];
      E.book.state.crop = "vertical";
      const val = (event, id) =>
        LumaAI.context(event).evidence.find((x) => x.id === id)?.value;
      const coverage = val("mask", "protectedArea"),
        crop = val("crop", "cropMargin");
      E.comparedMetrics = D.measure(base);
      E.book.state.params.exposure = 0.5;
      const delta = val("version", "versionL");
      return { stats, hard: edge(0), soft: edge(80), coverage, crop, delta };
    });
    assert(
      Object.values(result.stats).every((x) => x.positive > x.negative + 5),
    );
    assert(
      result.soft.partial > result.hard.partial * 2 &&
        result.coverage > 0 &&
        Number.isFinite(result.crop) &&
        result.delta > 0,
    );
    evidenceLog.refinementMeasurements = result;
    await action("versions");
    await button("记住此风格").click();
    await page.waitForFunction(() =>
      document.getElementById("eventText").textContent.includes("已保存风格"),
    );
    await page.keyboard.press("Escape");
    await importPhoto(path.join(fixtures, "schirra.jpg"));
    await action("versions");
    await button("套用已存风格").click();
    await page.waitForFunction(() =>
      document.getElementById("eventText").textContent.includes("复用风格"),
    );
    const adapted = await page.evaluate(() => ({
      exposure: E.book.state.params.exposure,
      strokes: E.book.state.strokes,
    }));
    assert(
      Number.isFinite(adapted.exposure) &&
        adapted.exposure !== 0.5 &&
        !adapted.strokes.length,
    );
    evidenceLog.reusedLook = { savedExposure: 0.5, ...adapted };
  });
  await test("Reopened generated sibling preserves cheek pixels before Vision returns", async () => {
    await importPhoto(portrait);
    const record = await page.evaluate(async (data) => {
      const g = await D.asset(
        "data:image/png;base64," + data,
        "测试使用的真实本机生成图",
      );
      const s = E.book.state;
      s.gen = E.book.put(g);
      s.genOpacity = 100;
      s.genProtectIdentity = true;
      s.genFaceRegions = E.analysis.faces.map((f) => ({
        bbox: { ...f.bbox },
        points: { faceContour: D.copy(f.points.faceContour) },
      }));
      E.book.version("生成 · 保护面部");
      return E.book.serialize();
    }, generated.toString("base64"));
    let releaseVision;
    const pending = new Promise((ok) => (releaseVision = ok));
    await page.route("**/api/vision", async (route) => {
      await pending;
      await route.continue();
    });
    try {
      await page
        .locator("#projectInput")
        .setInputFiles({
          name: "真实生成版本.lumalop",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(record)),
        });
      await page.waitForFunction(
        () => !E.analysis.method && E.book.state.genFaceRegions?.length > 0,
      );
      const result = await page.evaluate(() => {
        const { edited, orig } = rawRender(512, false),
          w = orig.width,
          h = orig.height;
        const a = D.ctx(orig).getImageData(0, 0, w, h).data;
        const b = D.ctx(edited).getImageData(0, 0, w, h).data;
        const region = E.book.state.genFaceRegions[0];
        const m = D.ctx(
          LumaEngine.regionMask(region, "face", w, h),
        ).getImageData(0, 0, w, h).data;
        let protectedCount = 0,
          maxError = 0,
          changedOutside = 0;
        for (let i = 0; i < a.length; i += 4) {
          let d = Math.max(
            Math.abs(a[i] - b[i]),
            Math.abs(a[i + 1] - b[i + 1]),
            Math.abs(a[i + 2] - b[i + 2]),
          );
          if (m[i + 3] === 255) {
            protectedCount++;
            maxError = Math.max(maxError, d);
          } else if (!m[i + 3] && d > 2) changedOutside++;
        }
        const f = region.bbox,
          index =
            4 *
            (Math.floor((f.y + f.h * 0.65) * h) * w +
              Math.floor((f.x + f.w * 0.35) * w));
        return {
          faceSourcePixels: protectedCount,
          maxProtectedError: maxError,
          changedOutside,
          cheekOriginal: Array.from(a.slice(index, index + 3)),
          cheekRendered: Array.from(b.slice(index, index + 3)),
          liveFaceCount: E.analysis.faces.length,
          archivedFaceCount: E.book.state.genFaceRegions.length,
        };
      });
      assert(
        result.faceSourcePixels > 100 &&
          result.maxProtectedError === 0 &&
          result.changedOutside > 100 &&
          !result.liveFaceCount,
      );
      assert.deepEqual(result.cheekOriginal, result.cheekRendered);
      evidenceLog.generatedSiblingReopen = result;
    } finally {
      releaseVision();
      await page.unroute("**/api/vision");
    }
  });
}
