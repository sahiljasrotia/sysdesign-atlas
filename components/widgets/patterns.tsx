"use client";

import { useState } from "react";
import { Slider, Stat, Hint, fmt } from "./ui";

type Mode = "poll" | "long" | "sse" | "ws";
const MODES: [Mode, string][] = [["poll", "Short polling"], ["long", "Long polling"], ["sse", "Server-Sent Events"], ["ws", "WebSocket"]];

/** Analytic comparison of real-time delivery mechanisms. */
export function RealtimeSim() {
  const [clients, setClients] = useState(100000);
  const [rate, setRate] = useState(0.2); // updates per second per client
  const [interval, setInterval] = useState(5); // polling interval (s)
  const [rtt, setRtt] = useState(80); // ms

  const calc = (m: Mode) => {
    const pEmpty = Math.exp(-rate * interval);
    if (m === "poll") return { rps: clients / interval, latency: (interval * 1000) / 2 + rtt, open: 0, wasted: pEmpty, push: false, dir: "client → server" };
    if (m === "long") return { rps: clients * Math.max(rate, 1 / 30), latency: rtt * 1.5, open: clients, wasted: rate < 1 / 30 ? 1 - rate * 30 : 0, push: true, dir: "server → client (re-request after each)" };
    if (m === "sse") return { rps: 0, latency: rtt / 2, open: clients, wasted: 0, push: true, dir: "server → client only" };
    return { rps: 0, latency: rtt / 2, open: clients, wasted: 0, push: true, dir: "bidirectional" };
  };
  const rows = MODES.map(([m, l]) => ({ m, l, ...calc(m) }));
  const maxRps = Math.max(1, ...rows.map((r) => r.rps));
  const maxLat = Math.max(...rows.map((r) => r.latency));

  return (
    <div className="widget">
      <div className="w-sliders w-grid2">
        <Slider label="Connected clients" value={clients} min={1000} max={1000000} step={1000} onChange={setClients} />
        <Slider label="Updates per client" value={rate} min={0.01} max={5} step={0.01} onChange={setRate} suffix="/s" />
        <Slider label="Polling interval" value={interval} min={1} max={60} onChange={setInterval} suffix=" s" />
        <Slider label="Network round trip" value={rtt} min={10} max={400} step={10} onChange={setRtt} suffix=" ms" />
      </div>
      <table className="cs-table">
        <thead><tr><th>mechanism</th><th>HTTP requests/s</th><th>time to see an update</th><th>open connections</th><th>empty responses</th><th>direction</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.m}>
              <td style={{ textAlign: "left" }}><b>{r.l}</b></td>
              <td><div className="w-bar"><div style={{ width: `${(r.rps / maxRps) * 100}%`, background: "var(--accent)" }} /></div>{fmt(r.rps)}</td>
              <td><div className="w-bar"><div style={{ width: `${(r.latency / maxLat) * 100}%`, background: "#b8862b" }} /></div>{r.latency >= 1000 ? `${(r.latency / 1000).toFixed(1)} s` : `${Math.round(r.latency)} ms`}</td>
              <td>{fmt(r.open)}</td>
              <td className={r.wasted > 0.5 ? "cs-stale" : ""}>{Math.round(r.wasted * 100)}%</td>
              <td className="small">{r.dir}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="w-stats">
        <Stat label="polling load vs push" value={`${fmt(clients / interval)} req/s vs ~0`} tone="accent" />
        <Stat label="connections to hold for push" value={fmt(clients)} />
        <Stat label="servers @ 50K conns each" value={Math.ceil(clients / 50000)} />
      </div>
      <Hint>Polling is simple and cache-friendly but wastes requests and adds latency. Push (SSE/WebSocket) is fast but you must hold millions of connections and route each message to the right server (pub/sub fan-out, sticky routing).</Hint>
    </div>
  );
}
