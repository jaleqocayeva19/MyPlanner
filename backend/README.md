# MyPlanner API

FastAPI backend for the 2027 planner and AI assistant. It uses Supabase Postgres for user data, Supabase Auth access tokens for production authentication, and OpenAI or Gemini for chat. Tool calls create pending actions; they do not change planner data until explicitly approved.

Requires Python 3.10 or newer.

## Local setup

1. Create a virtual environment and install dependencies:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

2. Copy `.env.example` to `.env` and configure the Supabase URL/service key and at least one AI key. Apply `sql/schema.sql` to the Supabase project.
3. For local use with the current unauthenticated Vite UI, create/select a Supabase Auth user and set `ALLOW_DEV_USER=true` plus `DEV_USER_ID=<that user's UUID>`. This single-user bypass is accepted only when `APP_ENV=development`; use Supabase bearer access tokens in deployed environments.
4. Set `FRONTEND_ORIGIN` to the comma-separated local Vite and deployed Vercel origins. Start the API from this directory:

   ```powershell
   uvicorn app.main:app --reload
   ```

The API is available at `http://127.0.0.1:8000`; interactive docs are at `/docs`. Set the frontend's `VITE_API_BASE_URL=http://127.0.0.1:8000` to connect it. Both `/api/chat` and the existing frontend route `/api/ai/chat` are supported.

Run backend checks from this directory with `python -m unittest discover -s tests -v`.

## API notes

- User endpoints require `Authorization: Bearer <Supabase access token>`, except for the explicit local development identity described above.
- `GET /api/budget` returns the current UTC month's spend, user limit, warning state, and whether strong-model calls are blocked. At 80% of the limit, chat prefers the fast model; at the limit it only uses the fast model and adds an Azerbaijani warning.
- `POST /api/chat` accepts `{ messages, plannerContext, allowHeavyModels, conversationId? }` and returns `reply`, `costAzn`, `conversationId`, and an optional `approvalProposal` with an `actionId`. Chat exchanges and token usage are persisted.
- `GET/POST/PATCH/DELETE /api/memories` manages the authenticated user's memory records. `POST /api/actions/{action_id}/approve` applies a pending task or memory proposal atomically; `/reject` rejects it.
- Token prices are configurable in `.env`; keep them aligned with the selected provider/model pricing.
- `SUPABASE_SERVICE_KEY` is server-only. Database access filters by the verified user ID, while RLS policies protect direct client access.

## Optional integrations

Integrations are disabled by default. Set their `*_ENABLED` switches in `.env` only after configuring the required credentials.

- **Telegram:** Set `TELEGRAM_ENABLED=true` and `TELEGRAM_BOT_TOKEN`. `POST /api/notifications/test-telegram` requires `{ "confirm_send": true }` and a Telegram chat ID in the authenticated user's settings. Automatic morning/evening helper calls additionally require `TELEGRAM_AUTO_BRIEFINGS_ENABLED=true` and that user's `telegram_briefings_enabled=true`; no scheduler is started by the API. The helpers summarize today's open priorities, total weight, explicit due dates in the next 14 days, evening completion, remaining items, and the stored streak count.
- **Gmail:** Set `GMAIL_ENABLED=true` and the OAuth client ID, secret, and redirect URI. `app.integrations.gmail_reader` requests only `gmail.readonly`; its summaries and Blackboard deadline extraction are deterministic and email text is never passed to the AI model or treated as instructions. Reply drafts can be recorded with `POST /api/integrations/gmail/reply-drafts`; they are saved as `gmail_reply_draft` actions with `approval_status=pending`. `GET /api/actions/pending` exposes pending actions. Approving a Gmail draft only marks the draft approved; it does not send or modify Gmail.
- **Documents:** Set `DOCUMENT_GENERATION_ENABLED=true` to enable authenticated `POST /api/files/generate`. It accepts structured JSON for DOCX, XLSX, or PPTX and streams the generated file from memory. No AI/image service is used; spreadsheet formula-like input is escaped.
