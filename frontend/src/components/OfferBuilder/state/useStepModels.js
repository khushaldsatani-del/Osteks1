import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BACKEND_URL } from "../../../config";
import { canRetry, loadStepModel, saveStepModel } from "./stepModelStore";

// The 3D models of the open offers, by the id their part keeps
// (part.step.modelId) - so a part's twin in the other offer, a copy of it,
// or the part it was assigned to all show the same one. Each entry:
//   data    the geometry answer with the 3D mesh, once here
//   save    "saving" | "saved" | "error" (just read in this tab)
//   load    "loading" | "error" (fetched from the server)
//   code    what went wrong (stepModelStore.js)
//   wanted  the STEP window is waiting for it
export function useStepModels({ onSaveFailed, onSaved }) {
  const entries = useRef(new Map());
  const [, render] = useState(0);
  const report = useRef({});
  report.current = { onSaveFailed, onSaved };

  const put = useCallback((id, changes) => {
    entries.current.set(id, { ...entries.current.get(id), ...changes });
    render((v) => v + 1);
  }, []);

  const save = useCallback(
    async (id) => {
      const { data, save: state, fileName } = entries.current.get(id) ?? {};
      if (!data || state === "saving") return;
      put(id, { save: "saving", code: null });
      try {
        await saveStepModel(BACKEND_URL, id, data);
        if (!entries.current.has(id)) return;
        put(id, { save: "saved" });
        report.current.onSaved(fileName);
      } catch (error) {
        console.error("Storing a 3D model failed", error);
        // the page was cleared meanwhile - nobody is waiting for it
        if (!entries.current.has(id)) return;
        const code = error.code ?? "storage";
        put(id, { save: "error", code });
        report.current.onSaveFailed(fileName, code);
      }
    },
    [put]
  );

  // a STEP file just read: shown at once, stored in the background
  const add = useCallback(
    (id, data, fileName) => {
      put(id, { data, fileName });
      save(id);
    },
    [put, save]
  );

  // `again`: the user's "try again"; otherwise a failed one is left alone.
  // `ahead`: fetched before anybody asked - a hiccup then is no error yet,
  // opening the STEP window simply tries once more
  const load = useCallback(
    async (id, { again = false, ahead = false } = {}) => {
      const entry = entries.current.get(id);
      if (!id || entry?.data) return;
      if (entry?.load === "loading") {
        if (!ahead) entry.wanted = true;
        return;
      }
      if (entry?.load === "error" && !again) return;
      put(id, { load: "loading", code: null, wanted: !ahead });
      try {
        put(id, { data: await loadStepModel(BACKEND_URL, id), load: null });
      } catch (error) {
        console.error("Loading a 3D model failed", error);
        const code = error.code ?? "damaged";
        if (!entries.current.get(id)?.wanted && canRetry(code)) put(id, { load: null });
        else put(id, { load: "error", code });
      }
    },
    [put]
  );

  const get = useCallback((id) => entries.current.get(id) ?? null, []);
  const clear = useCallback(() => entries.current.clear(), []);

  return useMemo(() => ({ add, save, load, get, clear }), [add, save, load, get, clear]);
}

// The open offer's models fetched ahead, one after the other and the open
// part's first, so the STEP window shows its 3D view at once instead of
// starting to load only then (the server may have to wake up first).
export function useModelsAhead(models, parts, openId) {
  const ids = [...new Set([parts.find((p) => p.id === openId), ...parts].map((p) => p?.step?.modelId).filter(Boolean))];
  const key = ids.join(" ");
  useEffect(() => {
    if (!key) return undefined;
    let stopped = false;
    // the viewer's code too; if that fails, the window loads it itself
    import("../components/step/StepViewer3D").catch(() => {});
    (async () => {
      for (const id of key.split(" ")) {
        if (stopped) return;
        // eslint-disable-next-line no-await-in-loop
        await models.load(id, { ahead: true });
      }
    })();
    return () => {
      stopped = true;
    };
  }, [key, models]);
}
