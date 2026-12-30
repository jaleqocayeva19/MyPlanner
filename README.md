# 2027 Yol Xəritəsi və Çəkili Planlayıcı

A personal roadmap planner built with React, Vite, TypeScript, Tailwind CSS, and Lucide icons. The Azerbaijani interface includes four persistent design themes, five planning views, weighted goal progress, daily task controls, full pillar and goal management, and JSON backup and restore.

The annual view combines the weighted 2027 overview with pillar management. The quarterly view filters goals by Q1–Q4, while the monthly view groups goals by pillar and preselects the active month when creating a goal. The weekly view selects any ISO week in 2027 and saves goal check-offs and progress to local storage.

Choose among **Sakit Gecə**, **İsti Kağız**, **Meşə Sakitliyi**, and **Minimal Açıq** from the header. Existing `dark` and `light` theme values are migrated to the matching new palettes without changing planner records.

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
