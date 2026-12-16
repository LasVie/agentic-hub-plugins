// Exercise the installed App in an isolated Chrome profile via its registered WorkSwarm service.
// Usage: node registered-atelier.mjs <deployment.json> <fresh-evidence-directory>
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { startFilm } from "./workspace-film.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package",
);
const [registry, out, checkOnly] = process.argv.slice(2);
assert(
  registry && out,
  "Supply the deployment and a fresh evidence directory.",
);
const host = JSON.parse(await readFile(registry, "utf8"));
const instance = host.running.find(
  (r) => r.app_id === host.app && r.state === "running",
);
assert(
  instance && new URL(instance.url).hostname === "127.0.0.1",
  "Expected a running local registered service.",
);
await mkdir(out, { recursive: true });
const report = {
  surface: "Registered WorkSwarm App service, isolated Chromium",
  started: new Date().toISOString(),
  project: host.project,
  app: host.app,
  instance: instance.instance_id,
  network: [],
  checkedFiles: [],
  screenshots: [],
  errors: [],
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  acceptDownloads: true,
});
page.setDefaultTimeout(16000);
page.on("pageerror", (error) => report.errors.push(error.message));

async function checkpoint(step) {
  report.step = step;
  await writeFile(
    join(out, "registered-atelier-progress.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(step);
}
async function photograph(name) {
  await page.screenshot({ path: join(out, name + ".png") });
  report.screenshots.push(name + ".png");
}
async function registeredResponse(predicate, action) {
  const pending = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/assist" &&
      r.status() !== 429 &&
      predicate(r.request().postDataJSON()),
    { timeout: 90000 },
  );
  const [response] = await Promise.all([pending, action()]);
  const input = response.request().postDataJSON(),
    reply = await response.json();
  assert(
    response.ok() && reply.sessionId && reply.requestId,
    JSON.stringify(reply),
  );
  assert.equal(reply.turnId, input.turnId);
  assert.equal(reply.revision, input.revision);
  assert(input.candidates.some((c) => c.id === reply.choice));
  await page.waitForFunction(
    (id) => E.lastReceipt?.requestId === id,
    reply.requestId,
  );
  report.network.push({
    event: input.event,
    revision: input.revision,
    intent: input.intent,
    turn: reply.turnId,
    session: reply.sessionId,
    request: reply.requestId,
    model: reply.modelId,
    choice: reply.choice,
    edits: reply.edits,
    cited: reply.evidence,
    exportFacts: input.evidence.filter((f) => f.id.startsWith("export")),
  });
  return { input, reply };
}

async function installObservers() {
  await page.addInitScript(() => {
    window.lumaTestSignals = [];
    // Chrome can leave a fire-and-forget Fetch body's DevTools completion pending.
    // Observe a clone of the genuine cancellation reply without replacing it.
    window.lumaObservedCancels = {};
    const nativeFetch = window.fetch;
    window.fetch = function (...args) {
      const result = nativeFetch.apply(this, args);
      if (
        new URL(
          typeof args[0] === "string" ? args[0] : args[0].url,
          location.href,
        ).pathname === "/api/assist/cancel"
      ) {
        const turn = JSON.parse(args[1].body).turnId;
        void result
          .then((r) => r.clone().json())
          .then((body) => {
            window.lumaObservedCancels[turn] = body;
          })
          .catch(() => {});
      }
      return result;
    };
    document.addEventListener("lumalop:assistant", (ev) => {
      const detail = structuredClone(ev.detail);
      queueMicrotask(() => {
        const $ = (s) => document.querySelector(s);
        window.lumaTestSignals.push({
          ...detail,
          at: performance.now(),
          pose: $("#assistantCard").dataset.pose,
          processing: document.body.classList.contains("role-in-flight"),
          ray:
            !$("#analysisTrace").hasAttribute("hidden") &&
            $("#analysisTrack").getAttribute("d")?.length > 20,
          ref: $("#refPanel").classList.contains("active-flow"),
          stage: $("#stage").classList.contains("scanning"),
          hop: getComputedStyle($(".rabbit-scene .animal-body")).animationName,
          glow: getComputedStyle($(".canvas-card"), "::before")
            .animationDuration,
          regionCue: !$("#regionCue").hidden,
          regionType: $("#regionCue").dataset.target,
          controlsMarked: document.querySelectorAll(".slider.proposed-control")
            .length,
        });
      });
    });
  });
}
async function layout() {
  return page.evaluate(() => {
    const box = (s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const input = box("#chatInput");
    return {
      width: innerWidth,
      height: innerHeight,
      input,
      companion: box("#assistantCard"),
      form: box("#chatForm"),
      photo: box("#preview"),
      mascot: box(".rabbit-scene"),
      horizontal: document.documentElement.scrollWidth - innerWidth,
      dialog: Boolean(document.querySelector("dialog[open]")),
      inputTop: document.elementFromPoint(input.x + 4, input.y + 4)?.id,
    };
  });
}
function checkComposer(geometry) {
  assert(
    geometry.input.w > 40 &&
      geometry.input.h > 14 &&
      geometry.input.y >= 0 &&
      geometry.input.y + geometry.input.h <= geometry.height + 1 &&
      !geometry.dialog,
    JSON.stringify(geometry),
  );
  assert.equal(geometry.inputTop, "chatInput");
  assert(
    geometry.photo.w > 100 && geometry.photo.h > 80 && geometry.horizontal <= 2,
    JSON.stringify(geometry),
  );
}
async function motion() {
  return page.evaluate(() =>
    Object.fromEntries(
      Object.entries({
        rabbit: ".rabbit-scene .animal-body",
        eye: ".rabbit-scene .animal-eyes",
        cat: ".desk-cat .cat-tail",
        cube: ".gem-one",
        boundary: ".canvas-card",
      }).map(([key, selector]) => {
        const node = document.querySelector(selector),
          css = getComputedStyle(node, key === "boundary" ? "::before" : null);
        const animation = node
          .getAnimations()
          .find((a) => a.animationName === css.animationName);
        return [
          key,
          {
            name: css.animationName,
            duration: css.animationDuration,
            iterations: css.animationIterationCount,
            transform: css.transform,
            paintPosition: css.backgroundPosition,
            time: Math.round(animation?.currentTime || 0),
            width: node.getBoundingClientRect().width,
            height: node.getBoundingClientRect().height,
          },
        ];
      }),
    ),
  );
}

async function finishTour(stopFilm, start) {
  const until = async (mark) =>
    pause(Math.max(0, mark - (performance.now() - start)));
  const elapsed = () => Number(((performance.now() - start) / 1000).toFixed(2));
  const moments = {};
  const sample = () =>
    page.evaluate(() => {
      const tag = document.querySelector("#proofRegion").textContent;
      const pair = ["detailBefore", "detailAfter"].map((id) => {
        const canvas = document.getElementById(id),
          g = canvas.getContext("2d");
        const p = g.getImageData(90, 47, 1, 1).data;
        return {
          rgb: Array.from(p).slice(0, 3),
          width: canvas.width,
          height: canvas.height,
        };
      });
      return {
        tag,
        pair,
        readout: document.querySelector("#detailRGB").textContent,
      };
    });
  await page.waitForFunction(
    () => !document.body.classList.contains("role-in-flight"),
  );
  const first = await motion();
  const normal = await layout();
  checkComposer(normal);
  // A real initial role response can arrive after the first target time.
  // Always sample idle animation across distinct compositor frames.
  await Promise.all([until(4200), pause(500)]);
  const second = await motion();
  for (const k of ["rabbit", "cat", "cube"]) {
    assert.equal(first[k].iterations, "infinite");
    assert(second[k].time > first[k].time, k);
  }
  moments.idle = { seconds: elapsed(), observed: [first, second] };
  await photograph("idle-characters");
  await until(5300);
  await page.locator("#expandChat").click();
  await pause(400);
  const expanded = await layout();
  assert(expanded.companion.w > normal.companion.w + 30);
  checkComposer(expanded);
  moments.expand = {
    seconds: elapsed(),
    initialWidth: normal.companion.w,
    expandedWidth: expanded.companion.w,
  };
  await photograph("companion-expanded");
  const initialSample = await sample();
  async function pick(x, y) {
    await page.locator("#pickDetail").click();
    assert.equal(
      await page.locator("#pickDetail").getAttribute("aria-pressed"),
      "true",
    );
    const box = await page.locator("#preview").boundingBox();
    await page.mouse.move(box.x + x * box.width, box.y + y * box.height, {
      steps: 10,
    });
    await pause(350);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector("#proofRegion").textContent === "手选区域" &&
        document.querySelector("#pickDetail").getAttribute("aria-pressed") ===
          "false",
    );
    return { seconds: elapsed(), relative: [x, y], ...(await sample()) };
  }
  await until(7600);
  moments.faceSample = await pick(0.49, 0.34);
  await photograph("selected-first-detail");
  await until(9900);
  moments.flowerSample = await pick(0.76, 0.59);
  await photograph("selected-second-detail");
  assert.notDeepEqual(moments.faceSample.pair, moments.flowerSample.pair);
  await until(12600);
  const film = await stopFilm();
  assert(Number(film.duration) >= 10 && Number(film.duration) <= 15);
  return { film, opening: report.opening, initialSample, moments };
}

async function cancelAndRetry() {
  const instruction = "把整体色温调暖一点，保留皮肤纹理";
  const committed = () =>
    page.evaluate(async () => {
      const photo = rawRender(180, false).edited,
        bytes = await (
          await new Promise((done) => photo.toBlob(done))
        ).arrayBuffer();
      return {
        revision: E.book.revision,
        pixelHash: Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        )
          .map((x) => x.toString(16).padStart(2, "0"))
          .join(""),
      };
    });
  await checkpoint("Checking committed photograph");
  const baseline = await committed();
  await checkpoint("Sending cancellable request");
  const started = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname === "/api/assist" &&
      r.postDataJSON().intent === instruction,
  );
  await page.locator("#chatInput").fill(instruction);
  await page.locator("#chatSend").click();
  const source = (await started).postDataJSON();
  await checkpoint("Cancelling " + source.turnId);
  await pause(65);
  const cancelled = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/assist/cancel" &&
      r.request().postDataJSON().turnId === source.turnId,
    { timeout: 6000 },
  );
  cancelled.catch(() => {});
  await page.locator("#chatCancel").click({ timeout: 2500 });
  await checkpoint("Cancel button clicked");
  const release = await cancelled;
  await checkpoint("Reading cancellation response");
  assert(release.ok(), "Cancellation route failed.");
  await page.waitForFunction(
    (id) => typeof window.lumaObservedCancels[id]?.cancelled === "boolean",
    source.turnId,
    { timeout: 6000 },
  );
  const ack = await page.evaluate(
    (id) => window.lumaObservedCancels[id],
    source.turnId,
  );
  assert.equal(
    ack.cancelled,
    true,
    "Cancellation did not match the running native role.",
  );
  await page.locator("#chatRetry").waitFor({ state: "visible" });
  await checkpoint("Cancellation acknowledged by native role");
  await pause(1400);
  const afterCancel = await page.evaluate(() => ({
    hasDraft: Boolean(E.draft),
    lastTurn: E.lastReceipt?.turnId,
    disposition: E.book.conversation.at(-1)?.status,
  }));
  assert(
    !afterCancel.hasDraft &&
      afterCancel.lastTurn !== source.turnId &&
      afterCancel.disposition === "cancelled",
  );
  assert.deepEqual(await committed(), baseline);
  await photograph("cancelled-native-request");
  await checkpoint("Retrying confirmed cancelled turn");
  const retry = await registeredResponse(
    (d) =>
      d.event === "ask" &&
      d.intent === instruction &&
      d.turnId !== source.turnId,
    () => page.locator("#chatRetry").click(),
  );
  assert.notEqual(retry.reply.turnId, source.turnId);
  assert(await page.evaluate(() => Boolean(E.draft)));
  assert.deepEqual(await committed(), baseline);
  await page.getByRole("button", { name: "采用", exact: true }).click();
  const accepted = await committed();
  assert(
    accepted.revision > baseline.revision &&
      accepted.pixelHash !== baseline.pixelHash,
  );
  return {
    cancelledTurn: source.turnId,
    nativeCancellation: true,
    afterCancel,
    retryTurn: retry.reply.turnId,
    request: retry.reply.requestId,
    beforePreviewAndAfterCancel: baseline,
    accepted,
  };
}

