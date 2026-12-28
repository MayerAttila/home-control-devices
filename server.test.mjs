import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, serve, validStream } from "./server.cjs";
import media from "./media.cjs";
test("Only private stream URLs from the PC media server are accepted", () => {
  const token = "a".repeat(48);
  assert.ok(validStream("http://192.168.1.20:51234/" + token + "/"));
  for (const host of [
    "127.0.0.1",
    "example.com",
    "user@192.168.1.20",
    "8.8.8.8",
  ])
    assert.ok(!validStream("http://" + host + ":51234/" + token + "/"));
});
test("Media context stays with the requesting client", async () => {
  const ids = await Promise.all(
    ["a", "b"].map((id) =>
      run(
        ".",
        { action: "serverStatus" },
        async () => id,
        async () => {
          await new Promise((r) => setImmediate(r));
          return media.request("serverStatus");
        },
      ),
    ),
  );
  assert.deepEqual(ids, ["a", "b"]);
});
test("Loopback HTTP rejects missing authentication and invalid commands", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hc-tv-"));
  const key = "x".repeat(40);
  const server = serve({ dir, key, mediaKey: "y".repeat(40) });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + server.address().port + "/devices/tv";
  const send = (action, headers) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ action, ip: "192.168.1.10" }),
    });
  const headers = {
    authorization: "Bearer " + key,
    "x-hc-client": "a".repeat(64),
  };
  assert.equal((await send("paired", {})).status, 401);
  assert.equal(
    (await send("paired", { ...headers, origin: "http://example.org" })).status,
    401,
  );
  assert.deepEqual(await (await send("paired", headers)).json(), {
    paired: false,
  });
  assert.ok((await (await send("bogus", headers)).json()).error);
});
