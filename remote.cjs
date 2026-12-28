const fs = require("node:fs");
let session;
function close(s) {
  if (session === s) session = undefined;
  clearTimeout(s.timer);
  void s.tv.disconnect().catch(() => {});
}
function connection(Client, options) {
  if (session && session.key !== options.keyFile) close(session);
  if (!session) {
    const tv = new Client({
      ...options,
      handshakeTimeout: 3500,
      timeout: 4500,
    });
    const s = { key: options.keyFile, tv };
    s.ready = new Promise((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        reject(Error("TV unavailable"));
        if (session === s) close(s);
      };
      const timer = setTimeout(fail, 6000);
      tv.on("error", fail);
      tv.once("close", fail);
      tv.once("connect", () => {
        clearTimeout(timer);
        resolve(tv);
      });
    });
    session = s;
  }
  const s = session;
  clearTimeout(s.timer);
  s.timer = setTimeout(() => close(s), 45000);
  s.timer.unref();
  return s;
}
const keys = ["UP", "DOWN", "LEFT", "RIGHT", "ENTER", "HOME", "BACK"];
const validApp = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/.test(id);
async function catalog(tv) {
  const [audio, input, front, apps, power] = await Promise.allSettled([
    tv.request("ssap://audio/getVolume"),
    tv.request("ssap://tv/getExternalInputList"),
    tv.request("ssap://com.webos.applicationManager/getForegroundAppInfo"),
    tv
      .request("ssap://com.webos.applicationManager/listLaunchPoints")
      .catch(() => tv.request("ssap://com.webos.applicationManager/listApps")),
    tv.getPowerState(),
  ]);
  const level = audio.value?.volumeStatus ?? audio.value;
  const found = apps.value?.launchPoints ?? apps.value?.apps;
  return {
    online: true,
    power: power.value?.state,
    volume: level?.volume,
    muted: level?.mute ?? level?.muted,
    appId: front.value?.appId,
    inputs: input.value?.devices
      ?.filter((d) => /^HDMI_?[1-9]$/.test(d.id))
      .map((d) => ({ id: d.id, name: d.label || d.id })),
    apps: found
      ?.filter((a) => validApp(a.id) && a.visible !== false && !a.systemApp)
      .map((a) => ({ id: a.id, name: String(a.title || a.id) })),
  };
}
async function execute(tv, { kind, value }) {
  switch (kind) {
    case "catalog":
      return catalog(tv);
    case "key": {
      if (!keys.includes(value)) break;
      const socket = await tv.getSocket(
        "ssap://com.webos.service.networkinput/getPointerInputSocket",
      );
      socket.send("button", { name: value });
      return { message: "Gombnyomás elküldve." };
    }
    case "volume":
      if (!Number.isInteger(value) || value < 0 || value > 100) break;
      await tv.request("ssap://audio/setVolume", { volume: value });
      return { volume: value, message: "Hangerő beállítva." };
    case "input":
      if (typeof value !== "string" || !/^HDMI_?[1-9]$/.test(value)) break;
      await tv.request("ssap://tv/switchInput", { inputId: value });
      return { message: "Bemenet kiválasztva." };
    case "launch":
      if (!validApp(value)) break;
      await tv.request("ssap://system.launcher/launch", { id: value });
      return { message: "Indítás elfogadva." };
  }
  return { error: "Érvénytelen távirányító-parancs." };
}
async function remote(Client, options, command) {
  if (!fs.existsSync(options.keyFile))
    return { paired: false, error: "Először párosítsd a tévét." };
  let s;
  try {
    s = connection(Client, options);
    const tv = await s.ready;
    return await execute(tv, command);
  } catch (e) {
    if (s && session === s && e.code !== "ESSAP") close(s);
    return {
      online: false,
      error:
        e.code === "ESSAP"
          ? "A tévé elutasította a parancsot."
          : "A tévé nem elérhető. Ellenőrizd a kapcsolatot.",
    };
  }
}
module.exports = { remote, execute };
