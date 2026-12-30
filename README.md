# 2027 Yol Xəritəsi və Çəkili Planlayıcı

A personal roadmap planner built with React, Vite, TypeScript, Tailwind CSS, and Lucide icons. The Azerbaijani interface includes five persistent design systems, five planning views, weighted goal progress, daily task controls, full pillar and goal management, an AI assistant, and JSON backup and restore.

The annual view combines the weighted 2027 overview with pillar management. The quarterly view filters goals by Q1–Q4, while the monthly view groups goals by pillar and preselects the active month when creating a goal. The weekly view selects any ISO week in 2027 and saves goal check-offs and progress to local storage.

Choose among **Sakit Gecə**, **İsti Kağız**, **Memarlıq**, **Neo-Tactile**, and **Meşə Sakitliyi** from the header. Existing `dark`, `light`, and `daylight` theme values are migrated to the closest design system without changing planner records.

## Development

```sh
npm install
npm run dev
```

## Validation

```sh
npm run build
npm run lint
```

Planner data is saved in local storage under `roadmap_2027_planner_v5_today`. Use **İxrac et** to download a JSON backup, **İdxal et** to restore one, **Bərpa et** to restore the initial eight directions and nine goals, or **Təmizlə** to clear goals and progress.

Seed records live in `src/data/initialData.js`; weighted annual, pillar, quarterly, monthly, and weekly calculations are in `src/utils/calculations.js`. Goal point weights are distributed evenly over the ISO weeks that overlap each goal's assigned month, so weekly target points add up to the monthly and annual totals.

## Optional Supabase account and cloud sync

Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to enable email/password accounts. Without both values, the planner remains local-only. Apply `backend/sql/schema.sql` to the Supabase project before using account or sync features.

After signing in, use **Yerli məlumatları hesaba köçür** to migrate this browser's pillars, goals, daily/weekly tasks, and AI memories. Existing cloud rows are preserved during this initial migration; it adds newly identified records rather than replacing cloud records. After migration, planner changes and AI memory edits sync to that account. JSON backup, restore, reset, and clear remain available locally.

## AI Köməkçi

The assistant opens in a slide-over drawer and can expand into a full-screen workspace. Its memory and notification settings use separate local storage keys, leaving planner backups unchanged. The chat works in local mock mode by default; configure `VITE_API_BASE_URL` to connect a backend.

The adapter sends `POST {VITE_API_BASE_URL}/api/ai/chat` with `{ messages, plannerContext, allowHeavyModels }`. It expects JSON containing a non-empty `reply`, with optional `memoryProposal` (`category`, `content`), `approvalProposal` (`summary`, `preview`, `risk`, optional `actionType` and `week`), and `costAzn`. Network failures switch to the visible local mock mode; other server errors are shown in the chat.
