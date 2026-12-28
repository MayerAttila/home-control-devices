const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { timingSafeEqual } = require("node:crypto");
const { isIPv4 } = require("node:net");
const { withMedia } = require("./media.cjs");
const control = require("./tv.cjs");
function validStream(value) {
  try {
    const u = new URL(value);
    return (
      u.href === value &&
      u.protocol === "http:" &&
      isIPv4(u.hostname) &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) &&
      Number(u.port) >= 1024 &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      /^\/[a-f0-9]{48}\/$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}
async function run(
  dir,
  { action, ip, mac, mediaUrl },
  media,
  handler = control,
) {
  if (action === "openMedia" && !validStream(mediaUrl))
    return { error: "Érvénytelen helyi médiaforrás." };
  if (
    action === "openMedia" ||
    action === "paired" ||
    action === "status" ||
    action === "discover" ||
    action === "serverStatus" ||
    [
      "jellyfin",
      "jellyfinAddress",
      "netflix",
      "off",
      "wake",
      "pair",
      "up",
      "down",
      "mute",
      "sound",
    ].includes(action) ||
    (action &&
      typeof action === "object" &&
      ["catalog", "key", "volume", "input", "launch"].includes(action.kind))
  ) {
    return withMedia(media, () =>
      handler(dir, action, ip, mac, undefined, mediaUrl),
    );
  }
  return { error: "Ismeretlen művelet." };
}
function serve({ key, mediaKey, dir, handler }) {
  if (
    !key ||
    key.length < 32 ||
    !mediaKey ||
    mediaKey.length < 32 ||
    mediaKey === key
  )
    throw Error("Külön Devices és Media kulcs szükséges.");
  const expected = Buffer.from("Bearer " + key);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return http.createServer({ requestTimeout: 10000 }, async (req, res) => {
    res.once("finish", () => {
      if (res.statusCode < 400 && process.env.HC_LOG_REQUESTS !== "1") return;
      const id = req.headers["x-request-id"];
      console.error(JSON.stringify({
        service: "devices", status: res.statusCode,
        request_id: /^[a-f0-9]{24}$/.test(id || "") ? id : null,
      }));
    });
    const auth = Buffer.from(req.headers.authorization || "");
    const client = req.headers["x-hc-client"];
    const send = (status, body = {}) =>
      res
        .writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        })
        .end(JSON.stringify(body));
    if (
      req.headers.origin ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected) ||
      !/^[a-f0-9]{64}$/.test(client || "")
    )
      return send(401);
    if (req.method !== "POST" || req.url !== "/devices/tv") return send(404);
    if (!(Number(req.headers["content-length"]) <= 4096)) return send(413);
    async function media(action, input) {
      const response = await fetch("http://127.0.0.1:8790/media/jellyfin", {
        method: "POST",
        headers: {
          authorization: "Bearer " + mediaKey,
          "x-hc-client": client,
          "content-type": "application/json",
        },
        body: JSON.stringify({ action, input }),
        redirect: "error",
        signal: AbortSignal.timeout(14000),
      });
      if (!response.ok) throw Error("Media unavailable");
      return response.json();
    }
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      send(200, await run(dir, payload, media, handler));
    } catch {
      send(400);
    }
  });
}
module.exports = { serve, run, validStream };
if (process.parentPort) {
  const port = process.parentPort;
  let seq = 0;
  const pending = new Map();
  function media(action, input) {
    const lookup = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(lookup);
        reject(Error("Media timeout"));
      }, 16000);
      pending.set(lookup, (value) => {
        clearTimeout(timer);
        pending.delete(lookup);
        resolve(value);
      });
      port.postMessage({ lookup, action, input });
    });
  }
  port.on("message", async ({ data }) => {
    if (data.lookup) return pending.get(data.lookup)?.(data.result);
    try {
      port.postMessage({
        id: data.id,
        result: await run(data.dir, data.payload, media),
      });
    } catch {
      port.postMessage({
        id: data.id,
        result: { error: "A tévé nem érhető el." },
      });
    }
  });
} else if (require.main === module) {
  serve({
    key: process.env.HC_DEVICES_TOKEN,
    mediaKey: process.env.HC_MEDIA_TOKEN,
    dir: path.resolve("state"),
  }).listen(8791, "127.0.0.1");
}
