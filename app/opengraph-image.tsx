import { ImageResponse } from "next/og";
import { tracks } from "@/data/tracks";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "SysDesign Atlas: interactive system design for senior engineers";

/** Link preview card shown when the site is shared (LinkedIn, X, WhatsApp, Slack). */
export default function OpengraphImage() {
  const lessons = tracks.reduce((n, t) => n + t.topics.length, 0);
  const chips = ["HLD", "LLD", "AI system design", "Deep dives", "Animated videos"];
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px", background: "linear-gradient(135deg, #0b1020 0%, #1b1650 55%, #0b3a4a 100%)", color: "#fff", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ width: 56, height: 56, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 14, background: "linear-gradient(135deg, #5046e5, #0891b2)" }}>
            <div style={{ width: 26, height: 26, background: "#fff", transform: "rotate(45deg)", borderRadius: 3 }} />
          </div>
          <div style={{ fontSize: 38, fontWeight: 700, display: "flex" }}>
            SysDesign<span style={{ color: "#8b83ff", marginLeft: 10 }}>Atlas</span>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.05, display: "flex", flexWrap: "wrap" }}>
            System design,&nbsp;<span style={{ color: "#5eead4" }}>learned by doing.</span>
          </div>
          <div style={{ fontSize: 32, color: "#c7cde0", display: "flex" }}>
            {`${lessons} interactive lessons, playgrounds and narrated videos for senior engineers.`}
          </div>
        </div>
        <div style={{ display: "flex", gap: 14 }}>
          {chips.map((c) => (
            <div key={c} style={{ display: "flex", padding: "10px 20px", borderRadius: 999, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.22)", fontSize: 24 }}>
              {c}
            </div>
          ))}
        </div>
      </div>
    ),
    size
  );
}
