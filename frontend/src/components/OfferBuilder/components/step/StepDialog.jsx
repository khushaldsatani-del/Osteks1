import React, { Suspense, lazy, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Box, X } from "lucide-react";
import { useT } from "../../i18n/languageContext";
import StepCard from "./StepCard";
import "./stepCard.css";

// three.js is big - it loads only when the STEP window opens
const StepViewer3D = lazy(() => import("./StepViewer3D"));

// What a STEP part is called on its tab: its name / number, else its file
const tabLabel = (part) => part.drawingNo || part.customerArticleNo || part.name || part.step.fileName;
// two tabs with the same text cannot be told apart - those show their file
const tabLabels = (parts) => {
  const labels = parts.map(tabLabel);
  return parts.map((p, i) => (labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i]) ? p.step.fileName : labels[i]));
};

// The STEP window behind Work Place's "STEP files" button: one tab per part
// that has a STEP file, each with all its values and, right under them,
// the 3D view (no extra button). `viewerDataOf(id)`: the full answer with
// the 3D mesh, kept in this browser tab only - after a reload the values
// are there, the 3D view needs the file again.
const StepDialog = ({ process, parts, settings, startId, viewerDataOf, onPart, onAssign, onKeep, onClose }) => {
  const { t } = useT();
  const ts = (key, vars) => t(`step.${key}`, vars);
  const stepParts = parts.filter((p) => p.step);
  const labels = tabLabels(stepParts);
  const [activeId, setActiveId] = useState(stepParts.some((p) => p.id === startId) ? startId : stepParts[0]?.id);
  const active = stepParts.find((p) => p.id === activeId) ?? stepParts[0];

  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // the last STEP part was assigned away or removed - nothing left to show
  useEffect(() => {
    if (!active) onClose();
  }, [active, onClose]);
  if (!active) return null;

  const viewerData = viewerDataOf(active.id);

  return createPortal(
    <div className="step-dialog-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="ob step-dialog" role="dialog" aria-modal="true" aria-label={ts("dialog.title")}>
        <div className="step-dialog-head">
          <h2>
            <Box size={18} />
            {ts("dialog.title")}
          </h2>
          <button type="button" className="step-dialog-close" onClick={onClose} aria-label={ts("card.close")}>
            <X size={18} />
          </button>
        </div>

        {stepParts.length > 1 && (
          <div className="step-dialog-tabs" role="tablist" aria-label={ts("dialog.title")}>
            {stepParts.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={p.id === active.id}
                className={`step-dialog-tab${p.id === active.id ? " step-dialog-tab--active" : ""}`}
                onClick={() => setActiveId(p.id)}
                title={p.step.fileName}
              >
                <span className="step-dialog-tab-name">{labels[i]}</span>
                {p.stepUnassigned && <span className="step-dialog-tab-flag">{ts("dialog.needsPart")}</span>}
              </button>
            ))}
          </div>
        )}

        <StepCard
          key={active.id}
          process={process}
          part={active}
          parts={parts}
          settings={settings}
          onPart={(changes) => onPart(active.id, changes)}
          onAssign={(to) => onAssign(active.id, to)}
          onKeep={() => onKeep(active.id)}
        />

        {viewerData ? (
          <Suspense fallback={<p className="step-dialog-loading">{ts("dialog.loading3d")}</p>}>
            <StepViewer3D key={active.id} result={viewerData} />
          </Suspense>
        ) : (
          <p className="step-dialog-no3d">{ts("card.no3d")}</p>
        )}
      </div>
    </div>,
    document.body
  );
};

export default StepDialog;
