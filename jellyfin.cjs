const { execFile } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const { setTimeout: wait } = require("node:timers/promises");
const path = require("node:path");
const appId = "org.jellyfin.webos";

async function server(ip) {
  const target = await require("./media.cjs").request("serverStatus", { ip });
  if (
    !target.online ||
    ["127.0.0.1", "localhost"].includes(target.host) ||
    !/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(target.url)
  )
    throw Error("offline");
  return target;
}
function matches(output, host, ip) {
  return output.split("\n").some((line) => {
    const [protocol, local, remote, state] = line.trim().split(/\s+/);
    return (
      protocol === "TCP" &&
      local === host + ":8096" &&
      remote?.startsWith(ip + ":") &&
      state === "ESTABLISHED"
    );
  });
}
function localServer(host, interfaces = require("node:os").networkInterfaces()) {
  return Object.values(interfaces).some((entries) =>
    entries?.some((entry) => entry.address === host),
  );
}
async function connected(host, ip) {
  if (!localServer(host)) return null;
  if (process.platform !== "win32" || !process.parentPort) return null;
  const { stdout } = await run(
    path.join(process.env.SystemRoot, "System32", "netstat.exe"),
    ["-an", "-p", "tcp"],
    { windowsHide: true, timeout: 2500, maxBuffer: 4194304 },
  );
  return matches(stdout, host, ip);
}
async function prepare(ip, lookup = server, sleep = wait) {
  for (const delay of [0, 800, 2000]) {
    if (delay) await sleep(delay);
    try {
      return await lookup(ip);
    } catch {}
  }
  return null;
}
async function live(host, ip) {
  // HTTP keep-alive sockets can outlive the webOS app.
  const online = await require("./media.cjs")
    .request("webosOnline", { ip })
    .then((r) => r.online ?? null)
    .catch(() => null);
  return online ?? connected(host, ip);
}
async function reconnect(
  tv,
  ip,
  {
    lookup = server,
    active = live,
    sleep = wait,
    explicit = false,
    target,
    restart = false,
    hasSocket = connected,
  } = {},
) {
  target ??= await prepare(ip, lookup, sleep);
  if (!target)
    return { error: "A tévéhez beállított Jellyfin-szerver nem érhető el." };
  const { host, url } = target;
  const front = async () =>
    (
      await tv.request(
        "ssap://com.webos.applicationManager/getForegroundAppInfo",
      )
    ).appId;
  const ok = { message: "A tévé kapcsolódik a helyi Jellyfin szerverhez." };
  const manual = {
    message:
      "A tévén ellenőrizd az automatikus csatlakozás jelölőnégyzetét, majd válaszd a Connect gombot. Szerver: " +
      url,
  };
  let widget, subscription;
  try {
    subscription = tv.subscribe(
      "ssap://com.webos.service.ime/registerRemoteKeyboard",
      (err, event) => {
        widget = err ? null : event?.currentWidget;
      },
    );
    for (let pass = 0; pass < 2; pass++) {
      let seen = false;
      for (const delay of explicit
        ? [500]
        : [900, 1200, 1800, 2600, 3500, 4500]) {
        await sleep(delay);
        const current = await front();
        if (current !== appId) {
          if (seen || explicit)
            return { message: "A Jellyfin már nincs előtérben." };
          continue;
        }
        seen = true;
        if (await active(host, ip)) return ok;
        const allowed = () =>
          widget?.focus === true &&
          !widget.secure &&
          !widget.hiddenText &&
          !widget.isPassword &&
          (isUrl(widget) ||
            (explicit && /^(text)?$/i.test(widget.contentType || "")));
        if (allowed() && (await front()) === appId && allowed()) {
          await tv.request("ssap://com.webos.service.ime/insertText", {
            text: url,
            replace: true,
          });
          if ((await front()) === appId && isUrl(widget))
            await tv.request("ssap://com.webos.service.ime/sendEnterKey");
          for (const delay of [1500, 3000, 4500]) {
            await sleep(delay);
            if (await active(host, ip)) return ok;
          }
          return {
            message:
              "Szervercím elküldve. Jelöld be az automatikus csatlakozást, majd válaszd a Connect gombot.",
          };
        }
      }
      if (explicit)
        return {
          error:
            "Kattints a tévén a Jellyfin szervercímmezőjébe, majd próbáld újra.",
        };
      if (pass || !restart || !seen || widget?.focus) break;
      // Retry native auto-connect once. Never send blind keys or toggle its checkbox.
      if (
        !(await prepare(ip, lookup, sleep)) ||
        (await front()) !== appId ||
        widget?.focus
      )
        break;
      if (await active(host, ip)) return ok;
      if (
        // A remote server's sockets are invisible here. Only retry a known disconnection.
        (await hasSocket(host, ip)) !== false ||
        (await front()) !== appId ||
        widget?.focus
      )
        break;
      await tv.request("ssap://system.launcher/close", { id: appId });
      await sleep(2500);
      if (![appId, "com.webos.app.home"].includes(await front())) break;
      await tv.request("ssap://system.launcher/launch", { id: appId });
    }
    return manual;
  } catch {
    return manual;
  } finally {
    if (subscription) tv.unsubscribe(subscription);
  }
}
function isUrl(widget) {
  return (
    widget?.focus === true &&
    !widget.secure &&
    !widget.hiddenText &&
    !widget.isPassword &&
    /^(url|uri)$/i.test(widget.contentType)
  );
}
module.exports = { reconnect, prepare, matches, server, connected, localServer };
