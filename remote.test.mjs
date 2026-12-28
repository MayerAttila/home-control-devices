import { test } from "node:test";
import assert from "node:assert/strict";
import remote from "./remote.cjs";
test("Remote sends supported LG keys and validates volume, HDMI and app IDs", async () => {
  const log = [];
  const tv = {
    getSocket: async () => ({ send: (...args) => log.push(args) }),
    request: async (...args) => log.push(args),
  };
  for (const value of [
    "UP",
    "DOWN",
    "LEFT",
    "RIGHT",
    "ENTER",
    "BACK",
    "HOME",
  ]) {
    await remote.execute(tv, { kind: "key", value });
    assert.deepEqual(log.pop(), ["button", { name: value }]);
  }
  for (const [kind, value, uri, payload] of [
    ["volume", 0, "audio/setVolume", { volume: 0 }],
    ["volume", 100, "audio/setVolume", { volume: 100 }],
    ["input", "HDMI_2", "tv/switchInput", { inputId: "HDMI_2" }],
    ["launch", "demo.app", "system.launcher/launch", { id: "demo.app" }],
  ]) {
    await remote.execute(tv, { kind, value });
    assert.deepEqual(log.pop(), ["ssap://" + uri, payload]);
  }
  for (const [kind, value] of [
    ["key", "OFF"],
    ["volume", 101],
    ["volume", -1],
    ["volume", 1.3],
    ["launch", "x/y"],
    ["input", "USB"],
  ])
    assert.ok((await remote.execute(tv, { kind, value })).error);
  assert.deepEqual(log, []);
});
test("Application permission denial preserves HDMI inputs and volume", async () => {
  const result = await remote.execute(
    {
      async getPowerState() {
        return { state: "standby" };
      },
      async request(uri) {
        if (uri.endsWith("getVolume"))
          return { volumeStatus: { volume: 12, muted: true } };
        if (uri.endsWith("getExternalInputList"))
          return { devices: [{ id: "HDMI_1" }, { id: "AV" }] };
        throw Error("denied");
      },
    },
    { kind: "catalog" },
  );
  assert.equal(result.power, "standby");
  assert.equal(result.volume, 12);
  assert.equal(result.muted, true);
  assert.equal(result.apps, undefined);
  assert.deepEqual(result.inputs, [{ id: "HDMI_1", name: "HDMI_1" }]);
});
