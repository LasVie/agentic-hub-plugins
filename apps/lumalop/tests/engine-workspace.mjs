/* Browser QA drives public UI controls. The isolated server has local image
   generators but no WorkSwarm assistant route. */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { blindCase, saveBlindReview } from "./engine-blind-review.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_PACKAGE ||
    "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package",
);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const payload = process.env.LUMALOP_PAYLOAD || path.join(root, "lumalop");
const outputRoot = path.join(root, "test-packages");
await fs.mkdir(outputRoot, {recursive:true});
const evidence = process.env.LUMALOP_EVIDENCE || await fs.mkdtemp(path.join(outputRoot,"browser-")),
  fixtures = path.join(root, "tests/fixtures");
if (process.env.LUMALOP_EVIDENCE) await fs.mkdir(evidence);
console.log("Browser check output", evidence);
const python =
  "import sys;sys.dont_write_bytecode=True;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'browser-test'},'local-test');print(s.server_port,flush=True);s.serve_forever()";
const server = spawn(
  process.env.PYTHON || "python3",
  ["-B", "-c", python, path.join(payload, "scripts")],
  {
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
server.stderr.on("data", (e) => process.stderr.write(e));
const port = (await once(server.stdout, "data"))[0].toString().trim(),
  url = "http://127.0.0.1:" + port;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_BIN ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: [
    "--disable-background-networking",
    "--disable-component-update",
    "--enable-unsafe-swiftshader",
  ],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 820 },
  deviceScaleFactor: 1,
  acceptDownloads: true,
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
const evidenceLog = {
  mode: "isolated Chrome + actual shipped server and native Vision, no AI route",
  samples: [],
  controls: [],
  layouts: [],
  failures: [],
  errors: [],
};
if (process.env.LUMALOP_RELEASE_ZIP) {
  const release=await fs.readFile(process.env.LUMALOP_RELEASE_ZIP);
  evidenceLog.release={name:path.basename(process.env.LUMALOP_RELEASE_ZIP),sha256:createHash("sha256").update(release).digest("hex"),bytes:release.length};
}
evidenceLog.testedFiles = Object.fromEntries(
  await Promise.all(
    [
      "index.html",
      "engine.js",
      "studio.js",
      "studio.css",
      "assistant.js",
      "tools-ui.js",
      "vision/native.py",
      "scripts/app_server.py",
      "document.js",
    ].map(async (name) => [
      name,
      createHash("sha256")
        .update(await fs.readFile(path.join(payload, name)))
        .digest("hex"),
    ]),
  ),
);
page.on("pageerror", (e) => evidenceLog.errors.push(String(e)));
await page.route("**/*", (r) => {
  const u = new URL(r.request().url());
  if (["http:", "https:"].includes(u.protocol) && u.origin !== url) {
    evidenceLog.errors.push("External request host: " + u.hostname);
    return r.abort();
  }
  return r.continue();
});
const action = (id) =>
  page
    .locator('[data-action="' + id + '"]')
    .first()
    .click();
const button = (text) => page.getByRole("button", { name: text, exact: true });
const take = async (name) => {
  await page.screenshot({ path: path.join(evidence, name + ".png") });
};
async function renderReady() {
  await page.evaluate(
    () =>
      new Promise((ok) =>
        requestAnimationFrame(() => requestAnimationFrame(ok)),
      ),
  );
}
async function importPhoto(file) {
  const oldId = await page.evaluate(() => E.book.id);
  await page.locator("#sourceInput").setInputFiles([]);
  await page.locator("#sourceInput").setInputFiles(file);
  await page.waitForFunction(
    ([name, old]) =>
      E.book.id !== old && src()?.name === name && !!E.analysis.method,
    [path.basename(file), oldId],
  );
  await renderReady();
}
async function layout(name, width, height) {
  await page.setViewportSize({ width, height });
  await renderReady();
  const current = await page.evaluate(() => {
    const box = (id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const card = document
        .querySelector("#assistantCard")
        .getBoundingClientRect(),
      cta = document.querySelector(".companion-cta").getBoundingClientRect();
    return {
      viewport: [innerWidth, innerHeight],
      body: [
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight,
      ],
      canvas: box("stage"),
      panels: box("inspector"),
      assistantCTAclippedPx: Math.max(0, Math.round(cta.bottom - card.bottom)),
    };
  });
  evidenceLog.layouts.push({ name, ...current });
  if (current.body[0] > width + 1)
    evidenceLog.failures.push({
      label: name,
      error: "Horizontal overflow " + current.body[0] + "px at " + width + "px",
    });
  await take(name);
}
async function range(label, value) {
  await page
    .getByRole("slider", { name: label, exact: true })
    .evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
  await renderReady();
}
async function test(label, fn) {
  try {
    await fn();
    evidenceLog.controls.push(label);
  } catch (e) {
    const state = await page.evaluate(() => ({
      src: src()?.name,
      method: E.analysis.method,
      faces: E.analysis.faces.length,
      refs: E.book.state.refs.length,
      mode: E.brushMode,
      swatches: E.book.state.swatches?.length,
      tab: E.tab,
      event: document.querySelector("#eventText").textContent,
    }));
    evidenceLog.failures.push({ label, error: e.stack.slice(0, 850), state });
    console.error(label + ": " + e.stack.slice(0, 600), state);
    if (await page.locator("dialog[open]").count())
      await page.keyboard.press("Escape");
  }
}
const montage = [],
  blind = [];
try {
  await page.goto(url);
  await page.waitForFunction(
    () => window.lumaControls && src() && !!E.analysis.method,
  );
  await page.locator("#intro").waitFor({state:"hidden"});
  await layout("workspace-normal", 1280, 820);
  await layout("workspace-expanded", 1720, 980);
  await layout("workspace-narrow", 390, 844);
  await page.locator("#mobileTools").click();
  await renderReady();
  await take("workspace-narrow-tools");
  await page.locator("#inspector [data-action=togglepanel]").click();
  await layout("workspace-laptop", 1100, 720);
  await page.setViewportSize({ width: 1280, height: 820 });
  await test("Empty workspace and keyboard/reduced motion", async () => {
    await action("openproject");
    await button("新建空白工作台").click();
    await page.locator("#stageEmpty").waitFor({ state: "visible" });
    await take("workspace-empty");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#stageEmpty [data-action=demo]").click();
    await page.waitForFunction(() => !!src() && !!E.analysis.method);
    assert(
      await page.evaluate(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
    );
    const a11y = await page.evaluate(() => ({
      trace: getComputedStyle(document.getElementById("analysisTrace")).display,
      duration: getComputedStyle(document.querySelector("#assistantCard .animal-body"))
        .animationDuration,
    }));
    assert.equal(a11y.trace, "none");
    await page.locator("#zoom").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => E.zoom);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !E.zoom);
    await page.locator("#zoom").focus();
    await page.keyboard.press("Tab");
    a11y.nextFocus = await page.evaluate(
      () =>
        document.activeElement.getAttribute("aria-label") ||
        document.activeElement.textContent.trim() ||
        document.activeElement.title,
    );
    assert(a11y.nextFocus);
    evidenceLog.accessibility = a11y;
  });
  const names = JSON.parse(
    await fs.readFile(path.join(fixtures, "nasa-photos.json"), "utf8"),
  ).map((x) => x.file);
  names.unshift("astronaut.png");
  const styles = [
    "清冷蓝调",
    "胶片午后",
    "韩系淡妆",
    "奶油柔光",
    "自然原生",
    "CCD 直闪",
  ];
  for (const [i, name] of names.entries()) {
    await importPhoto(path.join(fixtures, name));
    blind.push({ name, variants: await blindCase(page, name) });
    const style = styles[i % styles.length];
    await page.locator(".look").filter({ hasText: style }).click();
    await renderReady();
    const measurement = await page.evaluate(() => {
      const original = document.getElementById("before"),
        edited = document.getElementById("preview"),
        w = original.width,
        h = original.height;
      const o = original.getContext("2d").getImageData(0, 0, w, h).data,
        e = edited.getContext("2d").getImageData(0, 0, w, h).data;
      let changed = 0,
        delta = 0;
      for (let i = 0; i < o.length; i += 4) {
        const d =
          Math.abs(o[i] - e[i]) +
          Math.abs(o[i + 1] - e[i + 1]) +
          Math.abs(o[i + 2] - e[i + 2]);
        changed += d > 3;
        delta += d;
      }
      const pair = D.create(288, 152),
        g = D.ctx(pair);
      g.fillStyle = "#f8f4f3";
      g.fillRect(0, 0, pair.width, pair.height);
      [original, edited].forEach((im, j) => {
        const scale = Math.min(139 / im.width, 145 / im.height);
        g.drawImage(
          im,
          144 * j + (144 - im.width * scale) / 2,
          (152 - im.height * scale) / 2,
          im.width * scale,
          im.height * scale,
        );
      });
      return {
        dimensions: [w, h],
        faces: E.analysis.faces.length,
        matte: !!E.analysis.personMask,
        changed,
        meanRGBDelta: +(delta / (w * h * 3)).toFixed(2),
        pair: pair.toDataURL("image/jpeg", 0.9),
      };
    });
    montage.push([name, style, measurement.pair]);
    delete measurement.pair;
    evidenceLog.samples.push({ name, style, ...measurement });
    if (!measurement.changed)
      evidenceLog.failures.push({
        label: "Aesthetic sample",
        name,
        style,
        error: "unchanged pixels",
      });
    console.log("Photo", name, style, measurement.faces, measurement.changed);
  }
  const montageUrl = await page.evaluate(async (list) => {
    const cols = 3,
      h = Math.ceil(list.length / cols) * 182,
      c = D.create(292 * cols, h),
      g = D.ctx(c);
    g.fillStyle = "#faf7f5";
    g.fillRect(0, 0, c.width, c.height);
    for (const [i, [name, style, uri]] of list.entries()) {
      const im = await D.loadImg(uri),
        x = (i % cols) * 292,
        y = Math.floor(i / cols) * 182;
      g.drawImage(im, x, y);
      g.font = "13px sans-serif";
      g.fillStyle = "#372e3e";
      g.fillText(name + "  原片 / " + style, x + 6, y + 168);
    }
    return c.toDataURL("image/jpeg", 0.92);
  }, montage);
  await fs.writeFile(
    path.join(evidence, "photo-comparisons.jpg"),
    Buffer.from(montageUrl.split(",")[1], "base64"),
  );
  const reviewPath = path.join(evidence, "skin-protection");
  await fs.mkdir(reviewPath, { recursive: true });
  await saveBlindReview(reviewPath, blind, payload);
  await importPhoto(path.join(fixtures, "astronaut.png"));
  await test("Undo/redo and before/after", async () => {
    await range("曝光", 0.55);
    assert.equal(await page.evaluate(() => E.book.state.params.exposure), 0.55);
    await action("undo");
    assert.equal(
      await page.evaluate(() => E.book.state.params.exposure ?? 0),
      0,
    );
    await action("redo");
    assert.equal(await page.evaluate(() => E.book.state.params.exposure), 0.55);
    await action("compare");
    assert.equal(
      await page.locator("#compare").getAttribute("aria-pressed"),
      "true",
    );
    await page.getByRole("slider", { name: "前后对比分隔位置" }).fill("67");
    await action("compare");
  });
  await test("Reference roles, priority, weight and removal", async () => {
    await page
      .locator("#refInput")
      .setInputFiles([
        path.join(payload, "assets/afternoon.jpg"),
        path.join(payload, "assets/blue-hour.jpg"),
      ]);
    await page.waitForFunction(() => E.book.state.refs.length === 2);
    await page.locator(".ref-tile").last().click();
    await page.locator("#refWorkspace select").selectOption("color");
    await range("参考权重", 40);
    await page.locator("#refWorkspace").getByRole("button",{name:"前移",exact:true}).click();
    assert.deepEqual(
      await page.evaluate(() => [
        E.book.state.refs[0].role,
        E.book.state.refs[0].weight,
      ]),
      ["color", 40],
    );
    await page.locator(".ref-tile").last().click();
    await button("移除").click();
    assert.equal(await page.locator(".ref-tile").count(), 1);
  });
  await test("Landmark portrait edits and paint", async () => {
    await page.getByRole("tab", { name: "人像" }).click();
    await range("唇色", 65);
    assert.equal(await page.evaluate(() => E.book.state.params.lip), 65);
    await page.getByRole("tab", { name: "局部" }).click();
    await button("保护笔").click();
    const p = await page.locator("#overlay").boundingBox();
    await page.mouse.move(p.x + p.width * 0.38, p.y + p.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(p.x + p.width * 0.5, p.y + p.height * 0.32, {
      steps: 9,
    });
    await page.mouse.up();
    await page.waitForFunction(() => E.book.state.strokes.length === 1);
  });
  await test("Named version, crop, real export and project file round trip", async () => {
    await action("versions");
    await page.getByPlaceholder("输入版本名称").fill("核验蓝调");
    await button("保存当前版本").click();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "构图" }).click();
    await page.locator("#controls select").selectOption("portrait");
    await action("export");
    await page.locator("#dialog select").first().selectOption("png");
    await page
      .getByRole("button", { name: "保存图像" })
      .waitFor({ state: "visible" });
    let d = page.waitForEvent("download");
    await button("保存图像").click();
    let px = await d;
    const file = path.join(evidence, "ui-export.png");
    await px.saveAs(file);
    const content = await fs.readFile(file);
    assert.deepEqual(
      [...content.subarray(0, 8)],
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
    evidenceLog.export = {
      dimensions: [content.readUInt32BE(16), content.readUInt32BE(20)],
      sha256: createHash("sha256").update(content).digest("hex"),
    };
    assert(
      Math.abs(
        evidenceLog.export.dimensions[0] / evidenceLog.export.dimensions[1] -
          0.8,
      ) < 0.01,
    );
    d = page.waitForEvent("download");
    await action("save");
    await button("保存项目副本").click();
    let saved = await d;
    const savedPath = await saved.path(),
      raw = await fs.readFile(savedPath);
    const model = JSON.parse(raw);
    await page.locator("#projectInput").setInputFiles({
      name: "核验.lumalop",
      mimeType: "application/json",
      buffer: raw,
    });
    await page.waitForFunction(() =>
      document.querySelector("#eventText").textContent.includes("已恢复项目"),
    );
    const restored = await page.evaluate(() => ({
      crop: E.book.state.crop,
      versions: E.book.versions.map((x) => x.name),
      strokes: E.book.state.strokes.length,
    }));
    assert.equal(restored.crop, "portrait");
    assert(restored.versions.includes("核验蓝调"));
    assert.equal(restored.strokes, 1);
    d = page.waitForEvent("download");
    await action("save");
    await page.locator("#dialog input[type=checkbox]").uncheck();
    await button("保存项目副本").click();
    const without = JSON.parse(
      await fs.readFile(await (await d).path(), "utf8"),
    );
    assert(
      without.assets.length < model.assets.length &&
        !without.state.refs.length &&
        without.versions.every((v) => !v.state.refs.length) &&
        without.history.every((v) => !v.state.refs.length),
    );
    await page.waitForFunction(() =>
      document
        .getElementById("eventText")
        .textContent.includes("已保存本机项目"),
    );
    evidenceLog.projectRoundTrip = {
      ...restored,
      assetCount: model.assets.length,
      withoutReferenceCount: without.assets.length,
      fileSize: raw.length,
    };
  });
  await test("Corrupt project leaves previous photo in place", async () => {
    const before = await page.evaluate(() => src().id);
    await page.locator("#projectInput").setInputFiles({
      name: "bad.lumalop",
      mimeType: "application/json",
      buffer: Buffer.from('{"format":"x"}'),
    });
    await page.waitForFunction(() =>
      document
        .querySelector("#eventText")
        .textContent.includes("项目格式或版本无法识别"),
    );
    assert.equal(await page.evaluate(() => src().id), before);
  });
  await test("Broken geometry, reference IDs and encoded photo are rejected before document replacement", async () => {
    const rejects = await page.evaluate(async () => {
      const original = E.book.serialize();
      const outcomes = {};
      for (const [key, change] of Object.entries({
        stroke: (p) =>
          (p.state.strokes = [{ kind: "protect", r: -0.3, pts: [[0.5, 0.6]] }]),
        reference: (p) =>
          (p.state.refs = [{ id: "absent", role: "all", weight: 70 }]),
        coordinates: (p) =>
          (p.state.strokes = [{ kind: "protect", r: 0.03, pts: [[0.2, 1.9]] }]),
        invalidImage: (p) =>
          (p.assets[0].data = "data:image/jpeg;base64,iVBORw0KGgo="),
      })) {
        const candidate = structuredClone(original);
        change(candidate);
        try {
          await D.Book.open(candidate);
          outcomes[key] = "accepted";
        } catch {
          outcomes[key] = "rejected";
        }
      }
      return outcomes;
    });
    evidenceLog.invalidProjects = rejects;
    assert(Object.values(rejects).every((v) => v === "rejected"));
  });
  await test("Swapping light and color references changes measured proposed parameters and pixels", async () => {
    await importPhoto(path.join(fixtures, "astronaut.png"));
    await page.locator("#refInput").setInputFiles([]);
    await page
      .locator("#refInput")
      .setInputFiles([
        path.join(payload, "assets/afternoon.jpg"),
        path.join(payload, "assets/blue-hour.jpg"),
      ]);
    await page.waitForFunction(() => E.book.state.refs.length === 2);
    async function role(n, key) {
      await page.locator(".ref-tile").nth(n).click();
      await page.locator("#refWorkspace select").selectOption(key);
    }
    async function read() {
      return await page.evaluate(() => {
        const data = LumaAI.context("reference"),
          ops = data.candidates.find((c) => c.id === "match").edits;
        const source = D.resized(src().img, 320),
          out = D.create(source.width, source.height);
        LumaEngine.renderTo(out, source, ops, {
          faces: E.analysis.faces,
          personMask: E.analysis.personMask,
        });
        const m = D.measure(out);
        return {
          edits: ops,
          measured: { luma: m.luma, warm: m.warm, sat: m.sat },
        };
      });
    }
    await role(0, "light");
    await role(1, "color");
    await page.locator(".ref-tile").nth(1).click();
    await range("参考权重", 0);
    const lightOnly = await read();
    await page.locator(".ref-tile").nth(1).click();
    await range("参考权重", 70);
    const ab = await read();
    await role(0, "color");
    await role(1, "light");
    const ba = await read();
    await page.locator(".ref-tile").first().click();
    await range("参考权重", 5);
    const low = await read();
    await page.locator(".ref-tile").first().click();
    await range("参考权重", 95);
    const high = await read();
    evidenceLog.referenceSwap = {
      lightOnly,
      ab,
      ba,
      low,
      high,
      method:
        "Locally measured candidates and actual renders before role selection; this check does not invoke a model.",
    };
    assert.equal(lightOnly.edits.temperature, 0);
    assert(Math.abs(lightOnly.measured.warm - ab.measured.warm) > 1);
    assert.notDeepEqual(ab.edits, ba.edits);
    assert(
      Math.abs(ab.measured.warm - ba.measured.warm) > 1 ||
        Math.abs(ab.measured.luma - ba.measured.luma) > 1,
    );
    assert(
      Math.abs(low.measured.warm - high.measured.warm) > 0.8 ||
        Math.abs(low.edits.saturation - high.edits.saturation) > 2,
    );
  });
  await test("Two-person protection and editable garment sampling", async () => {
    await importPhoto(path.join(fixtures, "crew.jpg"));
    await page.getByRole("tab", { name: "人像" }).click();
    assert((await page.locator("#controls select option").count()) > 1);
    await page.locator("#controls select").selectOption("1");
    await page.getByRole("tab", { name: "局部" }).click();
    await button("锁定取样颜色").click();
    await page.locator("#stage.painting").waitFor();
    await page.locator("#overlay").click({ position: { x: 90, y: 85 } });
    await page.waitForFunction(() => E.book.state.swatches?.length === 1);
    evidenceLog.selectedFace = await page.evaluate(() => ({
      index: E.book.state.face,
      faces: E.analysis.faces.length,
      swatches: E.book.state.swatches.length,
    }));
  });
  await test("Denied local role produces no committed edit", async () => {
    const { checkRoleRetry } = await import("./engine-refinements.mjs");
    evidenceLog.deniedRoleRetry = await checkRoleRetry(page, "auto", () => action("auto"));
    evidenceLog.deniedRoleHTTP = evidenceLog.deniedRoleRetry.replies[0].status;
  });
  await test("12 MP render and JPEG encode; repeated preview latency", async () => {
    const perf = await page.evaluate(async () => {
      const large = D.create(4000, 3000),
        g = D.ctx(large);
      g.drawImage(src().img, 0, 0, 4000, 3000);
      const pre = D.resized(large, 1600),
        dest = D.create(pre.width, pre.height),
        out = D.create(4000, 3000);
      const draw = (target, input, contrast) =>
        LumaEngine.renderTo(
          target,
          input,
          {
            exposure: 0.15,
            contrast,
            temperature: -14,
            grain: 4,
            skinSmooth: 12,
          },
          {
            faces: E.analysis.faces,
            personMask: E.analysis.personMask,
            nativeSize: [4000, 3000],
          },
        );
      const previews = [],
        exports = [];
      draw(dest, pre, 8);
      for (let i = 0; i < 12; i++) {
        let t = performance.now();
        draw(dest, pre, 6 + i);
        D.ctx(dest).getImageData(0, 0, 1, 1);
        previews.push(performance.now() - t);
      }
      let jpegBytes = 0;
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        draw(out, large, 12);
        const jpeg = await new Promise((ok) =>
          out.toBlob(ok, "image/jpeg", 0.92),
        );
        jpegBytes = jpeg.size;
        exports.push(performance.now() - t);
      }
      const p95 = (list) =>
        Math.round(
          [...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.95) - 1],
        );
      return {
        previewWidth: 1600,
        previewSamples: previews.map(Math.round),
        p95PreviewMs: p95(previews),
        exportSize: [4000, 3000],
        exportSamples: exports.map(Math.round),
        p95ExportMs: p95(exports),
        jpegBytes,
      };
    });
    evidenceLog.performance = perf;
  });
  await test("Full workspace render and export dialog with a 12MP local image", async () => {
    const devtools = await browser.newBrowserCDPSession();
    async function memory() {
      const { processInfo } = await devtools.send("SystemInfo.getProcessInfo");
      const ids = processInfo.map((p) => p.id).filter(Number.isInteger);
      const { stdout } = await promisify(execFile)("/bin/ps", [
        "-o",
        "rss=",
        "-p",
        ids.join(","),
      ]);
      return Math.round(
        stdout
          .trim()
          .split(/\s+/)
          .reduce((n, v) => n + Number(v), 0) / 1024,
      );
    }
    const baseline = await memory();
    let peak = baseline;
    let collecting = false;
    const interval = setInterval(async () => {
      if (collecting) return;
      collecting = true;
      try {
        peak = Math.max(peak, await memory());
      } catch {}
      collecting = false;
    }, 150);
    try {
      await page.evaluate(async () => {
        let c = D.create(4000, 3000);
        D.ctx(c).drawImage(src().img, 0, 0, 4000, 3000);
        const data = await new Promise((ok) =>
          c.toBlob(ok, "image/jpeg", 0.92),
        );
        await openPhoto(
          new File([data], "12MP-qa.jpg", { type: "image/jpeg" }),
        );
      });
      await page.waitForFunction(
        () => src()?.name === "12MP-qa.jpg" && !!E.analysis.method,
      );
      await page.getByRole("tab", { name: "调色" }).click();
      await page.locator(".look").filter({ hasText: "清冷蓝调" }).click();
      await renderReady();
      const times = [];
      for (let i = 0; i < 6; i++) {
        const t = await page.evaluate(async () => {
          const start = performance.now();
          const result = rawRender(4000, false).edited;
          const jpeg = await new Promise((ok) =>
            result.toBlob(ok, "image/jpeg", 0.92),
          );
          return {
            ms: Math.round(performance.now() - start),
            bytes: jpeg.size,
          };
        });
        times.push(t);
      }
      let t = Date.now();
      await action("export");
      await page.waitForFunction(
        () =>
          document.querySelector("#dialog .dialog-buttons button.primary")
            ?.disabled === false,
      );
      const readyMs = Date.now() - t;
      let next = page.waitForEvent("download");
      await button("保存图像").click();
      const file = await next;
      const stored = await fs.readFile(await file.path());
      assert.equal(stored[0], 255);
      assert.equal(stored[1], 216);
      evidenceLog.fullWorkspacePerf = {
        source: "4,000 × 3,000 JPEG resample of the actual local crew portrait",
        warmRenderAndEncodeMs: times.slice(1).map((x) => x.ms),
        warmP95Ms: Math.max(...times.slice(1).map((x) => x.ms)),
        exportDialogReadyMs: readyMs,
        jpegBytes: stored.length,
        baselineBrowserRssMiB: baseline,
        peakBrowserRssMiB: peak,
        incrementalHighWaterMiB: Math.max(0, peak - baseline),
        memoryScope:
          "sum of RSS across isolated Chrome processes, including shared pages; native host, sidecar and model excluded",
      };
    } finally {
      clearInterval(interval);
      await devtools.detach();
    }
  });
  await test("True 100% native detail, shared comparison pan and Retina scaling", async () => {
    await action("fit");
    await page.waitForFunction(
      () =>
        document.getElementById("zoom").textContent.trim() === "100%" &&
        document.getElementById("preview").width === 4000,
    );
    await page.locator("#zoom").focus();
    for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
    const actual = await page.evaluate(() => {
      const c = document.getElementById("preview"),
        r = c.getBoundingClientRect(),
        b = document.getElementById("before").getBoundingClientRect();
      const expected = rawRender(4000).edited;
      const probes = [
          [0, 0],
          [420, 500],
          [1234, 222],
          [3100, 2800],
          [3999, 2999],
        ],
        pixel = (canvas, x, y) =>
          Array.from(D.ctx(canvas).getImageData(x, y, 1, 1).data);
      return {
        encoded: [c.width, c.height],
        css: [r.width, r.height],
        pan: [E.panX, E.panY],
        pixelEquality: probes.every(([x, y]) =>
          pixel(c, x, y).every((v, i) => v === pixel(expected, x, y)[i]),
        ),
        uiZoom:E.zoom,
        sheetStyle:document.getElementById("sheet").style.cssText,
      };
    });
    assert.deepEqual(actual.encoded, [4000, 3000]);
    assert.deepEqual(actual.css, [4000, 3000],JSON.stringify(actual));
    assert(actual.pixelEquality && actual.pan[0] <= -600);
    await action("compare");
    await renderReady();
    const frames = await page.evaluate(() => {
      const a = document.getElementById("before").getBoundingClientRect(),
        b = document.getElementById("preview").getBoundingClientRect();
      return (
        a.x === b.x &&
        a.y === b.y &&
        a.width === b.width &&
        a.height === b.height
      );
    });
    assert(frames);
    const retinaContext = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      deviceScaleFactor: 2,
    });
    let retina;
    try {
      const high = await retinaContext.newPage();
      await high.goto(url);
      await high.waitForFunction(
        () => typeof E !== "undefined" && src()?.img.naturalWidth > 0,
      );
      await high.locator("#zoom").click();
      await high.waitForFunction(
        () =>
          E.zoom &&
          document.getElementById("preview").width === src().img.naturalWidth,
      );
      retina = await high.evaluate(() => {
        const c = document.getElementById("preview"),
          r = c.getBoundingClientRect(),
          s = document.getElementById("sheet");
        return {
          ratio: window.devicePixelRatio,
          css: [r.width, r.height],
          encoded: [c.width, c.height],
          sheet: [s.style.width, s.style.height],
        };
      });
      assert.deepEqual(
        retina.css,
        retina.encoded.map((x) => x / retina.ratio),
        JSON.stringify(retina),
      );
    } finally {
      await retinaContext.close();
    }
    await take("workspace-pixel-detail");
    await action("fit");
    await action("compare");
    evidenceLog.nativePixelDetail = { ...actual, sharedFrames: frames, retina };
  });
  await (
    await import("./engine-file-fidelity.mjs")
  ).checkFileFidelity({ page, test, action, button, evidenceLog });
  await (
    await import("./engine-refinements.mjs")
  ).checkRefinements({
    page,
    test,
    importPhoto,
    fixtures,
    payload,
    action,
    button,
    evidenceLog,
  });
  await test("First 12MP import while previous photo is generating at nonzero strength", async () => {
    await (
      await import("./engine-concurrent-import.mjs")
    ).coldImportWhileGenerating({ browser, url, evidenceLog });
  });
} finally {
  await fs.writeFile(
    path.join(evidence, "workspace-results.json"),
    JSON.stringify(evidenceLog, null, 2) + "\n",
  );
  await browser.close();
  server.kill();
  console.log(
    JSON.stringify(
      {
        checks: evidenceLog.controls,
        failures: evidenceLog.failures,
        perf: evidenceLog.performance,
        errors: evidenceLog.errors,
      },
      null,
      2,
    ),
  );
}
if (evidenceLog.failures.length || evidenceLog.errors.length)
  process.exitCode = 1;
