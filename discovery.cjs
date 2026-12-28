const dgram = require("node:dgram");
const os = require("node:os");
const { isIPv4 } = require("node:net");
const target = "urn:lge-com:service:webos-second-screen:1";
const renderer = "urn:schemas-upnp-org:device:mediarenderer:1";
const local = (ip) =>
  isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function parse(text, ip) {
  if (!local(ip) || text.length > 8192 || !/^HTTP\/1\.[01] 200\b/i.test(text))
    return;
  const field = (name) =>
    text
      .match(new RegExp("^" + name + ":[ \\t]*([^\\r\\n]+)", "im"))?.[1]
      .trim();
  const type = field("st")?.toLowerCase();
  if (type !== target && type !== renderer) return;
  const id = field("usn")?.split("::")[0];
  const device = {
    fallback: type === renderer,
    ip,
    id: /^uuid:[a-z0-9-]{4,90}$/i.test(id) ? id : ip,
    name: "LG webOS",
  };
  try {
    const u = new URL(field("location"));
    if (
      u.protocol === "http:" &&
      u.hostname === ip &&
      !u.username &&
      !u.password
    )
      device.location = u.href;
  } catch {}
  return device;
}
async function describe({ location, fallback, ...device }) {
  let verified = !fallback;
  if (location)
    try {
      const response = await fetch(location, {
        redirect: "error",
        signal: AbortSignal.timeout(1400),
      });
      let xml = "";
      for await (const chunk of response.body) {
        xml += Buffer.from(chunk).toString();
        if (xml.length > 65536) break;
        const name = xml
          .match(/<friendlyName>([^<]{1,120})<\/friendlyName>/i)?.[1]
          .trim();
        if (
          fallback &&
          (/webos/i.test(xml) ||
            (/<manufacturer>LG/i.test(xml) && /LG.*TV/i.test(name)))
        )
          verified = true;
        if (name && verified) {
          device.name = name.replaceAll("&amp;", "&");
          break;
        }
      }
    } catch {}
  return verified ? device : null;
}
function search(address, found) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const finish = () => {
      clearTimeout(timer);
      try {
        socket.close();
      } catch {}
      resolve();
    };
    const timer = setTimeout(finish, 2600);
    socket.once("error", finish);
    socket.on("message", (msg, peer) => {
      const item = parse(msg.toString(), peer.address);
      if (item && found.size < 40 && (!item.fallback || !found.has(item.ip)))
        found.set(item.ip, item);
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(1);
        const packet = [
          "M-SEARCH * HTTP/1.1",
          "HOST: 239.255.255.250:1900",
          'MAN: "ssdp:discover"',
          "MX: 2",
          "ST: " + target,
          "",
          "",
        ].join("\r\n");
        socket.send(
          packet.replace(target, "urn:schemas-upnp-org:device:MediaRenderer:1"),
          1900,
          "239.255.255.250",
        );
        socket.send(packet, 1900, "239.255.255.250");
      } catch {
        finish();
      }
    });
  });
}
const dns = require("dns-packet");
const services = ["_airplay._tcp.local", "_googlecast._tcp.local"];
function parseMdns(message, ip) {
  if (!local(ip) || message.length > 16384) return;
  try {
    const packet = dns.decode(message);
    if (packet.type !== "response") return;
    const records = [...packet.answers, ...packet.additionals];
    for (const r of records) {
      if (r.type !== "PTR" || !services.includes(r.name.toLowerCase()))
        continue;
      const instance = r.data;
      if (!instance.toLowerCase().endsWith("." + r.name.toLowerCase()))
        continue;
      const txt =
        records.find((t) => t.type === "TXT" && t.name === instance)?.data ||
        [];
      const fields = txt.map((b) => b.toString());
      const label =
        fields.find((t) => t.startsWith("fn="))?.slice(3) ||
        instance.slice(0, -r.name.length - 1);
      const model = fields.find((t) => t.startsWith("md=")) || "";
      if (!/webos|\bLG\b.{0,30}\bTV\b/i.test(label + " " + model)) continue;
      return { ip, id: ip, name: label.slice(0, 100) };
    }
  } catch {}
}
function searchMdns(address, results) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const finish = () => {
      clearTimeout(timer);
      try {
        socket.close();
      } catch {}
      resolve();
    };
    const timer = setTimeout(finish, 2600);
    socket.once("error", finish);
    socket.on("message", (msg, peer) => {
      if (peer.port !== 5353) return;
      const tv = parseMdns(msg, peer.address);
      if (tv && results.size < 40) results.set(tv.ip, tv);
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(255);
        for (const name of services)
          socket.send(
            dns.encode({ type: "query", questions: [{ name, type: "PTR" }] }),
            5353,
            "224.0.0.251",
          );
      } catch {
        finish();
      }
    });
  });
}

let pending;
async function scan() {
  const found = new Map();
  const interfaces = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => !i.internal && local(i.address));
  const mdns = new Map();
  await Promise.all(
    interfaces.flatMap((i) => [
      search(i.address, found),
      searchMdns(i.address, mdns),
    ]),
  );
  const devices = await Promise.all([...found.values()].map(describe));
  for (const d of devices.filter(Boolean)) {
    const alt = mdns.get(d.ip);
    if (alt && d.name === "LG webOS") d.name = alt.name;
    mdns.set(d.ip, d);
  }
  return [...new Map([...mdns.values()].map((d) => [d.id, d])).values()];
}
module.exports = {
  parse,
  parseMdns,
  discover: () => (pending ??= scan().finally(() => (pending = undefined))),
};
