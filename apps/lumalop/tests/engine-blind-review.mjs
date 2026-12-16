import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export async function blindCase(page, name) {
  const variants = await page.evaluate(async () => {
    const book = E.book,
      s = book.state,
      refs = s.refs;
    if (!window.reviewReferences)
      window.reviewReferences = await Promise.all([
        D.asset("assets/afternoon.jpg", "暖窗光参考"),
        D.asset("assets/blue-hour.jpg", "湖畔蓝调参考"),
      ]);
    const [warm, cool] = window.reviewReferences;
    const ids = window.reviewReferences.map((a) => book.put(a));
    const base = D.resized(src().img, 510),
      variants = [];
    const options = {
      faces: E.analysis.faces,
      selectedFace: 0,
      personMask: E.analysis.personMask,
      nativeSize: [src().img.naturalWidth, src().img.naturalHeight],
    };
    function render(mode, edits) {
      const c = D.create(base.width, base.height);
      LumaEngine.renderTo(c, base, edits, options);
      const m = D.measure(c);
      return {
        mode,
        edits,
        luma: m.luma,
        warm: m.warm,
        data: c.toDataURL("image/jpeg", 0.9),
      };
    }
    function candidate(refs) {
      s.refs = refs;
      return LumaAI.context("reference").candidates.find(
        (c) => c.id === "match",
      ).edits;
    }
    try {
      variants.push(render("original", {}));
      const single = candidate([{ id: cool.id, role: "all", weight: 100 }]);
      variants.push(render("single", single));
      const multi = candidate([
        { id: warm.id, role: "light", weight: 100 },
        { id: cool.id, role: "color", weight: 100 },
      ]);
      variants.push(render("multi", multi));
      variants.push(
        render("refined", {
          ...multi,
          temperature: Math.round(multi.temperature * 0.6),
          shadows: 8,
          skinSmooth: 8,
        }),
      );
      return variants;
    } finally {
      s.refs = refs;
      for (const id of ids) book.library.delete(id);
    }
  });
  // A stable, concealed A–D assignment for each portrait.
  return variants
    .map((v) => ({
      ...v,
      sort: createHash("sha256")
        .update(name + "/" + v.mode)
        .digest("hex"),
    }))
    .sort((a, b) => a.sort.localeCompare(b.sort));
}
export async function saveBlindReview(directory, cases, payload) {
  const encoded = async (filename) =>
    "data:image/jpeg;base64," +
    (await fs.readFile(path.join(payload, "assets", filename))).toString(
      "base64",
    );
  const referenceImages = await Promise.all(
    ["afternoon.jpg", "blue-hour.jpg"].map(encoded),
  );
  const rows = cases
    .map(
      ({ name, variants }, i) =>
        `<section><h2>照片 ${i + 1} <small>${name}</small></h2><div class="four">${variants.map((v, j) => `<figure><img loading="lazy" alt="版本 ${"ABCD"[j]}" src="${v.data}"><figcaption>${"ABCD"[j]}</figcaption></figure>`).join("")}</div></section>`,
    )
    .join("");
  const header = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>绒光修图 · 参考效果盲评</title>
<style>*{box-sizing:border-box}body{max-width:1420px;margin:auto;background:#faf8f6;color:#392f37;font:16px/1.55 system-ui;padding:20px}h1{font-size:26px}h2{font-size:18px}small{font-weight:400}figure{margin:0;text-align:center}figure img{width:100%;height:clamp(120px,27vw,410px);object-fit:contain;background:#e9e5e5}figcaption{font-weight:bold}.four{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}.refs{display:flex;gap:10px}.refs img{height:80px;width:125px}section{margin:24px 0} @media(max-width:700px){.four{grid-template-columns:1fr 1fr}figure img{height:42vw}}</style>
<h1>绒光修图 · 参考效果盲评</h1><p>参考左图的明暗、右图的色调。请分别记录你认为最接近参考、最能保留身份、皮肤细节和衣物颜色的版本字母，以及比较困难之处。不同照片的版本顺序独立。每组含原片、单参考、双参考和手工微调结果。可以在浏览器中放大查看。</p>
<div class="refs"><figure><img src="${referenceImages[0]}" alt="暖窗光参考"><figcaption>明暗参考</figcaption></figure><figure><img src="${referenceImages[1]}" alt="湖畔蓝调参考"><figcaption>色调参考</figcaption></figure></div>`;
  await fs.writeFile(
    path.join(directory, "blind-reference-review.html"),
    header +
      rows +
      "<footer>测试肖像来源为 NASA 等公开资料。此页在本机生成，仅供核验。</footer></html>",
  );
  const key = cases.map(({ name, variants }) => ({
    name,
    variants: variants.map(({ data, sort, ...rest }, i) => ({
      letter: "ABCD"[i],
      ...rest,
    })),
  }));
  await fs.writeFile(
    path.join(directory, "blind-reference-key.json"),
    JSON.stringify(
      {
        methods:
          "Original, whole-image cool single reference, warm-light/cool-color matching candidate, and fixed manual refinement. These are actual local renders of the App’s measured operations. Human ratings are pending.",
        cases: key,
      },
      null,
      2,
    ) + "\n",
  );
}
