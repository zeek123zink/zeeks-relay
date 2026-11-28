// ZEEKS RELAY - tiny server for the CONTROL tab (HOST / FOLLOW). No packages needed.
//   run:   node zeeks_relay.js            (port 8787, or  PORT=9000 node zeeks_relay.js)
//   then put its address in the script's CONTROL tab (or RELAY_URL at the top of the Lua file).
// The first host to push into a room sets that room's password; only that password can push later.
// Followers only need the room name, and they must turn FOLLOW on themselves.
const http = require("http");
const PORT = process.env.PORT || 8787;
const rooms = new Map();

function getRoom(name) {
  let r = rooms.get(name);
  if (!r) { r = { pass: null, seq: 0, state: null, events: [], waiters: new Set() }; rooms.set(name, r); }
  return r;
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://relay");
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };

  if (req.method === "POST" && url.pathname === "/push") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 200000) req.destroy(); });
    req.on("end", () => {
      let m;
      try { m = JSON.parse(body); } catch { return send(400, { error: "bad json" }); }
      if (typeof m.room !== "string" || !m.room || typeof m.pass !== "string" || !m.pass)
        return send(400, { error: "room and pass required" });
      if (m.kind !== "state" && m.kind !== "announce") return send(400, { error: "bad kind" });
      const r = getRoom(m.room);
      if (r.pass === null) r.pass = m.pass;
      if (r.pass !== m.pass) return send(403, { error: "wrong password" });
      const ev = { seq: ++r.seq, kind: m.kind, data: m.data };
      if (m.kind === "state") r.state = ev;
      r.events.push(ev);
      if (r.events.length > 50) r.events.shift();
      for (const wake of r.waiters) wake();
      send(200, { ok: true, seq: r.seq });
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/poll") {
    const room = url.searchParams.get("room");
    const since = parseInt(url.searchParams.get("since") || "0", 10) || 0;
    if (!room) return send(400, { error: "room required" });
    const r = getRoom(room);
    // first poll (since 0) gets the latest settings; later polls get everything newer
    const collect = () => (since === 0 ? (r.state ? [r.state] : []) : r.events.filter((e) => e.seq > since));
    const now = collect();
    if (now.length) return send(200, { seq: r.seq, events: now });
    // long poll: hold the request until something arrives (instant delivery to followers)
    let done = false;
    const finish = (events) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      r.waiters.delete(wake);
      send(200, { seq: r.seq, events });
    };
    const wake = () => { const ev = collect(); if (ev.length) finish(ev); };
    const timer = setTimeout(() => finish([]), 20000);
    r.waiters.add(wake);
    req.on("close", () => { done = true; clearTimeout(timer); r.waiters.delete(wake); });
    return;
  }

  send(404, { error: "not found" });
}).listen(PORT, () => console.log("zeeks relay listening on port " + PORT));
