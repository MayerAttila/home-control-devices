import assert from "node:assert/strict";
import control from "./tv.cjs";
import os from "node:os";
import { mock } from "node:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "lg-test-"));
const calls = [];
class FakeTV extends EventEmitter {
  constructor() {
    super();
    queueMicrotask(() => this.emit("connect"));
  }
  async request(uri, data) {
    if (uri.endsWith("connectionmanager/getinfo"))
      return {
        wiredInfo: { macAddress: "10:22:33:44:55:66" },
        wifiInfo: { macAddress: "AA:BB:CC:DD:EE:FF" },
      };
    calls.push([uri, data]);
  }
  async getPowerState() {
    return { state: "on" };
  }
  async disconnect() {}
  static async wake(mac) {
    calls.push(mac);
  }
}
const reconnectJellyfin = async () => ({ message: "connected" });
const preflight = async () => ({
  host: "192.168.1.2",
  url: "http://192.168.1.2:8096",
});
const send = (action, ip = "192.168.1.50", mac = "") =>
  control(
    dir,
    action,
    ip,
    mac,
    FakeTV,
    undefined,
    reconnectJellyfin,
    preflight,
  );
assert.ok((await send("pair", "8.8.8.8")).error);
assert.ok((await send("wake")).error);
assert.ok((await send("unknown")).error);
for (const action of ["pair", "up", "down", "mute", "sound", "off"])
  assert.ok((await send(action)).message);
const interfaces = mock.method(os, "networkInterfaces", () => ({
  lan: [
    {
      family: "IPv4",
      internal: false,
      address: "192.168.1.2",
      netmask: "255.255.255.0",
    },
  ],
}));
try {
  assert.ok((await send("wake", undefined, "AA-BB-CC-DD-EE-FF")).message);
} finally {
  interfaces.mock.restore();
}
assert.deepEqual(calls, [
  ["ssap://audio/getVolume", {}],
  ["ssap://audio/volumeUp", {}],
  ["ssap://audio/volumeDown", {}],
  ["ssap://audio/setMute", { mute: true }],
  ["ssap://audio/setMute", { mute: false }],
  ["ssap://system/turnOff", {}],
  ["10:22:33:44:55:66", "AA:BB:CC:DD:EE:FF"],
]);

import discovery from "./discovery.cjs";
const packet =
  "HTTP/1.1 200 OK\r\nST: urn:lge-com:service:webos-second-screen:1\r\nUSN: uuid:demo-1234::test\r\nLOCATION: http://192.168.1.50:1234/device.xml\r\n";
assert.equal(discovery.parse(packet, "192.168.1.50").id, "uuid:demo-1234");
assert.equal(discovery.parse(packet, "192.168.1.51").location, undefined);
assert.equal(discovery.parse(packet, "8.8.8.8"), undefined);
assert.equal(
  discovery.parse(packet.replace("webos", "other"), "192.168.1.50"),
  undefined,
);
assert.equal((await send("pair")).mac, "10:22:33:44:55:66");

import dns from "dns-packet";
const airplay = (name) =>
  dns.encode({
    type: "response",
    answers: [
      {
        type: "PTR",
        name: "_airplay._tcp.local",
        data: name + "._airplay._tcp.local",
        ttl: 120,
      },
    ],
  });
assert.equal(
  discovery.parseMdns(airplay("[LG] webOS TV"), "192.168.1.50").name,
  "[LG] webOS TV",
);
assert.equal(
  discovery.parseMdns(airplay("Speaker"), "192.168.1.50"),
  undefined,
);
assert.equal(
  discovery.parseMdns(Buffer.from("invalid"), "192.168.1.50"),
  undefined,
);

assert.equal(
  control.broadcast("192.168.1.50", {
    lan: [{ family: "IPv4", address: "192.168.1.2", netmask: "255.255.255.0" }],
  }),
  "192.168.1.255",
);
rmSync(dir, { recursive: true });
import power from "./power.cjs";
const states = ["standby", "standby", "on"];
let packets = 0;
class SlowTV extends FakeTV {
  static async wake() {
    packets++;
  }
  async getPowerState() {
    return { state: states.shift() ?? "standby" };
  }
}
const verify = () =>
  power.wakeAndVerify(SlowTV, {}, [], "broadcast", async () => {});
assert.ok((await verify()).message);
assert.equal(packets, 3);
assert.ok((await verify()).error);
assert.equal(packets, 6);
for (const [action, id] of [
  ["jellyfin", "org.jellyfin.webos"],
  ["netflix", "netflix"],
]) {
  calls.length = 0;
  assert.ok((await send(action)).message);
  assert.deepEqual(calls, [["ssap://system.launcher/launch", { id }]]);
  calls.length = 0;
  class SleepingTV extends FakeTV {
    async getPowerState() {
      return { state: calls.length ? "on" : "standby" };
    }
  }
  assert.ok(
    (
      await control(
        dir,
        action,
        "192.168.1.51",
        "AA:BB:CC:DD:EE:FF",
        SleepingTV,
        undefined,
        reconnectJellyfin,
        preflight,
      )
    ).message,
  );
  assert.deepEqual(calls, [
    ["AA:BB:CC:DD:EE:FF"],
    ["ssap://system.launcher/launch", { id }],
  ]);
}
