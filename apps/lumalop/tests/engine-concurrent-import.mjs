import assert from "node:assert/strict";

export async function coldImportWhileGenerating({ browser, url, evidenceLog }) {
  const isolated = await browser.newContext({
    viewport: { width: 1100, height: 720 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  try {
    const page = await isolated.newPage();
    await page.goto(url);
    await page.waitForFunction(
      () => typeof E !== "undefined" && src()?.img && E.analysis.faces?.length,
    );
    await page.evaluate(async () => {
      const c = D.create(4000, 3000);
      D.ctx(c).drawImage(src().img, 0, 0, c.width, c.height);
      const jpeg = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.92));
      window.qaLargePhoto = new File([jpeg], "首次导入-12MP.jpg", {
        type: "image/jpeg",
      });
    });
    await page.getByRole("tab", { name: "生成" }).click();
    await page
      .getByRole("button", { name: "打开生成工作区", exact: true })
      .click();
    const start = page.getByRole("button", {
      name: "生成独立图层",
      exact: true,
    });
    const sending = page.waitForRequest((r) =>
      r.url().endsWith("/api/generator/edit"),
    );
    let receivedAt = null;
    const reply = page
      .waitForResponse((r) => r.url().endsWith("/api/generator/edit"), {
        timeout: 45000,
      })
      .then((r) => {
        receivedAt = performance.now();
        return r;
      });
    await start.click();
    const request = await sending,
      posted = request.postDataJSON();
    await page.keyboard.press("Escape");
    const opening = performance.now();
    const first = await page.evaluate(async () => {
      const t = performance.now(),
        file = window.qaLargePhoto;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.getElementById("sourceInput");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      while (src()?.name !== file.name)
        await new Promise((ok) => requestAnimationFrame(ok));
      await new Promise((ok) =>
        requestAnimationFrame(() => requestAnimationFrame(ok)),
      );
      const renderedAt = performance.now();
      const w = document.getElementById("preview").width,
        h = document.getElementById("preview").height;
      const before = D.ctx(document.getElementById("before")).getImageData(
        0,
        0,
        w,
        h,
      ).data;
      const after = D.ctx(document.getElementById("preview")).getImageData(
        0,
        0,
        w,
        h,
      ).data;
      let max = 0;
      for (let i = 0; i < before.length; i++)
        max = Math.max(max, Math.abs(before[i] - after[i]));
      while (!E.analysis.method)
        await new Promise((ok) => requestAnimationFrame(ok));
      return {
        firstFrameMs: Math.round(renderedAt - t),
        analysisReadyMs: Math.round(performance.now() - t),
        firstFrameMaxDifference: max,
        width: src().img.naturalWidth,
        height: src().img.naturalHeight,
        firstRenderedPixels: [w, h],
      };
    });
    const response = await reply;
    assert.equal(response.status(), 200);
    const result = await response.json();
    await page.waitForFunction(
      () => typeof genRun !== "undefined" && genRun === null,
    );
    assert(
      posted.strength > 0 &&
        !!result.image &&
        result.sha256 &&
        receivedAt > opening,
    );
    assert(
      first.firstFrameMaxDifference === 0 &&
        first.width === 4000 &&
        first.height === 3000,
    );
    const stale = await page.evaluate(() => ({
      newPhoto: src().name,
      generatedLayer: E.book.state.gen,
      versions: E.book.versions.length,
    }));
    assert(!stale.generatedLayer && !stale.versions);
    evidenceLog.coldImportDuringGeneration = {
      ...first,
      ...stale,
      overlappedMs: Math.round(receivedAt - opening),
      engine: result.model,
      strength: posted.strength,
      priorImageReceipt: result.sha256,
      method:
        "Fresh browser profile and first 12MP import while a real nonzero fast neural job from its previous demo document was running. Frame and Vision readiness are measured separately.",
    };
  } finally {
    await isolated.close();
  }
}
