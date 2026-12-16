// Open an actual project produced by the previous package in the current UI.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [previous, current, evidence] = process.argv.slice(2);
assert.ok(previous && current && evidence, "Supply two extracted payload directories and an output JSON path");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE ||
  "/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/playwright/driver/package");
const fixture = fileURLToPath(new URL("./fixtures/astronaut.png", import.meta.url));
const launch = "import sys;sys.path.insert(0,sys.argv[1]);from app_server import Service;s=Service('127.0.0.1',0,{'app_id':'lumalop','instance_id':'project-compat'},'project-test');print(s.server_port,flush=True);s.serve_forever()";
const servers = [];
const browser = await chromium.launch({channel:"chrome", headless:true});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function open(payload) {
  const server = spawn(process.env.PYTHON || "/usr/bin/python3", ["-B", "-c", launch, path.resolve(payload, "scripts")], {
    env: {PATH:process.env.PATH, HOME:process.env.HOME}, stdio:["ignore", "pipe", "inherit"]});
  servers.push(server);
  const origin = "http://127.0.0.1:" + (await once(server.stdout, "data"))[0].toString().trim();
  const page = await browser.newPage({viewport:{width:1440,height:900}, reducedMotion:"reduce"});
  await page.route(/^https?:/, route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  return page;
}

async function restore(page, bytes) {
  await page.locator("#projectInput").setInputFiles({name:"兼容核验.lumalop", mimeType:"application/json", buffer:bytes});
  await page.waitForFunction(() => src()?.name === "astronaut.png" && E.analysis.faces?.length === 1);
}

async function slider(page, label, value) {
  const control = page.getByRole("slider", {name:label, exact:true});
  await control.fill(String(value));
  await control.dispatchEvent("change");
}

async function download(page, type) {
  const exporting = type === "png";
  await page.locator(exporting ? '[data-action="export"]' : '[data-action="save"]').first().click();
  if (exporting) await page.locator("#dialog select").first().selectOption("png");
  const received = page.waitForEvent("download");
  await page.getByRole("button", {name:exporting ? "保存图像" : "保存项目副本", exact:true}).click();
  return readFile(await (await received).path());
}

try {
  const old = await open(previous);
  await old.locator("#sourceInput").setInputFiles(fixture);
  await old.waitForFunction(() => src()?.name === "astronaut.png" && E.analysis.faces?.length === 1);
  await old.getByRole("tab", {name:"人像"}).click();
  await slider(old, "唇色", 66);
  await slider(old, "眼妆", 29);
  const oldParams = await old.evaluate(() => E.book.state.params);
  assert.equal(oldParams.lip, 66);
  const oldFile = await download(old, "project"), oldPng = await download(old, "png");
  await old.close();
  const updated = await open(current);
  await restore(updated, oldFile);
  assert.deepEqual(await updated.evaluate(() => E.book.state.params), oldParams);
  const restoredPng = await download(updated, "png");
  assert.equal(digest(restoredPng), digest(oldPng), "Legacy makeup changed when reopening the old project");
  await updated.getByRole("tab", {name:"人像"}).click();
  await updated.getByText("眼下、纹理与局部精修", {exact:true}).click();
  for (const [label, value] of [["匀净肤色",51],["眼下柔提",48],["面部补光",44],["淡化局部泛红",39],
    ["眉眼与唇纹",35],["深色发丝层次",33],["唇纹与光泽保留",85]]) await slider(updated, label, value);
  const params = await updated.evaluate(() => E.book.state.params);
  for (const [key,value] of Object.entries({toneEven:51,underEye:48,faceFill:44,spotFade:39,featureDetail:35,hairDetail:33,makeupTexture:85})) {
    assert.equal(params[key], value, key);
  }
  const revised = await download(updated, "project"), revisedPng = await download(updated,"png");
  assert.notEqual(digest(revisedPng), digest(oldPng));
  await updated.close();
  const reopened = await open(current);
  await restore(reopened, revised);
  assert.deepEqual(await reopened.evaluate(() => E.book.state.params), params);
  const reopenedPng = await download(reopened, "png");
  assert.equal(digest(reopenedPng), digest(revisedPng), "New portrait settings changed after opening a saved project");
  const result = {ok:true, fixture:"astronaut.png", oldParams, params,
    previousEngineSha256:digest(await readFile(path.join(previous,"engine.js"))),
    currentEngineSha256:digest(await readFile(path.join(current,"engine.js"))),
    oldProjectSha256:digest(oldFile), revisedProjectSha256:digest(revised),
    oldPngSha256:digest(oldPng), restoredLegacyPngSha256:digest(restoredPng),
    revisedPngSha256:digest(revisedPng), reopenedPngSha256:digest(reopenedPng)};
  await writeFile(evidence, JSON.stringify(result,null,2)+"\n");
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
