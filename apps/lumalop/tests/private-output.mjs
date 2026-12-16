// Runs with personal inputs may save unredacted screenshots and project data.
import assert from "node:assert/strict";
import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function privateOutput(destination) {
  const root = await realpath(fileURLToPath(new URL("../../../", import.meta.url)));
  const target = path.resolve(destination);
  const parent = await realpath(path.dirname(target));
  const out = path.join(parent, path.basename(target));
  assert(out !== root && !out.startsWith(root + path.sep),
    "Choose a new private output directory outside the repository.");
  await mkdir(out, { mode: 0o700 });
  return out;
}
