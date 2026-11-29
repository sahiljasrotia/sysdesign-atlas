import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon (iOS / Android): the brand diamond on the indigo→teal gradient. */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(135deg, #5046e5, #0891b2)" }}>
        <div style={{ width: 96, height: 96, background: "#fff", transform: "rotate(45deg)", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 6 }}>
          <div style={{ width: 40, height: 40, background: "linear-gradient(135deg, #5046e5, #0891b2)", borderRadius: 3 }} />
        </div>
      </div>
    ),
    size
  );
}
