import React from "react";
import { useT } from "../../i18n/languageContext";
import { num, parseNum } from "../../engine/format";
import { densityOf } from "../../engine/defaults";
import { drawingMismatches, stepWeight } from "../../state/stepParts";
import { partFromExtraction } from "../../state/fromExtraction";
import "./stepCard.css";

// One part's STEP file, in the STEP window (StepDialog): the exact values
// it gave (the form already holds them), how they compare with the old
// Excel formula and where the drawing says something else. The 3D view
// follows right under it in the window. Kept short on purpose - the user
// slimmed the test page to exactly this.
const StepCard = ({ process, part, parts, settings, onPart, onAssign, onKeep }) => {
  const { t } = useT();
  const step = part.step;
  const ts = (key, vars) => t(`step.${key}`, vars);

  const weight = stepWeight(process, part, step, settings);
  const materialKey = process === "ktl" ? "steel" : part.material || "steel";
  const density = process === "ktl" ? settings.densitySteel : densityOf(part.material, settings.densitySteel);
  // The old Excel way: 2 x weight / (density x thickness) = 2 x volume /
  // thickness - only front and back of a flat sheet
  const excelArea = step.thicknessMm > 0 && step.volumeMm3 > 0 ? (2 * step.volumeMm3) / step.thicknessMm : null;
  const diff = excelArea ? ((step.surfaceMm2 - excelArea) / excelArea) * 100 : null;
  const surfaceText = process === "ktl" ? `${num(step.surfaceMm2, 0)} mm²` : `${num(step.surfaceMm2 / 100, 0)} cm² (${num(step.surfaceMm2, 0)} mm²)`;

  const verdict = step.verdict;
  const thickNote =
    verdict === "sure"
      ? step.bendPairs > 0
        ? ts("thickSureBends", { n: step.bendPairs })
        : ts("thickSurePairs")
      : verdict === "likely"
      ? ts("thickLikelyShort")
      : ts("thickUnsureShort");

  // What the AI read on this part's drawing, against the STEP values
  const drawingValues = part.extraction?.status === "success" && part.extraction.summary ? partFromExtraction(process, part.extraction.summary) : null;
  const mismatches = drawingMismatches(process, part, settings, drawingValues);
  const fieldLabel = { weightG: ts("rowWeight", { material: t(`materials.${materialKey}`) }), thicknessMm: ts("rowThickness") };
  const unit = { weightG: "g", thicknessMm: "mm" };

  const others = parts.filter((p) => p.id !== part.id && !p.step);

  return (
    <section className="ob step-card" aria-label={ts("card.title")}>
      <header className="step-card-head">
        <h3>{ts("card.title")}</h3>
        <span className="step-card-file" title={step.fileName}>
          {step.fileName}
        </span>
      </header>

      {part.stepUnassigned && (
        <div className="step-card-assign" role="alert">
          <strong>{ts("card.assignTitle")}</strong>
          <span>{ts("card.assignHint")}</span>
          <select defaultValue="" onChange={(event) => event.target.value && onAssign(event.target.value)} aria-label={ts("card.assignTitle")}>
            <option value="">{ts("card.assignPick")}</option>
            {others.map((p, index) => (
              <option key={p.id} value={p.id}>
                {p.name || p.drawingNo || p.customerArticleNo || p.extraction?.fileName || t("parts.partN", { n: index + 1 })}
              </option>
            ))}
          </select>
          <button type="button" className="link-btn" onClick={onKeep}>
            {ts("card.assignKeep")}
          </button>
        </div>
      )}

      <div className="step-card-body">
        <table className="step-card-table">
          <tbody>
            <tr>
              <th>{ts("rowSurface")}</th>
              <td>{surfaceText}</td>
            </tr>
            <tr>
              <th>{ts("rowWeight", { material: t(`materials.${materialKey}`) })}</th>
              <td>{weight == null ? "–" : `${num(weight, 1)} g`}</td>
            </tr>
            <tr>
              <th>{ts("rowThickness")}</th>
              <td>
                {step.thicknessMm == null ? "–" : `${num(step.thicknessMm, 2)} mm`}
                {verdict && <span className={`step-verdict step-verdict--${verdict}`}>{ts(`thickVerdict.${verdict}`)}</span>}
                {verdict && <span className="step-card-note">{thickNote}</span>}
              </td>
            </tr>
            <tr>
              <th>{ts("rowSize")}</th>
              <td>
                {num(step.lengthMm, 1)} × {num(step.widthMm, 1)} × {num(step.heightMm, 1)} mm
              </td>
            </tr>
          </tbody>
        </table>

        {excelArea != null && (
          <table className="step-card-table step-card-compare">
            <caption>{ts("compareTitle")}</caption>
            <tbody>
              <tr>
                <th>{ts("compareExact")}</th>
                <td>{num(step.surfaceMm2, 0)} mm²</td>
              </tr>
              <tr>
                <th>{ts("compareExcel")}</th>
                <td title={ts("compareFormula", { w: num(weight, 1), rho: num(density, 2), tcm: num(step.thicknessMm / 10, 3) })}>{num(excelArea, 0)} mm²</td>
              </tr>
              <tr>
                <th>{ts("compareDiff")}</th>
                <td>
                  {diff > 0 ? "+" : ""}
                  {num(diff, 1)} % <span className="step-card-note">{ts("compareDiffHow")}</span>
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </div>

      {step.warnings.map((w) => (
        <p className="step-card-warn" key={w.code}>
          {ts(`warn.${w.code}`, { count: w.count })}
        </p>
      ))}

      {mismatches.length > 0 && (
        <div className="step-card-mismatch">
          <strong>{ts("card.mismatchTitle")}</strong>
          {mismatches.map((m) => (
            <div className="step-card-mismatch-row" key={m.field}>
              <span>
                {ts("card.mismatchRow", {
                  field: fieldLabel[m.field],
                  drawing: `${num(Number(m.drawing), 2)} ${unit[m.field]}`,
                  step: `${num(Number(m.step), 2)} ${unit[m.field]}`,
                  diff: `${m.diff > 0 ? "+" : ""}${num(m.diff, 1)}`,
                })}
              </span>
              {/* one button: take the other value than the one in the form */}
              {parseNum(part[m.field]) === parseNum(m.drawing) ? (
                <button type="button" className="link-btn" onClick={() => onPart({ [m.field]: String(m.step) })}>
                  {ts("card.useStep")}
                </button>
              ) : (
                <button type="button" className="link-btn" onClick={() => onPart({ [m.field]: String(m.drawing) })}>
                  {ts("card.useDrawing")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

    </section>
  );
};

export default StepCard;
