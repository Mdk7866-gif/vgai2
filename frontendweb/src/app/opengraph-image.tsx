import { ImageResponse } from "next/og";

export const alt = "vgAI2, an AI video creation studio founded by Mujahid Khan";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0f172a", color: "white", padding: 72 }}>
        <div style={{ display: "flex", fontSize: 28, letterSpacing: 4, color: "#c4b5fd" }}>VGAI2</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 72, fontWeight: 700, lineHeight: 1.05 }}>AI video creation studio</div>
          <div style={{ display: "flex", marginTop: 24, fontSize: 32, color: "#cbd5e1" }}>Scripts, scenes, characters, and downloadable assets.</div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "#a78bfa" }}>Founded by Mujahid Khan · vgai2.com</div>
      </div>
    ),
    size,
  );
}
