import React, { useMemo, useState } from "react";
import { useT } from "../../i18n/languageContext";
import { num } from "../../engine/format";
import PartViewer from "./viewer/PartViewer";
import FacePanel from "./viewer/FacePanel";
import { partColor } from "./viewer/partColors";
import { T_ACROSS, T_NONE, T_OTHER, T_SHEET, thicknessColor } from "./viewer/thicknessColors";
import "./viewer/viewer.css";

// The STEP file in 3D, shown right under its details in the STEP window:
// views, dimension arrows, click a face to measure it (Ctrl+click adds),
// colours by CAD colour, body or measured thickness. Loaded only when the
// window opens (three.js is big).
const StepViewer3D = ({ result }) => {
  const { t } = useT();
  const vt = (key, vars) => t(`step.${key}`, vars);
  const fmt = (value, digits = 0) => num(value, digits);
  const [selection, setSelection] = useState([]);
  const [showDims, setShowDims] = useState(true);
  const [colorMode, setColorMode] = useState("cad");

  const bodies = result?.bodies ?? [];
  // Memoised: a new list would rebuild the whole 3D scene
  const items = useMemo(
    () =>
      (result?.bodies ?? []).map((b, i) => {
        const sheet = b.thickness_map?.value;
        return {
          mesh: b.mesh,
          color: partColor(i),
          faded: !b.counted,
          // each body against its own sheet thickness
          tColor: (face) => (sheet == null ? T_NONE : thicknessColor(face.thickness_mm, sheet)),
        };
      }),
    [result]
  );
  const mode = colorMode === "cad" && !result?.has_cad_colors ? "body" : colorMode;

  return (
    <div className="step-viewer step-viewer--inline">
      <div className="viewer-head">
        <h2>{vt("view3d")}</h2>
        <div className="viewer-toggles">
          <label>
            <input type="checkbox" checked={showDims} onChange={(event) => setShowDims(event.target.checked)} />
            {vt("showDims")}
          </label>
          <label>
            {vt("colorMode")}
            <select value={mode} onChange={(event) => setColorMode(event.target.value)}>
              {result?.has_cad_colors && <option value="cad">{vt("cadColors")}</option>}
              <option value="body">{vt("bodyColors")}</option>
              <option value="thickness">{vt("thicknessColors")}</option>
            </select>
          </label>
        </div>
      </div>
      <p className="pick-help">{vt("pickHelp")}</p>
      <PartViewer
        items={items}
        box={result?.total?.oriented_bbox_mm}
        showDims={showDims}
        colorMode={mode}
        selection={selection}
        onSelect={setSelection}
        fmt={fmt}
        t={vt}
      />
      {mode === "thickness" && (
        <div className="t-legend">
          <span>
            <span className="swatch" style={{ background: T_SHEET }} />
            {vt("thickLegendSheet")}
          </span>
          <span>
            <span className="swatch" style={{ background: T_OTHER }} />
            {vt("thickLegendOther")}
          </span>
          <span>
            <span className="swatch" style={{ background: T_ACROSS }} />
            {vt("thickLegendAcross")}
          </span>
          <span>
            <span className="swatch" style={{ background: T_NONE }} />
            {vt("thickLegendNone")}
          </span>
        </div>
      )}
      <FacePanel selection={selection} bodies={bodies} fmt={fmt} t={vt} onClear={() => setSelection([])} />
    </div>
  );
};

export default StepViewer3D;
