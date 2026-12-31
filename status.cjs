const fs = require("node:fs");
async function serverStatus() {
  try {
    const { online } = await require("./media.cjs").request("serverStatus");
    if (typeof online === "boolean") return { online };
    return { error: "A Jellyfin állapota nem ellenőrizhető." };
  } catch {
    return { error: "A Jellyfin állapota nem ellenőrizhető." };
  }
}
async function status(Client, options) {
  if (!fs.existsSync(options.keyFile)) return { paired: false };
  const tv = new Client({ ...options, handshakeTimeout: 2500, timeout: 2500 });
  let timer;
  try {
    return await new Promise((resolve) => {
      const offline = () => resolve({ paired: true, online: false });
      timer = setTimeout(offline, 4500);
      tv.on("error", offline);
      tv.once("close", offline);
      tv.once("connect", async () => {
        const [audio, app, power] = await Promise.allSettled([
          tv.request("ssap://audio/getVolume"),
          tv.request(
            "ssap://com.webos.applicationManager/getForegroundAppInfo",
          ),
          tv.getPowerState(),
        ]);
        const level = audio.value?.volumeStatus ?? audio.value;
        resolve({
          paired: true,
          online: true,
          power: power.value?.state,
          volume: level?.volume,
          muted: level?.mute ?? level?.muted,
          appId: app.value?.appId,
        });
      });
    });
  } finally {
    clearTimeout(timer);
    void tv.disconnect().catch(() => {});
  }
}
module.exports = { status, serverStatus };
