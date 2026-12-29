import test from "node:test";
import assert from "node:assert/strict";
import jf from "./jellyfin.cjs";
const host = "192.168.1.2",
  ip = "192.168.1.22",
  url = "http://" + host + ":8096";
test("Match only this TV and server", () => {
  const line = " TCP  " + host + ":8096   " + ip + ":40000 ESTABLISHED";
  assert.ok(jf.matches(line, host, ip));
  assert.ok(!jf.matches(line, host, "192.168.1.2"));
  assert.ok(!jf.matches(line.replace("ESTABLISHED", "TIME_WAIT"), host, ip));
});
async function simulate(
  widget,
  online = false,
  appId = "org.jellyfin.webos",
  explicit = false,
) {
  const calls = [];
  const tv = {
    subscribe(uri, cb) {
      cb(null, { currentWidget: widget });
      return "ime";
    },
    unsubscribe(id) {
      calls.push(id);
    },
    async request(uri, data) {
      if (uri.endsWith("getForegroundAppInfo")) return { appId };
      calls.push([uri.split("/").pop(), data]);
    },
  };
  await jf.reconnect(tv, ip, {
    explicit,
    lookup: async () => ({ host, url }),
    active: async () => online,
    sleep: async () => {},
  });
  return calls;
}
const field = { focus: true, contentType: "url" };
test("Fill URL and submit once", async () => {
  assert.deepEqual(await simulate(field), [
    ["insertText", { text: url, replace: true }],
    ["sendEnterKey", undefined],
    "ime",
  ]);
});
test("Leave existing connections and other apps alone", async () => {
  assert.deepEqual(await simulate(field, true), ["ime"]);
  assert.deepEqual(await simulate(field, false, "netflix"), ["ime"]);
});
test("Never type into login fields", async () => {
  assert.deepEqual(await simulate({ ...field, secure: true }), ["ime"]);
  assert.deepEqual(await simulate({ focus: true, contentType: "text" }), [
    "ime",
  ]);
});

test("Explicit rescue fills focused text but never submits ambiguous input", async () => {
  const text = { focus: true, contentType: "text" };
  assert.deepEqual(await simulate(text, false, undefined, true), [
    ["insertText", { text: url, replace: true }],
    "ime",
  ]);
  assert.deepEqual(
    await simulate({ ...text, secure: true }, false, undefined, true),
    ["ime"],
  );
});

test("Waits for the local server with bounded backoff", async () => {
  let attempts = 0;
  const waits = [];
  assert.deepEqual(
    await jf.prepare(
      ip,
      async () => {
        if (++attempts < 3) throw Error();
        return { host, url };
      },
      async (ms) => waits.push(ms),
    ),
    { host, url },
  );
  assert.deepEqual(waits, [800, 2000]);
  assert.equal(
    await jf.prepare(
      ip,
      async () => {
        throw Error();
      },
      async () => {},
    ),
    null,
  );
});
test("Hidden fields are never filled, even in explicit mode", async () => {
  assert.deepEqual(
    await simulate({ ...field, hiddenText: true }, false, undefined, true),
    ["ime"],
  );
});
async function retryScenario(widget, hasSocket = false, success = true) {
  const calls = [];
  let appId = "org.jellyfin.webos",
    launched = false;
  const tv = {
    subscribe(uri, cb) {
      cb(null, { currentWidget: widget });
      return "ime";
    },
    unsubscribe() {},
    async request(uri, data) {
      if (uri.endsWith("getForegroundAppInfo")) return { appId };
      calls.push(uri.split("/").pop());
      if (uri.endsWith("close")) appId = "com.webos.app.home";
      if (uri.endsWith("launch")) {
        launched = true;
        appId = data.id;
      }
    },
  };
  const result = await jf.reconnect(tv, ip, {
    lookup: async () => ({ host, url }),
    active: async () => success && launched,
    hasSocket: async () => hasSocket,
    sleep: async () => {},
    restart: true,
  });
  return { calls, result };
}
test("Only a disconnected native app is relaunched once", async () => {
  const r = await retryScenario({ focus: false });
  assert.deepEqual(r.calls, ["close", "launch"]);
  assert.match(r.result.message, /kapcsolódik/);
  assert.deepEqual((await retryScenario(undefined, false, false)).calls, [
    "close",
    "launch",
  ]);
  assert.deepEqual((await retryScenario({ focus: true })).calls, []);
  assert.deepEqual((await retryScenario(undefined, true)).calls, []);
});

test("A separate Jellyfin host cannot be checked via local sockets", async () => {
  const interfaces = { lan: [{ address: "10.0.0.5" }] };
  assert.equal(jf.localServer("10.0.0.5", interfaces), true);
  assert.equal(jf.localServer(host, interfaces), false);
  assert.deepEqual((await retryScenario(undefined, null, false)).calls, []);
});