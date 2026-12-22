# Extraction + documents backend

Reads an uploaded engineering drawing (TIFF, PNG, JPG, JPEG, or PDF) and returns a clean text summary of the manufacturing information on it (part info, material, thickness, weight, coating), using OpenAI's vision (`gpt-6.1-terra` by default). Also persists documents/calculation/offer-details to Postgres (Neon), and stores (never AI-processes) an optional linked email per document.

Python (FastAPI + uvicorn). Originally built as a Node/Express service and ported to Python — see "Notes on the Python port" below for anything specific to that history.

## Setup

```
cd backend
python -m venv .venv
.venv\Scripts\activate      (Windows)  —  or  source .venv/bin/activate  (macOS/Linux)
pip install -r requirements.txt
copy .env.example .env
```

Open `.env` and fill in `OPENAI_API_KEY` (https://platform.openai.com/api-keys — the account needs billing/credits set up, OpenAI has no meaningful free tier for API calls) and `DATABASE_URL` (a Postgres connection string — Neon: https://console.neon.tech). Tables are created automatically on startup if they don't exist yet (`services/db.py`'s `init_db()`). See `.env.example` for the token-limit/reasoning-effort settings that control extraction cost.

## Run

```
python main.py
```

Server starts on `http://localhost:5001` (override with `PORT` in `.env`). The frontend calls it automatically — no extra wiring needed (`VITE_BACKEND_URL` in the frontend defaults to `http://localhost:5001`).

## Endpoints

**Extraction** (AI, OpenAI):
- `POST /api/extract` — multipart form, field name `file` (single file). Returns `{ summary, meta }` on success, `{ error }` on failure. Used by the "Upload File" card.

**Documents** (Postgres-backed; a row is created right after `/api/extract` succeeds, then updated by Calculation's Save — see `src/pages/Documents.jsx`):
- `GET /api/documents` — list, for the All Documents page (includes the linked email's id/subject, if any).
- `POST /api/documents` — `{fileName, fileKind?, extractionSummary?}` → creates a row.
- `PATCH /api/documents/{id}` — `{norm, customerName, customerNumber, pricePerStk, annualQuantity, firmaInfo, calculationData, offerDetailsRows, ...}` → Calculation Save.
- `PATCH /api/documents/{id}/status`, `DELETE /api/documents/{id}` — All Documents' status dropdown / row delete.

**3D STEP files** (no AI, no OpenAI cost):
- `POST /api/extract-step` — multipart `file` (`.step`/`.stp`, up to 80 MB, sent gzip-compressed with `gzipped=true` because Cloud Run refuses requests over 32 MB). `services/step_reader.py` (OpenCascade via `cadquery-ocp`) returns the exact surface, volume, measured sheet thickness (`sure`/`likely`/`unsure`), smallest box (L × W × H), the part name from the STEP header and a mesh for the 3D view. The reading runs in a watched child process (`services/step_guard.py`): a part too heavy for the server's memory is stopped and answers `too_complex` instead of restarting the server. Errors are codes: `wrong_type`, `too_big`, `too_complex`, `too_slow`, `not_readable`, `no_geometry`, `unavailable`.
- `GET /api/step-jobs/config`, `POST /api/step-jobs`, `PUT /api/step-jobs/{id}/parts/{n}`, `POST /api/step-jobs/{id}/start`, `GET /api/step-jobs/{id}`, `GET /api/step-jobs/{id}/result/{n}`, `DELETE /api/step-jobs/{id}` — the STEP worker for big files (see "STEP worker" below).
- `PUT /api/step-models/{id}`, `GET /api/step-models/{id}` — the 3D model of a STEP file read on Work Place, gzip-compressed (max. 30 MB), so the 3D view opens again after a reload or from a saved offer. Kept in the bucket under `step-models/` for **30 days**, then deleted: at every server start and every 6 hours while it runs; an expired one is refused (410) even before that. The offer keeps the values for good (`services/step_models.py`).

**Emails** (storage + link only — **never** sent to OpenAI or any AI; see the business rule below):
- `POST /api/emails/upload` — multipart, `email` file (`.eml` or Outlook `.msg`) + `document_id` field. Parses and stores the email + its attachments, links it to that document (one email per document). Returns full detail.
- `GET /api/emails/{id}` — full detail (from/to/cc/date/subject/body/attachments) for the "Email Details" modal.
- `DELETE /api/emails/{id}` — unlink/remove.
- `GET /api/emails/{id}/download`, `GET /api/emails/attachments/{attachment_id}/download` — raw file downloads.

**Standards knowledge base** (read-only; data extracted/loaded out-of-band, not through HTTP):
- `GET /api/kb/lookup?q=...` — condensed spec lookup (norm number + Ofl-code) consumed right after image/email extraction. Powers All Documents' Specification column.

**Test Reports** (Postgres-backed metadata + form state; photos live in Google Cloud Storage, never in Postgres — see "Google Cloud Storage setup" below):
- `GET /api/test-reports` — list, for the Test Report Overview page. Summary columns only (no `wizardState`).
- `GET /api/test-reports/{id}` — one report's full `wizardState`, for "Open" into the Generate Report wizard.
- `POST /api/test-reports` — `{documentId?, reportNo?, testObject?, norm?, wizardState?, testDate?}` → creates a draft (fired from Document Preview's "Test erforderlich", or from scratch with no `documentId`).
- `PATCH /api/test-reports/{id}` — same shape, any subset → the wizard's Save button.
- `DELETE /api/test-reports/{id}` — also deletes every GCS object recorded for it.
- `POST /api/test-reports/{id}/images` — multipart, `file` + `slot` (a free-form key like `"cycle5.before"`). Uploads to GCS, returns `{objectPath, contentType, fileSize, originalFilename}` — never a URL.
- `GET /api/test-reports/{id}/images/{object_path}/url` — streams the image bytes back directly (proxied through the backend, not a signed URL — see `gcs_storage.py`'s `download_bytes()`); usable directly as an `<img src>`.
- `DELETE /api/test-reports/{id}/images/{object_path}` — removes both the bookkeeping row and the GCS object (photo replaced/cleared).

## Files

| File | Role |
|---|---|
| `main.py` | FastAPI app — CORS, every route, error-response shaping. |
| `services/file_processing.py` | `detect_file_kind()` / `convert_to_image_pages()` — turns a raw PDF/TIFF/image buffer into the labeled, tiled PNG pages the vision model reads. |
| `services/openai_client.py` | All OpenAI calls: the two-stage drawing pipeline, retry/backoff, token-usage logging, and `describe_extraction_error()`. |
| `prompts/extraction_prompt.py` | The system/user prompts, including the field list and output format. |
| `services/db.py` | `asyncpg` pool + `init_db()` (creates tables if missing) against `DATABASE_URL`. |
| `services/documents_repo.py` | CRUD for the `documents` table, including the `emails` join used for the All Documents Mail column. |
| `services/email_processing.py` | Parses a `.eml`/`.msg` buffer into subject/from/to/cc/date/body + attachment bytes. **Storage-only** — no AI calls of any kind live here. |
| `services/emails_repo.py` | CRUD for `emails`/`email_attachments`, including raw-bytes retrieval for downloads. |
| `services/kb_db.py` / `kb_repo.py` | Standards knowledge base schema + `lookup_specification()` (see `GET /api/kb/lookup` above). |
| `services/test_reports_db.py` | `test_reports` / `test_report_images` schema + `init_test_reports_schema()`. |
| `services/test_reports_repo.py` | CRUD for `test_reports`, plus `test_report_images` bookkeeping (record/delete/ownership-check) used by the image endpoints. |
| `services/gcs_storage.py` | Google Cloud Storage upload / download / delete for test-report photos — see below. |

## STEP worker (big STEP files, up to 500 MB)

Memory, not file size, decides whether a STEP file can be read: a 43 MB customer file needs ~1 GB, an 80 MB part with many holes 3 GB, a 325 MB one ~10 GB (measured 2026-12-11). The main server has 2 GiB, so files over 25 MB (and any file too heavy for it) are read by the **STEP worker**: a Cloud Run **Job** running the same image with `python step_job.py`, 16 GiB and 4 CPUs, started once per file and off otherwise. The page sends the compressed file in 16 MB pieces through `/api/step-jobs` into the bucket (`step-jobs/<id>/`, deleted once the page has the answer), the main server starts the job, and the page polls until it's done. The answer is stored compressed (`result.json.gz`) and the page fetches it in 16 MB pieces and unpacks it itself – the main server only passes the bytes on (unpacking a 70 MB answer there failed). Without the job set up, the page reads files up to 80 MB on the main server as before.

One-time setup (Cloud Shell, after the code with `step_job.py` is deployed):

```bash
REGION=europe-west1
IMAGE=$(gcloud run services describe osteks1 --region=$REGION --format='value(spec.template.spec.containers[0].image)')
SA=$(gcloud run services describe osteks1 --region=$REGION --format='value(spec.template.spec.serviceAccountName)')
SA=${SA:-$(gcloud projects describe $(gcloud config get-value project) --format='value(projectNumber)')-compute@developer.gserviceaccount.com}
BUCKET=$(gcloud run services describe osteks1 --region=$REGION --format=json | python3 -c "import sys,json; print(next(e['value'] for e in json.load(sys.stdin)['spec']['template']['spec']['containers'][0]['env'] if e['name']=='GCS_BUCKET_NAME'))")

# 1. the worker itself
gcloud run jobs create osteks1-step-reader --region=$REGION --image=$IMAGE \
  --command=python --args=step_job.py --memory=16Gi --cpu=4 \
  --task-timeout=3600 --max-retries=0 --service-account=$SA \
  --set-env-vars=GCS_BUCKET_NAME=$BUCKET

# 2. the main server may start it (only this job, with the file's id)
gcloud run jobs add-iam-policy-binding osteks1-step-reader --region=$REGION \
  --member=serviceAccount:$SA --role=roles/run.jobsExecutorWithOverrides

# 3. tell the main server the job's name (keeps every other variable)
gcloud run services update osteks1 --region=$REGION --update-env-vars=STEP_JOB_NAME=osteks1-step-reader
```

After that, every push to `main` also gives the job the new image (`cloudbuild.yaml`). Cost: only while a file is read, roughly 5–15 cents for a 300 MB file. Local testing without Google Cloud: start the backend with `STEP_JOB_LOCAL=1` - the worker then runs on this machine and keeps its files in a temporary folder.

## Google Cloud Storage setup (test-report photos)

The app already deploys to Cloud Run under an existing GCP project/service account (see `cloudbuild.yaml`) — this reuses that identity rather than creating a new one. One-time setup, run in Cloud Shell or a local `gcloud` install:

```bash
# 1. Create the bucket (pick a globally-unique name; region should match
#    the Cloud Run service — europe-west1 per cloudbuild.yaml).
gcloud storage buckets create gs://<BUCKET_NAME> \
  --project=<PROJECT_ID> \
  --location=europe-west1 \
  --uniform-bucket-level-access

# 2. Find the Cloud Run service's service account (Cloud Console → Cloud
#    Run → osteks1 → the "Service account" field on the Revisions tab, or:
gcloud run services describe osteks1 --region=europe-west1 --format='value(spec.template.spec.serviceAccountName)'

# 3. Grant that service account read/write access to the bucket only
#    (not project-wide storage admin).
gcloud storage buckets add-iam-policy-binding gs://<BUCKET_NAME> \
  --member="serviceAccount:<SERVICE_ACCOUNT_EMAIL>" \
  --role="roles/storage.objectAdmin"
```

Then set `GCS_BUCKET_NAME=<BUCKET_NAME>` in `.env` (and as an env var on the Cloud Run service for production). The bucket should stay **private** — every read in the app is proxied through the backend (`gcs_storage.download_bytes()`), never a public link or a signed URL (signing needs an RSA private key, which neither a personal login nor a Compute Engine/Cloud Run credential has — proxying sidesteps that entirely).

For local development, `google-cloud-storage` needs *some* credential to find — either run `gcloud auth application-default login` once (uses your own Google account, no key file — also set `GOOGLE_CLOUD_PROJECT` in `.env` in this case, since a personal login has no project attached to it the way a service-account key does), or download a service-account JSON key and point `GOOGLE_APPLICATION_CREDENTIALS` at it in `.env`. On Cloud Run itself neither is needed — the attached service account is picked up automatically.

## Business rule: technical file = AI, email = storage only

The email upload path (`/api/emails/upload` → `services/email_processing.py` → `services/emails_repo.py`) never imports or calls `services/openai_client.py`. An email and its attachments are parsed only for display (subject/from/to/cc/date/body/attachment list) and stored as raw bytes for download — they never influence extraction, never get embedded, and never reach any AI provider. Only the technical drawing goes through `/api/extract` → OpenAI.

**Exception (user's decision, 2026-11-27; extended 2026-12-03):** after an email is stored, Work Place calls `POST /api/emails/{id}/enquiry`. It sends the email's sender, recipients, subject, text and every picture in it (also pictures placed inside the text; no other attachment types) to OpenAI: first the offer letter's recipient (company, contact person "Herr/Frau" + surname, postal address) and the quantity per part, then every part with all its details (number, name, material, thickness, weight, quantity, coating ...) through the same two-stage reader as the email-only upload. Quantities are turned into whole numbers on the server ("15k" = 15000, a range stays empty). The page fills only empty fields, never over a drawing's, a STEP file's or a typed value, and a part only gets the email part it clearly matches (`frontend/.../OfferBuilder/state/emailQuantities.js`); the rest is listed in the panel under "From the email". The email is stored and read with every kind of upload (with drawings, STEP files only, or dropped later), always after the drop's other files, so AI requests stay one at a time.

## AI provider history: Gemini → OpenAI (2026-08-20)

This app used Google Gemini (`gemini-flash-latest`) for extraction from the initial Python port through several months of production use. It was fully replaced with OpenAI (`services/openai_client.py`) after Gemini's free tier became a recurring reliability problem — genuine `RESOURCE_EXHAUSTED` quota exhaustion (20 requests/day, hit constantly once the app had real usage) and, independently, Gemini's own infrastructure returning `503 "model is currently experiencing high demand"` for minutes at a time. `google-genai` is no longer a dependency.

The swap kept the exact same two-stage anti-hallucination architecture (candidate extraction with structured JSON output, then validation against a checklist — see `prompts/extraction_prompt.py`, which is provider-agnostic and needed zero changes) and the exact same public interface (`extract_drawing_info()`, `describe_extraction_error()`), so `main.py` only needed a one-line import change.

Model choice was verified live against the real account, not assumed from docs — `gpt-5-mini` was picked over `gpt-4o-mini` after a direct side-by-side test showed a roughly 30x difference in prompt-token cost per image (~822 vs ~25,558 tokens for the same drawing) despite both correctly reading it. OpenAI shut `gpt-5-mini` down on 2026-12-11 (every call returned a 404), so the default is now its official replacement `gpt-6.1-terra`, also a reasoning model (hidden `reasoning_tokens` drawn from the same completion budget as the visible answer, the same trade-off Gemini's `thinking_config` had) — `OPENAI_REASONING_EFFORT` in `.env` controls that cost/accuracy trade-off directly, alongside `OPENAI_MAX_TOKENS_STAGE1`/`STAGE2` for the raw ceiling. Every extraction call logs its actual `prompt`/`completion`/`reasoning`/`total` token usage server-side.

Also carried over from the Gemini era: the retry count is intentionally 1 (not 3) — a genuinely overloaded Gemini was once measured taking ~108s across both stages before finally failing with 3 retries each; halving that to 1 retry was kept for the OpenAI client from the start rather than re-learning the same lesson.

## Notes on the Python port

This backend started as a Node/Express service (`@google/genai`, `sharp`, `pdf-to-png-converter`) and was ported to Python function-for-function — same route, same request/response shape, same two-stage extraction pipeline (originally via `google-genai`, since replaced by OpenAI — see above), using PyMuPDF for PDF rendering and Pillow for tiling.

One real bug was caught and fixed during the port: Python's built-in `round()` uses banker's-rounding (`round(2.5) == 2`), but JS's `Math.round()` always rounds half up (`Math.round(2.5) === 3`). The tile-grid math in `services/file_processing.py` uses a small `_js_round()` helper (`floor(x + 0.5)`) everywhere the original relied on `Math.round()`, so a given drawing produces the same tile grid it always did.

Pillow's decompression-bomb guard was also raised (`Image.MAX_IMAGE_PIXELS`, in `file_processing.py`) — its ~179-megapixel default is tuned for arbitrary untrusted internet uploads and rejected a legitimate ~186-megapixel high-DPI drawing scan. Raised generously (400 megapixels) rather than disabled outright; the 30 MB upload cap in `main.py` remains the real bound on decode cost.

An AI-driven email pipeline (`.eml`/`.msg` ingestion sent to Gemini/Groq for extraction) was built and later fully removed. The email support that exists now (see above) is a separate, storage-only rebuild — same file-parsing approach, deliberately no AI involvement this time, per an explicit business requirement.

Every piece was verified against the real, running Neon database and a real Chromium browser session before being called done: every new endpoint exercised live via HTTP (create/update/status/delete/cascade-delete, duplicate-email rejection, attachment/original-file download with correct headers), and the frontend driven end-to-end (All Documents' Mail column, the Email Details modal with real data, status change and delete round-tripping through the actual UI).
