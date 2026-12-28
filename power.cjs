const { setTimeout: wait } = require("node:timers/promises");
async function readPower(Client, options) {
  const tv = new Client({ ...options, handshakeTimeout: 2300, timeout: 2500 });
  let timer;
  try {
    return await new Promise((resolve) => {
      timer = setTimeout(() => resolve("unreachable"), 3500);
      tv.on("error", () => resolve("unreachable"));
      tv.once("close", () => resolve("unreachable"));
      tv.once("connect", async () => {
        try {
          const { state } = await tv.getPowerState();
          resolve(state);
        } catch {
          resolve("unknown");
        }
      });
    });
  } finally {
    clearTimeout(timer);
    void tv.disconnect().catch(() => {});
  }
}
async function wakeAndVerify(
  Client,
  options,
  addresses,
  address,
  sleep = wait,
) {
  let sent = false,
    state;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt < 3) {
      try {
        await Client.wake(addresses, { address, count: 3, interval: 150 });
        sent = true;
      } catch {
        if (!sent && attempt === 2)
          return { error: "Nem sikerült elküldeni az ébresztőcsomagot." };
      }
    }
    await sleep(attempt === 0 ? 1000 : 2000);
    state = await readPower(Client, options);
    if (state === "on" || state === "screen_saver")
      return {
        message: "A tévé bekapcsolt állapotban van. A webOS visszaigazolta.",
      };
    if (state === "screen_off")
      return { error: "A tévé elérhető, de a képernyője ki van kapcsolva." };
    if (state === "unknown")
      return { error: "A tévé elérhető, de nem igazolta a bekapcsolást." };
  }
  return {
    error:
      "A tévé nem igazolta a bekapcsolást. Ellenőrizd a hálózati ébresztést és a Wi-Fi-kapcsolatot.",
  };
}
module.exports = { readPower, wakeAndVerify };
