// Drive normal UI controls; every captured decision must be returned by the registered WorkSwarm role.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const [registry, out] = process.argv.slice(2);
const host = JSON.parse(await readFile(registry, "utf8"));
const instance = host.running.find(
  (r) => r.app_id === host.app && r.state === "running",
);
assert.equal(new URL(instance.url).hostname, "127.0.0.1");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const evidence = {
  project: host.project,
  instance: instance.instance_id,
  app: host.app,
  events: [],
  consoleErrors: [],
};
page.on("pageerror", (e) => evidence.consoleErrors.push(e.message));
async function observe(label, events, act) {
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/assist") &&
      events.includes(r.request().postDataJSON()?.event),
    { timeout: 60000 },
  );
  await act();
  const r = await response,
    reply = await r.json(),
    input = r.request().postDataJSON();
  if (!r.ok()) {
    // This test drives only the bundled photographs. Retain the input that failed.
    await writeFile(join(out, "failed-context.json"),
      JSON.stringify({input, reply, status: r.status()}, null, 2) + "\n");
  }
  assert(r.ok() && reply.requestId && reply.sessionId, JSON.stringify(reply));
  assert.equal(reply.revision, input.revision);
  assert(input.candidates.some((c) => c.id === reply.choice));
  const ids = new Set(input.evidence.map((f) => f.id));
  assert(reply.evidence.length && reply.evidence.every((id) => ids.has(id)));
  const contextualFacts = {
    mask: "protectedArea",
    crop: "cropMargin",
    compare: "compareL",
    export: "hi",
  };
  if (contextualFacts[input.event]) {
    assert(["restrained", "contextLight"].includes(reply.choice), reply.choice);
    assert(reply.evidence.includes(contextualFacts[input.event]), input.event);
  }
  await page.waitForFunction(
    (id) => E.lastReceipt?.requestId === id,
    reply.requestId,
  );
  evidence.events.push({
    label,
    event: input.event,
    revision: input.revision,
    model: reply.modelId,
    request: reply.requestId,
    session: reply.sessionId,
    choice: reply.choice,
    edits: reply.edits,
    evidence: input.evidence.filter((f) => reply.evidence.includes(f.id)),
  });
}
const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
async function setSlider(label, key = "ArrowRight") {
  const node = page.getByRole("slider", { name: label, exact: true });
  await node.focus();
  await node.press(key);
}
try {
  // Deliver the real Vision result after the first real role reply so both sides
  // of the startup race are exercised regardless of the machine's timing.
  let releaseVision;
  const visionGate = new Promise(resolve => { releaseVision = resolve; });
  await page.route("**/api/vision", async route => {
    const response = await route.fetch();
    await visionGate;
    await route.fulfill({ response });
  }, { times: 1 });
  await observe(
    "Original photo and bundled reference analysis",
    ["import"],
    () => page.goto(instance.url),
  );
  const priorEvidence = await page.getByText("依据与对照", { exact: true }).elementHandle();
  await observe("Landmarks supersede the initial proposal", ["portrait-analysis"], async () => {
    releaseVision();
    await page.waitForFunction(() => E.analysis.faces?.length && !E.optionPanel);
    assert.equal(await priorEvidence.evaluate(button => button.isConnected), false);
    await priorEvidence.evaluate(button => button.click());
    assert.equal(await page.locator("#chatEvidence").count(), 0);
  });
  await page.getByText("依据与对照", { exact: true }).click();
  await page.locator("#chatEvidence .variant img").first().waitFor();
  evidence.variants = await page
    .locator("#chatEvidence .variant img")
    .evaluateAll((imgs) =>
      imgs.map((i) => ({
        label: i.alt,
        encoded: i.src.startsWith("data:image/"),
        width: i.naturalWidth,
      })),
    );
  assert(
    evidence.variants.length >= 2 &&
      evidence.variants.every((i) => i.encoded && i.width > 0),
  );
  await page.screenshot({ path: join(out, "role-alternatives.png") });
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await tab("人像");
  await observe("Portrait skin texture", ["manual-skinSmooth"], () =>
    setSlider("肌理平滑", "End"),
  );
  await observe("Local makeup", ["manual-lip"], () =>
    setSlider("唇色", "ArrowRight"),
  );
  await tab("局部");
  await page.getByRole("button", { name: "保护笔", exact: true }).click();
  await observe("Protected region and paint", ["mask"], async () => {
    const b = await page.locator("#overlay").boundingBox();
    await page.mouse.move(b.x + b.width * 0.53, b.y + b.height * 0.65);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.58, b.y + b.height * 0.68, {
      steps: 7,
    });
    await page.mouse.up();
  });
  await tab("构图");
  await observe("Frame and selected subject", ["crop"], () =>
    page.getByLabel("裁切比例").selectOption("square"),
  );
  await observe("Before and after comparison", ["compare"], () =>
    page.locator("[data-action='compare']").click(),
  );
  await observe("Encoded export preview", ["export"], () =>
    page.locator("header [data-action='export']").click(),
  );
  await page.screenshot({ path: join(out, "export-and-role.png") });
  assert(!evidence.consoleErrors.length);
} finally {
  await writeFile(
    join(out, "events.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  await browser.close();
}
console.log(evidence.events.map((e) => e.event).join(", "));
