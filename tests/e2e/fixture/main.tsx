import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Artboard,
  Barcode,
  DeclarationList,
  Dieline,
  enableAutomation,
  InkProvider,
  Line,
  MandatoryText,
  Panel,
  registerFont,
  type InkMap,
} from "../../../src/index.js";

const inks: InkMap = {
  black: { cmyk: [0, 0, 0, 100], preview: "#000000" },
  brand: { cmyk: [0, 90, 80, 5], preview: "#d42a2a" },
  white: { type: "spot", separation: "White", cmyk: [0, 0, 0, 0], preview: "#fefefe" },
  dieline: { type: "spot", separation: "CutContour", cmyk: [0, 100, 0, 0], preview: "#ff00ff", technical: true, overprint: true },
};

const ingredients = [
  { name: "Sugar" },
  { name: "Hazelnuts", highlight: true, percent: 13 },
  { name: "Skimmed milk powder", highlight: "milk" },
  { name: "Cocoa" },
];

function App() {
  const variant = new URLSearchParams(location.search).get("variant") ?? "ok";
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    Promise.all([
      registerFont({ family: "Inter", weight: 400, src: "/inter-400.woff" }),
      registerFont({ family: "Inter", weight: 700, src: "/inter-700.woff" }),
    ]).then(() => setFonts(true));
  }, []);
  useEffect(() => (fonts ? enableAutomation() : undefined), [fonts]);
  return (
    <InkProvider inks={inks} maxInks={3}>
      <style>{`@font-face{font-family:Inter;font-weight:400;src:url(/inter-400.woff)}@font-face{font-family:Inter;font-weight:700;src:url(/inter-700.woff)}`}</style>
      <Artboard id="front" trim={[100, 70]} largestSurfaceCm2={70} style={{ fontFamily: "Inter" }}>
        <Dieline src="/die.svg" print />
        <Panel name="front" x={0} y={0} width={100} height={70} background="brand" bleed underprint="white" underprintChoke={0.2} face="main" padding={6} gap={2}>
          <MandatoryText role="name" ink="paper" size={variant === "bad" ? 4 : 14} weight={700}>
            Hazelnut spread
          </MandatoryText>
          <MandatoryText role="netQuantity" ink="paper" size={18}>
            400 g
          </MandatoryText>
        </Panel>
      </Artboard>
      <Artboard id="back" trim={[100, 70]} largestSurfaceCm2={70} style={{ fontFamily: "Inter" }}>
        <Panel name="back" x={5} y={5} width={90} height={60} gap={1}>
          <DeclarationList items={ingredients} locale="en" preset="ingredients" size={8} />
          <Line thickness={0.5} />
          <div style={{ display: "flex", gap: "4mm", alignItems: "flex-start" }}>
            <Barcode type="ean13" value={variant === "bad" ? "4006381333932" : "4006381333931"} magnification={0.9} />
            <Barcode type="qr" value="https://id.gs1.org/01/04006381333931" moduleSize={0.5} />
          </div>
        </Panel>
      </Artboard>
    </InkProvider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
