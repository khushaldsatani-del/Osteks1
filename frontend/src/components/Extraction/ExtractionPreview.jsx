import React from "react";
import { FileSearch, AlertTriangle } from "lucide-react";
import { useTranslation } from "../../i18n/LanguageContext";
import ExtractionSteps from "./ExtractionSteps";
import "./extraction.css";

// Temporary section: shows the AI-extracted summary of the most recently
// uploaded drawing, directly below Upload File / Uploaded Files. Purely a
// preview of backend/server.js's POST /api/extract response — nothing here
// is wired into the calculation state yet.
const ExtractionPreview = ({
  status = "idle",
  fileName = "",
  summary = "",
  error = "",
  stepStartedAt = null,
  hydrating = false,
  // what the enquiry email said, shown under the drawing's details and kept
  // apart from them: { title, statusText, customer, summary, note, unmatchedTitle, unmatched }
  email = null,
}) => {
  const { t } = useTranslation();
  return (
    <div className="extraction-card">
      <div className="extraction-card-header">
        <span className="extraction-card-icon">
          <FileSearch size={16} />
        </span>
        <h3 className="extraction-card-title">{t("extraction.title")}</h3>
        {!hydrating && fileName && status !== "idle" && <span className="extraction-file-name">{fileName}</span>}
      </div>

      <div className="extraction-body">
        {/* "Open in Workspace" fetching a saved record's data — takes
            priority over `status` (which still reflects whatever this
            slot's own prior extraction state was, stale until the fetch
            resolves) so this card alone shows loading, not the rest of
            the page. */}
        {hydrating ? (
          <div className="extraction-placeholder extraction-hydrating">
            <span className="extraction-hydrating-spinner" />
            {t("extraction.loadingRecord")}
          </div>
        ) : (
          <>
            {status === "idle" && (
              <div className="extraction-placeholder">{t("extraction.idlePlaceholder")}</div>
            )}

            {status === "loading" && (
              <div className="extraction-placeholder extraction-loading">
                <ExtractionSteps stepStartedAt={stepStartedAt} />
              </div>
            )}

            {status === "error" && (
              <div className="extraction-placeholder extraction-error">
                <AlertTriangle size={16} />
                {error || t("extraction.errorFallback")}
              </div>
            )}

            {status === "success" && <pre className="extraction-text">{summary}</pre>}

            {email && (
              <section className="extraction-email">
                <h4 className="extraction-email-title">{email.title}</h4>
                {email.statusText && <div className="extraction-email-status">{email.statusText}</div>}
                {email.customer && <pre className="extraction-text extraction-email-text">{email.customer}</pre>}
                {email.summary && <pre className="extraction-text extraction-email-text">{email.summary}</pre>}
                {email.note && <div className="extraction-email-status">{email.note}</div>}
                {email.unmatched?.length > 0 && (
                  <>
                    <div className="extraction-email-status">{email.unmatchedTitle}</div>
                    {email.unmatched.map((text, index) => (
                      <pre key={index} className="extraction-text extraction-email-text">
                        {text}
                      </pre>
                    ))}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ExtractionPreview;
