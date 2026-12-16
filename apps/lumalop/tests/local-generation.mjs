// Feed only the three bundled photographs to the editor's loopback generator.
// No saved output, WorkSwarm role, API credentials or external endpoint is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export async function generateDemo(page, engine) {
  const origin = new URL(page.url());
  assert(origin.protocol === "http:" && origin.hostname === "127.0.0.1");
  assert(["fast", "flux"].includes(engine));
  const { image, ...receipt } = await page.evaluate(async (engine) => {
    async function photo(file) {
      const img = new Image();
      img.src = "./assets/" + file;
      await img.decode();
      return D.resized(img, 512).toDataURL("image/png");
    }
    const response = await fetch("/api/generator/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: await photo("flower-portrait.jpg"),
        references: await Promise.all(["afternoon.jpg", "blue-hour.jpg"].map(photo)),
        referenceWeights: [0.15, 0.85],
        engine, seed: 28107, strength: 0.55, style: "cool",
        prompt: "将背景改成蓝青色暮光，保留人物姿势、服饰和花朵的位置。",
      }),
    });
    const output = await response.json();
    if (!response.ok) throw Error(output.error || "Generation failed");
    return output;
  }, engine);
  assert(receipt.generated && receipt.referenceCount === 2);
  assert.match(receipt.model, engine === "flux" ? /FLUX/ : /Magenta/);
  if (engine === "flux") assert(receipt.observedSteps >= 1 && receipt.observedSteps <= 4);
  assert(image.startsWith("data:image/png;base64,"));
  const raw = Buffer.from(image.split(",")[1], "base64");
  assert.equal(createHash("sha256").update(raw).digest("hex"), receipt.sha256);
  return { raw, receipt };
}
