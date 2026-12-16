// Run against the one registered instance only after the local FLUX installation is complete.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import {privateOutput} from "./private-output.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const [registry, destination, source, ...references] = process.argv.slice(2);
assert.ok(
  registry && destination,
  "Supply the deployment JSON and a new evidence directory.",
);
const { app, running } = JSON.parse(await readFile(registry, "utf8"));
assert.equal(running.length, 1);
const instance = running[0];
assert.equal(instance.app_id, app);
assert.equal(new URL(instance.url).hostname, "127.0.0.1");
assert.ok(!source || references.length === 2, "A local photo requires two local references.");
const outDir = source ? await privateOutput(destination) : destination;
if (!source) await mkdir(outDir, { recursive: false });
const seed = 28107;
const prompt = source
  ? "保留人物脸型、肤质和姿势，将远处的环境变为清冷的蓝青色暮光，参考第一张的光线和第二张的色彩。"
  : "保留人物原有的脸型、皮肤纹理和花朵的位置，把背景改成清冷的蓝青色暮光，借用第二张参考的冷色，用第一张参考的柔和侧光照亮肩膀。";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = {
  surface: "Isolated Chromium displaying the registered WorkSwarm service",
  instance,
  prompt,
  seed,
  accepted: false,
  pageErrors: [],
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await ctx.newPage();
if (source) {
  await ctx.route(/^https?:/, route =>
    new URL(route.request().url()).origin === new URL(instance.url).origin
      ? route.continue() : route.abort());
}
page.on("pageerror", (e) => report.pageErrors.push(e.message));
const shot = (name) => page.screenshot({ path: join(outDir, name + ".png") });
const pathIs = (r, path) => new URL(r.url()).pathname === path;
const pngBytes = (data) => Buffer.from(data.split(",")[1], "base64");

async function exportPng(label) {
  await page.locator('[data-action="export"]').click();
  await page.locator("dialog select").first().selectOption("png");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存图像" }).click();
  const file = join(outDir, label + ".png");
  await (await download).saveAs(file);
  const bytes = await readFile(file);
  return {
    file,
    sha256: hash(bytes),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

// Decode the exported files in a blank page. The editor and renderer supply no comparison data.
async function pixelStatistics(exports, allFaceBoxes) {
  const decoded = await ctx.newPage();
  try {
    const images = [];
    for (const entry of exports) {
      images.push((await readFile(entry.file)).toString("base64"));
    }
    return await decoded.evaluate(
      async ({ images, boxes }) => {
        const buffers = [];
        const proofs = [];
        let w, h;
        for (const image of images) {
          const blob = await (
            await fetch("data:image/png;base64," + image)
          ).blob();
          const bitmap = await createImageBitmap(blob);
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          w ??= bitmap.width;
          h ??= bitmap.height;
          if (w !== bitmap.width || h !== bitmap.height)
            throw Error("Inconsistent PNG dimensions");
          const c = canvas.getContext("2d", { willReadFrequently: true });
          c.drawImage(bitmap, 0, 0);
          bitmap.close();
          if (proofs.length < 2) proofs.push(canvas);
          buffers.push(c.getImageData(0, 0, w, h).data);
        }
        const summarize = (a, b) => {
          const groups = Object.fromEntries(
            ["all", "faceInterior", "distant"].map((key) => [
              key,
              { n: 0, delta: 0, changed: 0, max: 0 },
            ]),
          );
          for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4,
                nx = (x + 0.5) / w,
                ny = (y + 0.5) / h;
              const diff = [0, 1, 2].map((k) =>
                Math.abs(buffers[a][i + k] - buffers[b][i + k]),
              );
              const delta = diff[0] + diff[1] + diff[2],
                max = Math.max(...diff);
              const face = boxes.some(
                (r) =>
                  ((nx - r.x - r.w * 0.5) / (r.w * 0.16)) ** 2 +
                    ((ny - r.y - r.h * 0.5) / (r.h * 0.16)) ** 2 <=
                  1,
              );
              const distant = boxes.every(
                (r) =>
                  nx < r.x - r.w * 0.75 ||
                  nx > r.x + r.w * 1.75 ||
                  ny < r.y - r.h * 0.75 ||
                  ny > r.y + r.h * 1.75,
              );
              for (const group of [
                groups.all,
                face ? groups.faceInterior : distant ? groups.distant : null,
              ])
                if (group) {
                  group.n++;
                  group.changed += Number(max > 0);
                  group.delta += delta;
                  group.max = Math.max(group.max, max);
                }
            }
          return Object.fromEntries(
            Object.entries(groups).map(([key, v]) => [
              key,
              {
                pixels: v.n,
                changed: v.changed,
                meanRGBDelta: v.n ? v.delta / (3 * v.n) : null,
                maxChannelDelta: v.max,
              },
            ]),
          );
        };
        const panelWidth = Math.min(680,w), panelHeight = Math.round(panelWidth*h/w);
        const margin=18, gutter=12, heading=72, footer=15;
        const sheet=document.createElement("canvas");
        sheet.width=margin*2+panelWidth*2+gutter;
        sheet.height=heading+panelHeight+footer;
        const g=sheet.getContext("2d");
        g.fillStyle="#fbf6f2";
        g.fillRect(0,0,sheet.width,sheet.height);
        g.fillStyle="#402e42";
        g.font='600 22px "PingFang SC", system-ui';
        g.fillText("绒光修图 · 本机生成对照",margin,30);
        g.font='14px "PingFang SC", system-ui';
        g.fillStyle="#654e5f";
        g.fillText("编辑前 · 导出原片",margin,59);
        g.fillText("编辑后 · FLUX.2 Klein · 人物保护开启",margin+panelWidth+gutter,59);
        g.imageSmoothingEnabled=true;
        g.imageSmoothingQuality="high";
        proofs.forEach((photo,i)=>g.drawImage(photo,margin+i*(panelWidth+gutter),heading,panelWidth,panelHeight));
        return {
          stats: {
            beforeToAccepted: summarize(0, 1),
            beforeToHalf: summarize(0, 2),
            beforeToRestored: summarize(0, 3),
          },
          comparison:sheet.toDataURL("image/png"),
        };
      },
      { images, boxes: allFaceBoxes },
    );
  } finally {
    await decoded.close();
  }
}

try {
  await page.goto(instance.url);
  if (source) {
    await page.waitForFunction(() => E.book?.source && E.analysis.method);
    const previous = await page.evaluate(() => E.book.source);
    await page.locator("#sourceInput").setInputFiles(source);
    await page.waitForFunction(old => E.book.source !== old && E.analysis.faces?.length, previous);
    const priorRequest = await page.evaluate(() => E.lastReceipt?.requestId);
    await page.locator("#refInput").setInputFiles(references);
    await page.waitForFunction(old => E.book.state.refs.length === 2 &&
      E.lastReceipt?.requestId && E.lastReceipt.requestId !== old && E.draft, priorRequest,
      {timeout: 60000});
  }
  // Import inference can be superseded as soon as source landmarks arrive.
  // Read the receipt the editor actually accepted after that cancellation.
  await page.waitForFunction(() => E.analysis.faces?.length && E.lastReceipt?.requestId,
    null, { timeout: 50000 });
  const boxes = await page.evaluate(() => E.analysis.faces.map((f) => f.bbox));
  assert.ok(
    boxes.length,
    "The test portrait needs an actual face measurement.",
  );
  report.faceBoxes = boxes;
  const initialRole = await page.evaluate(() => E.lastReceipt);
  assert.ok(initialRole.sessionId && initialRole.requestId);
  report.portraitReceipt = {
    session: initialRole.sessionId,
    request: initialRole.requestId,
    choice: initialRole.choice,
  };
  // Keep generation's committed result independent of a temporary AI preview.
  await page.getByRole("button", { name: "略过", exact: true }).click();
  await page.locator('[data-action="prefs"]').click();
  await page.getByRole("checkbox", { name: /安静模式/ }).check();
  await page
    .locator("dialog")
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  report.before = await exportPng("01-source");

  await page.getByRole("tab", { name: "生成", exact: true }).click();
  const status = page.waitForResponse((r) =>
    pathIs(r, "/api/generator/status"),
  );
  await page.getByRole("button", { name: "打开生成工作区" }).click();
  report.availability = await (await status).json();
  assert.equal(
    report.availability.fluxAvailable,
    true,
    "The installed editor must verify actual FLUX availability.",
  );
  const dialog = page.locator("dialog");
  await dialog.getByLabel("生成方式").selectOption("flux");
  await dialog.getByText("FLUX.2 Klein 已就绪", { exact: false }).waitFor();
  await dialog.locator("textarea").fill(prompt);
  await dialog.getByLabel("风格方向").selectOption("cool");
  await dialog.getByLabel("随机种子").fill(String(seed));
  assert.ok(
    await dialog
      .getByRole("checkbox", { name: "保护原片面部轮廓与纹理" })
      .isChecked(),
  );
  report.protectionScope = await dialog.getByLabel("人物保护范围").inputValue();
  assert.equal(report.protectionScope, "subject");
  await shot("02-flux-instructions");
  const request = page.waitForRequest((req) =>
    pathIs(req, "/api/generator/edit"),
  );
  const result = page.waitForResponse((r) => pathIs(r, "/api/generator/edit"), {
    timeout: 625000,
  });
  const started = performance.now();
  await dialog.getByRole("button", { name: "生成独立图层" }).click();
  const transmitted = (await request).postDataJSON();
  assert.equal(transmitted.engine, "flux");
  assert.equal(transmitted.prompt, prompt);
  assert.equal(transmitted.references.length, 2);
  assert.equal(transmitted.seed, seed);
  report.modelInputs = {
    source: hash(pngBytes(transmitted.source)),
    references: transmitted.references.map((s) => hash(pngBytes(s))),
    weights: transmitted.referenceWeights,
  };
  // Editing while the model runs creates a pending sibling. Adopt it explicitly from the public versions UI.
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("tab", { name: "调色", exact: true }).click();
  const exposure = page.getByRole("slider", { name: "曝光", exact: true });
  const initialExposure = await exposure.inputValue();
  await exposure.press("ArrowRight");
  await exposure.press("ArrowLeft");
  assert.equal(await exposure.inputValue(), initialExposure);
  const response = await result;
  const output = await response.json();
  report.httpStatus = response.status();
  report.roundTripSeconds = (performance.now() - started) / 1000;
  if (!response.ok()) throw Error(output.error || "FLUX response failed");
  const { image, ...receipt } = output;
  report.engineReceipt = receipt;
  assert.equal(receipt.generated, true);
  assert.equal(receipt.instructionConditioning, true);
  assert.equal(receipt.seedUsed, true);
  assert.equal(receipt.stepBudget, 4);
  assert.ok(receipt.observedSteps >= 1 && receipt.observedSteps <= receipt.stepBudget);
  assert.equal(receipt.seed, seed);
  assert.equal(receipt.referenceCount, 2);
  assert.match(receipt.model, /FLUX/i);
  assert.equal(hash(pngBytes(image)), receipt.sha256);
  await writeFile(join(outDir, "03-model-pixels.png"), pngBytes(image));
  await page
    .getByText("生成完成，已存入新版本，当前编辑保留。", { exact: true })
    .first()
    .waitFor({ timeout: 12000 });
  await page.locator('#editRegister [data-action="versions"]').click();
  const sibling = dialog.getByRole("button", {
    name: "后台生成 · 种子 " + seed,
    exact: true,
  });
  await sibling.waitFor();
  await shot("04-available-sibling");
  await sibling.click();
  report.accepted = true;
  await page.getByRole("tab", { name: "生成", exact: true }).click();
  const opacity = page.getByRole("slider", {
    name: "生成图层不透明度",
    exact: true,
  });
  assert.equal(await opacity.inputValue(), "100");
  report.full = await exportPng("05-accepted");
  await shot("06-accepted-editor");
  const bounds = await opacity.boundingBox();
  assert.ok(bounds);
  await opacity.click({
    position: {
      x: Math.floor(bounds.width / 2),
      y: Math.floor(bounds.height / 2),
    },
  });
  report.opacity = Number(await opacity.inputValue());
  assert.ok(report.opacity >= 40 && report.opacity <= 60);
  report.half = await exportPng("07-reduced-opacity");
  await shot("08-adjusted-editor");
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  report.undoOpacity = await exportPng("09-undo-opacity");
  assert.equal(report.undoOpacity.sha256, report.full.sha256);
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  report.restored = await exportPng("10-restored");
  assert.equal(report.before.sha256, report.restored.sha256);
  const checked = await pixelStatistics(
    [report.before, report.full, report.half, report.restored],
    boxes,
  );
  report.stats=checked.stats;
  const comparisonFile=join(outDir,"before-after.png");
  const comparison=pngBytes(checked.comparison);
  await writeFile(comparisonFile,comparison);
  report.comparison={file:comparisonFile,sha256:hash(comparison),sources:[report.before.sha256,report.full.sha256]};
  const full = report.stats.beforeToAccepted,
    half = report.stats.beforeToHalf;
  assert.ok(full.faceInterior.pixels >= 100 && full.distant.pixels >= 1000);
  assert.ok(full.distant.meanRGBDelta > 1);
  assert.ok(full.faceInterior.meanRGBDelta < full.distant.meanRGBDelta * 0.25);
  assert.ok(
    half.distant.meanRGBDelta > 0 &&
      half.distant.meanRGBDelta < full.distant.meanRGBDelta,
  );
  assert.equal(report.stats.beforeToRestored.all.changed, 0);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
  console.log(
    JSON.stringify({
      model: receipt.model,
      elapsed: receipt.elapsedSeconds,
      accepted: report.full.sha256,
      opacity: report.opacity,
      restored: report.restored.sha256,
      stats: report.stats,
    }),
  );
} catch (error) {
  report.error = String(error);
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await writeFile(
    join(outDir, "registered-flux.json"),
    JSON.stringify(report, null, 2),
  );
  await browser.close();
}
