import { useCallback, useMemo, useRef, useState } from "react";
import { BACKEND_URL } from "../../../config";
import { loadStepModel, saveStepModel } from "./stepModelStore";

// The 3D models of the open offers, by the id their part keeps
// (part.step.modelId) - so a part's twin in the other offer, a copy of it,
// or the part it was assigned to all show the same one. Each entry:
//   data    the geometry answer with the 3D mesh, once here
//   save    "saving" | "saved" | "error" (just read in this tab)
//   load    "loading" | "error" (fetched from the server)
//   code    what went wrong (stepModelStore.js)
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

  // `again`: the user's "try again"; otherwise a failed one is left alone
  const load = useCallback(
    async (id, { again = false } = {}) => {
      const entry = entries.current.get(id);
      if (!id || entry?.data || entry?.load === "loading" || (entry?.load === "error" && !again)) return;
      put(id, { load: "loading", code: null });
      try {
        put(id, { data: await loadStepModel(BACKEND_URL, id), load: null });
      } catch (error) {
        console.error("Loading a 3D model failed", error);
        put(id, { load: "error", code: error.code ?? "damaged" });
      }
    },
    [put]
  );

  const get = useCallback((id) => entries.current.get(id) ?? null, []);
  const clear = useCallback(() => entries.current.clear(), []);

  return useMemo(() => ({ add, save, load, get, clear }), [add, save, load, get, clear]);
}