async function exportFile(format) {
  await page.locator('[data-action="export"]').first().click();
  const dialog = page.locator("dialog[open]"),
    selects = dialog.locator("select");
  const check = await registeredResponse(
    (d) =>
      d.event === "export" &&
      d.evidence.some(
        (f) => f.id === "exportSize" && f.value.includes("1080"),
      ) &&
      d.candidates.some((c) => c.reason.toLowerCase().includes(format)),
    async () => {
      await selects.nth(0).selectOption(format);
      await selects.nth(2).selectOption("long1080");
      await page.waitForFunction(
        (fmt) =>
          E.exportProof?.format === "image/" + fmt &&
          Math.max(E.exportProof.width, E.exportProof.height) === 1080,
        format,
      );
    },
  );
  const proof = await page.evaluate(() => ({ ...E.exportProof }));
  await dialog.locator("details.export-proof summary").click();
  await photograph("export-1080-" + format);
  const preEncoded = await dialog
    .locator(".export-samples canvas")
    .first()
    .evaluate((c) => c.toDataURL("image/png"));
  const savedEvent = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "保存图像", exact: true }).click();
  const download = await savedEvent,
    file = "actual-1080." + (format === "png" ? "png" : "jpg");
  await download.saveAs(join(out, file));
  await checkpoint("Downloaded " + format + "; decoding bytes");
  const bytes = await readFile(join(out, file));
  if (format === "png")
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  else assert.equal(bytes.subarray(0, 2).toString("hex"), "ffd8");
  const independentlyDecoded = await page.evaluate(
    async ({ base64, mime, reference }) => {
      const image = async (uri) => {
        const img = new Image();
        img.src = uri;
        await img.decode();
        return img;
      };
      const encoded = await image("data:" + mime + ";base64," + base64),
        ref = await image(reference);
      const bytes = (src) => {
        const c = document.createElement("canvas");
        c.width = ref.width;
        c.height = ref.height;
        const g = c.getContext("2d", {
          willReadFrequently: true,
          colorSpace: "srgb",
        });
        g.drawImage(src, 0, 0, c.width, c.height);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const before = bytes(ref),
        after = bytes(encoded);
      let sum = 0;
      for (let i = 0; i < before.length; i++)
        if (i % 4 !== 3) sum += Math.abs(before[i] - after[i]);
      return {
        width: encoded.naturalWidth,
        height: encoded.naturalHeight,
        edge: Math.max(ref.width, ref.height),
        meanRGBError: +(sum / ((3 * before.length) / 4)).toFixed(3),
      };
    },
    {
      base64: bytes.toString("base64"),
      mime: proof.format,
      reference: preEncoded,
    },
  );
  for (const key of ["width", "height", "edge", "meanRGBError"])
    assert.equal(independentlyDecoded[key], proof[key], key + " " + format);
  assert.equal(
    check.input.evidence.find((f) => f.id === "exportRGB").value,
    Number(proof.meanRGBError.toFixed(2)),
  );
  assert(
    check.reply.evidence.includes("exportRGB") &&
      check.reply.evidence.includes("exportSize"),
  );
  return {
    file,
    sha256: digest(bytes),
    size: bytes.length,
    proof,
    independentlyDecoded,
    request: check.reply.requestId,
  };
}

