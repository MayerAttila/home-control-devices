const jellyfin = require("./jellyfin.cjs");
const LG = require("lgtv2");
const { isIPv4 } = require("node:net");
const path = require("node:path");
const { readPower, wakeAndVerify } = require("./power.cjs");
const actions = {
  jellyfinAddress: ["com.webos.applicationManager/getForegroundAppInfo", ""],
  jellyfin: [
    "system.launcher/launch",
    "Jellyfin indítása elfogadva.",
    { id: "org.jellyfin.webos" },
  ],
  netflix: [
    "system.launcher/launch",
    "Netflix indítása elfogadva.",
    { id: "netflix" },
  ],
  pair: ["audio/getVolume", "Párosítva. A tévé elérhető."],
  up: ["audio/volumeUp", "Hangerő növelve."],
  down: ["audio/volumeDown", "Hangerő csökkentve."],
  mute: ["audio/setMute", "Hang elnémítva.", { mute: true }],
  sound: ["audio/setMute", "Hang visszakapcsolva.", { mute: false }],
  off: ["system/turnOff", "Kikapcsolás elfogadva."],
};
const fs = require("node:fs/promises");
const os = require("node:os");
const valid = (mac) =>
  typeof mac === "string" &&
  /^([a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(mac) &&
  mac !== "00:00:00:00:00:00" &&
  !(parseInt(mac.slice(0, 2), 16) & 1);
function broadcast(ip, interfaces = os.networkInterfaces()) {
  const parts = ip.split(".").map(Number);
  for (const nic of Object.values(interfaces).flat()) {
    if (
      nic.internal ||
      nic.family !== "IPv4" ||
      nic.netmask === "255.255.255.255" ||
      nic.netmask === "255.255.255.254"
    )
      continue;
    const mask = nic.netmask.split(".").map(Number),
      addr = nic.address.split(".").map(Number);
    if (parts.every((v, i) => (v & mask[i]) === (addr[i] & mask[i])))
      return parts.map((v, i) => v | (255 - mask[i])).join(".");
  }
  return "255.255.255.255";
}
let busy = false;
module.exports = async function control(
  dir,
  action,
  ip,
  mac,
  Client = LG,
  mediaUrl,
  reconnectJellyfin = jellyfin.reconnect,
  preflight = jellyfin.prepare,
) {
  if (action === "discover")
    return { devices: await require("./discovery.cjs").discover() };
  if (action === "serverStatus") return require("./status.cjs").serverStatus();
  if (busy) return { error: "Várd meg az előző parancs végét." };
  if (
    typeof ip !== "string" ||
    !isIPv4(ip) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
  )
    return { error: "Add meg a TV helyi IPv4-címét." };
  const cache = path.join(dir, "lg-" + ip + ".wake.json");
  const options = {
    host: ip,
    secure: true,
    verifyCert: "tofu",
    keyFile: path.join(dir, "lg-" + ip),
    reconnect: false,
    learnMac: false,
    handshakeTimeout: 6000,
  };
  if (action === "paired" || action === "openMedia") {
    const paired = require("node:fs").existsSync(options.keyFile);
    if (action === "paired") return { paired };
    if (!paired) return { error: "Előbb párosítsd a TV-t." };
  }
  if (action && typeof action === "object")
    return require("./remote.cjs").remote(Client, options, action);
  if (action === "status")
    return require("./status.cjs").status(Client, options);
  busy = true;
  let tv, timer;
  try {
    const launch = action === "jellyfin" || action === "netflix";
    const state = launch ? await readPower(Client, options) : null;
    if (
      action === "wake" ||
      (launch && ["unreachable", "standby", "off"].includes(state))
    ) {
      let saved = [];
      try {
        const parsed = JSON.parse(await fs.readFile(cache, "utf8"));
        if (Array.isArray(parsed)) saved = parsed.filter(valid).slice(0, 2);
      } catch {}
      const addresses = saved.length
        ? saved
        : [typeof mac === "string" ? mac.replaceAll("-", ":") : ""].filter(
            valid,
          );
      if (!addresses.length)
        return {
          error: "Bekapcsolt tévénél kattints a Kapcsolat ellenőrzése gombra.",
        };
      const result = await wakeAndVerify(
        Client,
        options,
        addresses,
        broadcast(ip),
      );
      if (result.error || !launch) return result;
    }
    const target = action === "jellyfin" ? await preflight(ip) : null;
    if (action === "jellyfin" && !target)
      return {
        error:
          "A Jellyfin szerver nem elérhető. Ellenőrizd a szerver hálózati címét, majd próbáld újra.",
      };
    const media = action === "openMedia" && !!mediaUrl;
    if (
      !media &&
      (typeof action !== "string" || !Object.hasOwn(actions, action))
    )
      return { error: "Ismeretlen művelet." };
    const [uri, message, data = {}] = media
      ? ["system.launcher/open", "Lejátszó megnyitva.", { target: mediaUrl }]
      : actions[action];
    tv = new Client(options);
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), 45000);
      tv.on("error", reject);
      tv.once("close", () => reject(new Error("closed")));
      tv.once("connect", () =>
        tv.request("ssap://" + uri, data).then(resolve, reject),
      );
    });
    if (action === "jellyfinAddress")
      return await reconnectJellyfin(tv, ip, { explicit: true });
    if (action === "jellyfin")
      return await reconnectJellyfin(tv, ip, { target, restart: true });
    if (action === "pair") {
      const info = await Promise.race([
        tv
          .request("ssap://com.webos.service.connectionmanager/getinfo")
          .catch(() => null),
        new Promise((resolve) => {
          clearTimeout(timer);
          timer = setTimeout(resolve, 3000);
        }),
      ]);
      const adapters = [info?.wiredInfo, info?.wifiInfo].filter(
        (a) =>
          a &&
          /^([\da-f]{2}[:-]){5}[\da-f]{2}$/i.test(a.macAddress) &&
          !/^00(:00){5}$/.test(a.macAddress),
      );
      const adapter =
        adapters.find((a) => a.ipAddress === ip) ||
        adapters.find((a) => a.state === "connected") ||
        adapters[0];
      const addresses = [
        ...new Set(
          adapters.map((a) => a.macAddress.replaceAll("-", ":")).filter(valid),
        ),
      ];
      if (addresses.length)
        await fs.writeFile(cache, JSON.stringify(addresses), { mode: 0o600 });
      return { message, mac: adapter?.macAddress };
    }
    return { message };
  } catch (e) {
    return {
      error:
        action === "wake"
          ? "Az ébresztőcsomag küldése sikertelen."
          : e.code === "ESSAP"
            ? "A TV elutasította a parancsot."
            : "Nincs visszaigazolás. Ellenőrizd az IP-címet, a hálózatot és a TV párosítási kérését.",
    };
  } finally {
    clearTimeout(timer);
    if (tv) void tv.disconnect().catch(() => {});
    busy = false;
  }
};

module.exports.broadcast = broadcast;
