// Poll only the test page created under the parent's fresh Chrome profile.
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const [profile, page] = process.argv.slice(2);
let endpoint;
for (let i = 0; i < 100 && !endpoint; i++) {
  try {
    const [port, path] = (
      await readFile(profile + "/DevToolsActivePort", "utf8")
    )
      .trim()
      .split("\n");
    endpoint = "ws://127.0.0.1:" + port + path;
  } catch {
    await delay(100);
  }
}
const socket = new WebSocket(endpoint);
await new Promise((ok, fail) => {
  socket.onopen = ok;
  socket.onerror = fail;
});
let sequence = 0;
const handlers = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  const p = handlers.get(message.id);
  if (p) {
    handlers.delete(message.id);
    message.error
      ? p.reject(Error(message.error.message))
      : p.resolve(message.result);
  }
};
function rpc(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    handlers.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
try {
  const { targetId } = await rpc("Target.createTarget", { url: page });
  const { sessionId } = await rpc("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  let result;
  for (let i = 0; i < 400 && !result; i++) {
    const reply = await rpc(
      "Runtime.evaluate",
      {
        expression: "document.querySelector('#result')?.textContent",
        returnByValue: true,
      },
      sessionId,
    );
    const value = reply.result.value;
    if (typeof value === "string" && value.startsWith("{"))
      result = JSON.parse(value);
    else await delay(100);
  }
  if (!result) throw Error("Renderer test did not report a result.");
  console.log(JSON.stringify(result));
} finally {
  await rpc("Browser.close").catch(() => {});
  socket.close();
}