try {
  const release = fileURLToPath(new URL("../release/1.0.0/", import.meta.url));
  const artifact = JSON.parse(
    await readFile(join(release, "artifact.json"), "utf8"),
  );
  report.zipSha256 = digest(await readFile(join(release, artifact.zip)));
  assert.equal(report.zipSha256, artifact.sha256);
  for (const name of [
    "index.html",
    "atelier.css",
    "atelier-motion.js",
    "assistant.js",
    "conversation.js",
    "tools-ui.js",
    "insights.js",
  ]) {
    const response = await page.request.get(new URL(name, instance.url).href);
    assert(response.ok(), name);
    const hash = digest(await response.body());
    assert.equal(
      hash,
      artifact.payload_sha256[name],
      name + " differs from release",
    );
    report.checkedFiles.push({ name, sha256: hash });
  }
  await installObservers();
  const tourFilm =
    checkOnly === "tour" ? await startFilm(page, out, "studio-tour.mp4") : null;
  const tourStart = performance.now();
  const initial = registeredResponse(
    (d) => d.event === "portrait-analysis",
    async () => {
      await page.goto(instance.url, { waitUntil: "domcontentloaded" });
      await page.locator("#intro").waitFor({ state: "visible", timeout: 7000 });
      report.opening = await page.locator("#intro").evaluate((n) => ({
        title: n.innerText,
        character: Boolean(n.querySelector(".intro-portrait svg")),
        animations: n
          .getAnimations({ subtree: true })
          .map((a) => a.animationName),
      }));
      assert(
        report.opening.character &&
          report.opening.animations.includes("opening-pose"),
      );
      await photograph("opening");
    },
  );
  await initial;
  await page.locator("#intro").waitFor({ state: "hidden" });
  if (checkOnly === "tour") {
    report.tour = await finishTour(tourFilm, tourStart);
    assert.deepEqual(report.errors, []);
    report.passed = true;
  } else if (checkOnly === "cancel-retry") {
    report.cancelRetry = await cancelAndRetry();
    report.passed = true;
  } else {
    const base = await layout();
    checkComposer(base);
    report.desktop = base;
    assert(base.companion.w >= 290 && base.mascot.w > 70);
    await pause(2200);
    report.idle = [await motion()];
    await photograph("atelier-idle");
    await pause(700);
    report.idle.push(await motion());
    for (const [key, a] of Object.entries(report.idle[0])) {
      const b = report.idle[1][key];
      assert.equal(a.iterations, "infinite", key);
      assert(a.width > 0 && a.height > 0 && a.name !== "none", key);
      assert(
        b.time > a.time || a.paintPosition !== b.paintPosition,
        key + " stationary",
      );
    }
    const endFilm = await startFilm(page, out, "registered-atelier.mp4");
    const instruction = "背景偏冷一点，保持口红和皮肤纹理";
    await page.locator("#chatInput").fill(instruction);
    await pause(1500);
    const { reply } = await registeredResponse(
      (d) => d.event === "ask" && d.intent === instruction,
      async () => {
        const started = page.waitForRequest(
          (r) =>
            new URL(r.url()).pathname === "/api/assist" &&
            r.postDataJSON()?.intent === instruction,
        );
        await page.locator("#chatSend").click();
        await started;
        await page.waitForFunction(() =>
          document.body.classList.contains("role-in-flight"),
        );
        await photograph("native-role-processing");
      },
    );
    assert(reply.edits.backgroundTemp < 0);
    await page.locator("#aiProposal .chat-preview .proposal-result").waitFor();
    await photograph("grounded-reply-preview");
    await pause(1550);
    await page.getByRole("button", { name: "采用", exact: true }).click();
    const followup = "把刚才的效果减半";
    await page.locator("#chatInput").fill(followup);
    const refined = await registeredResponse(
      (d) => d.event === "ask" && d.intent === followup,
      () => page.locator("#chatSend").click(),
    );
    assert.equal(refined.reply.choice, "refinePrevious");
    assert.equal(
      refined.reply.edits.backgroundTemp,
      reply.edits.backgroundTemp / 2,
    );
    assert(
      refined.input.history.some((turn) => turn.text.includes("保持口红")),
    );
    await photograph("second-turn-refinement");
    await pause(2200);
    report.film = await endFilm();
    report.signals = await page.evaluate(() => window.lumaTestSignals);
    assert(
      report.signals.some(
        (s) =>
          s.phase === "request" &&
          s.event === "ask" &&
          s.pose === "working" &&
          s.ray &&
          s.hop === "bunny-hop" &&
          s.stage &&
          s.ref,
      ),
      "Missing active route across panels.",
    );
    assert(
      report.signals.some(
        (s) =>
          s.phase === "reply" &&
          s.event === "ask" &&
          s.regionCue &&
          s.controls.includes("backgroundTemp"),
      ),
      "No corresponding photographic region cue.",
    );
    assert(
      (await page.locator("#chatThread .chat-turn.assistant").count()) > 0,
    );
    const beforeScroll = await layout();
    await page
      .locator(".conversation-scroll")
      .evaluate((n) => n.scrollTo(0, n.scrollHeight));
    const afterScroll = await layout();
    assert.equal(beforeScroll.input.y, afterScroll.input.y);
    await page.getByRole("tab", { name: "人像", exact: true }).click();
    checkComposer(await layout());
    report.pinnedY = [beforeScroll.input.y, afterScroll.input.y];
    await page.locator("#expandChat").click();
    await pause(300);
    report.expanded = await layout();
    checkComposer(report.expanded);
    assert(report.expanded.companion.w > base.companion.w + 20);
    await photograph("expanded-conversation");
    await page.locator("#expandChat").click();
    await page.locator("#assistantResize").focus();
    await page.locator("#assistantResize").press("ArrowLeft");
    await pause(300);
    report.resized = await layout();
    checkComposer(report.resized);
    assert(report.resized.companion.w > base.companion.w);
    await page.locator("#assistantResize").press("End");
    await pause(250);
    report.keyboardMaximum = await layout();
    assert(report.keyboardMaximum.companion.w > base.companion.w + 80);
    await page.setViewportSize({ width: 390, height: 844 });
    await pause(350);
    report.mobile = await layout();
    checkComposer(report.mobile);
    await photograph("mobile-pinned-input");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pause(150);
    report.reducedMotion = await motion();
    assert(Object.values(report.reducedMotion).every((m) => m.name === "none"));
    checkComposer(await layout());
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1440, height: 900 });
    report.exports = [];
    for (const format of ["png", "jpeg"]) {
      report.exports.push(await exportFile(format));
      await checkpoint("Independently decoded " + format);
    }
    report.cancelRetry = await cancelAndRetry();
    assert.deepEqual(report.errors, []);
    report.passed = true;
  }
} catch (error) {
  report.failure = String(error.stack || error);
  console.log(report.failure);
  await writeFile(
    join(out, "registered-atelier.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await page
    .screenshot({ path: join(out, "failure-state.png"), timeout: 2500 })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await writeFile(
    join(out, "registered-atelier.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  console.log(
    JSON.stringify({
      passed: report.passed || false,
      failure: report.failure,
      folder: out,
      parts: report.network.length,
    }),
  );
}
