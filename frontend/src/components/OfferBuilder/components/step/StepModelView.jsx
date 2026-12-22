import React, { Suspense, lazy, useEffect } from "react";
import { useT } from "../../i18n/languageContext";
import { canRetry, modelExpiry } from "../../state/stepModelStore";

// three.js is big - it loads only when the STEP window opens
const StepViewer3D = lazy(() => import("./StepViewer3D"));

// A viewer that cannot start (no WebGL, its code not reachable after an
// update) must not take the page down - the part's values stay readable.
class ViewerBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("The 3D view failed to render", error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// The 3D view of one part's STEP file and what is known about its stored
// model: being stored, until when it is kept, or why there is none.
const StepModelView = ({ step, models }) => {
  const { t, language } = useT();
  const mt = (key, vars) => t(`step.model.${key}`, vars);
  const id = step.modelId;
  const entry = id ? models.get(id) : null;

  useEffect(() => {
    if (id) models.load(id);
  }, [id, models]);

  if (!id) return <p className="step-dialog-no3d">{mt("never")}</p>;

  const until = modelExpiry(step);
  if (!entry?.data) {
    if (entry?.load !== "error") return <p className="step-dialog-loading">{t("step.dialog.loading3d")}</p>;
    // swept already: the server no longer knows it, the date still tells why
    const code = entry.code === "not_found" && until && until <= new Date() ? "expired" : entry.code;
    return (
      <p className="step-dialog-no3d step-dialog-no3d--problem" role="alert">
        {mt(`err.${code}`)} {!canRetry(code) && mt("uploadAgain")}
        {canRetry(code) && (
          <button type="button" className="step-model-retry" onClick={() => models.load(id, { again: true })}>
            {mt("retry")}
          </button>
        )}
      </p>
    );
  }

  return (
    <>
      {entry.save === "saving" && <p className="step-dialog-no3d">{mt("saving")}</p>}
      {entry.save === "error" && (
        <p className="step-dialog-no3d step-dialog-no3d--problem" role="alert">
          {mt("notSaved", { reason: mt(`err.${entry.code}`) })}
          {canRetry(entry.code) && (
            <button type="button" className="step-model-retry" onClick={() => models.save(id)}>
              {mt("retry")}
            </button>
          )}
        </p>
      )}
      {(!entry.save || entry.save === "saved") && until && (
        <p className="step-dialog-no3d">{mt("savedUntil", { date: until.toLocaleDateString(language === "de" ? "de-DE" : "en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }) })}</p>
      )}
      <ViewerBoundary key={id} fallback={<p className="step-dialog-no3d step-dialog-no3d--problem">{mt("err.viewer")}</p>}>
        <Suspense fallback={<p className="step-dialog-loading">{t("step.dialog.loading3d")}</p>}>
          <StepViewer3D result={entry.data} />
        </Suspense>
      </ViewerBoundary>
    </>
  );
};

export default StepModelView;
