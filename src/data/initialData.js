// @ts-check

/**
 * @typedef {'todo' | 'in_progress' | 'done'} GoalStatus
 * @typedef {'midnight' | 'paper' | 'architecture' | 'tactile' | 'forest'} Theme
 * @typedef {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   weight: number,
 *   color: string,
 *   icon: string
 * }} Pillar
 * @typedef {{
 *   id: string,
 *   title: string,
 *   description: string,
 *   pillarId: string,
 *   quarter: number,
 *   month: number,
 *   weight: number,
 *   status: GoalStatus,
 *   progress: number
 * }} Goal
 * @typedef {{
 *   pillars: Pillar[],
 *   goals: Goal[],
 *   tasks: { id: string, title: string, description: string, done: boolean, status: GoalStatus, progress: number, priority: number, week?: number }[],
 *   periodWeights: { months: Record<string, Record<string, number>>, quarters: Record<string, Record<string, number>> },
 *   dailyHistory: Record<string, number>,
 *   dailyLogs: Record<string, { earnedPoints: number }>,
 *   dailyTarget: number,
 *   timerSessions: { id: string, goalId: string, date: string, seconds: number, completedAt: number }[],
 *   activeTimer: { id: string, goalId: string, date: string, durationMinutes: number, elapsedSeconds: number, startedAt: number | null } | null,
 *   streakThreshold: 80 | 100,
 *   unlockedBadges: number[],
 *   theme: Theme
 * }} PlannerData
 */

/** @type {Pillar[]} */
export const INITIAL_PILLARS = [
  { id: 'education', name: 'Təhsil', description: 'Universitet və akademik məqsədlər', weight: 15, color: 'sage', icon: 'book' },
  { id: 'career', name: 'Karyera', description: 'İş təcrübəsi və peşəkar inkişaf', weight: 20, color: 'clay', icon: 'briefcase' },
  { id: 'technical-development', name: 'Texniki İnkişaf', description: 'Texniki biliklər və mühəndislik bacarıqları', weight: 20, color: 'blue', icon: 'code' },
  { id: 'personal-projects', name: 'Şəxsi Layihələr', description: 'Şəxsi təşəbbüslər və layihələr', weight: 5, color: 'gold', icon: 'sparkles' },
  { id: 'languages', name: 'Dillər', description: 'Dil bilikləri və beynəlxalq ünsiyyət', weight: 15, color: 'rose', icon: 'languages' },
  { id: 'international-path', name: 'Beynəlxalq Yol', description: 'Beynəlxalq təcrübə və imkanlar', weight: 10, color: 'sage', icon: 'compass' },
  { id: 'finance-discipline', name: 'Maliyyə və Şəxsi İntizam', description: 'Maliyyə sabitliyi və davamlı vərdişlər', weight: 10, color: 'gold', icon: 'wallet' },
  { id: 'extras', name: 'Əlavələr', description: 'Digər vacib istiqamətlər', weight: 5, color: 'clay', icon: 'leaf' },
]

/** @type {Goal[]} */
export const INITIAL_GOALS = [
  {
    id: 'university-average',
    title: 'Universitet ortalaması',
    description: 'Universitetdə ortalamanı 90+ səviyyəsində saxlamaq',
    pillarId: 'education',
    quarter: 4,
    month: 12,
    weight: 20,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'miq-exam',
    title: 'MİQ imtahanı',
    description: '2027-ci ildən MİQ imtahanına ciddi hazırlaşmaq və universiteti bitirdikdən sonra müəllim kimi işə başlamaq',
    pillarId: 'education',
    quarter: 1,
    month: 3,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'domestic-university-research',
    title: 'Ölkədaxili universitet araşdırması',
    description: 'Azərbaycanda keçirilən universitetdaxili elmi konfrans/araşdırmada iştirak etmək',
    pillarId: 'education',
    quarter: 2,
    month: 6,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'english-language',
    title: 'İngilis dili',
    description: 'B2/C1 səviyyəsinə çatmaq və IELTS hazırlığını tamamlamaq',
    pillarId: 'languages',
    quarter: 4,
    month: 12,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'remote-work',
    title: 'Distant iş / Virtual Assistant',
    description: 'Təhsillə paralel distant iş və gəlir axını qurmaq',
    pillarId: 'career',
    quarter: 2,
    month: 6,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'ml-engineering',
    title: 'ML Engineering',
    description: 'Machine Learning və MLOps üzrə real layihələr və bacarıqlar toplamaq',
    pillarId: 'technical-development',
    quarter: 1,
    month: 1,
    weight: 15,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'icpc-preparation',
    title: 'ICPC hazırlığı',
    description: 'Alqoritm və kodlaşdırma məşqlərini davam etdirmək',
    pillarId: 'technical-development',
    quarter: 3,
    month: 9,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'savings',
    title: 'Gəlirlərin yığılması',
    description: 'Qazanılan gəlirdən mütəmadi qənaət və yatırım bazası yaratmaq',
    pillarId: 'finance-discipline',
    quarter: 4,
    month: 11,
    weight: 10,
    status: 'todo',
    progress: 0,
  },
  {
    id: 'international-experience',
    title: 'Xarici səyahət / təcrübə',
    description: '2027-də beynəlxalq proqram və ya səyahət təcrübəsi qazanmaq',
    pillarId: 'international-path',
    quarter: 4,
    month: 12,
    weight: 5,
    status: 'todo',
    progress: 0,
  },
]

/** @type {PlannerData} */
export const INITIAL_DATA = {
  pillars: INITIAL_PILLARS,
  goals: INITIAL_GOALS,
  tasks: [
    { id: 'task-1', title: 'Günün əsas prioritetini seç', description: '', done: false, status: 'todo', progress: 0, priority: 3 },
    { id: 'task-2', title: '20 dəqiqə öyrənməyə vaxt ayır', description: '', done: false, status: 'todo', progress: 0, priority: 2 },
    { id: 'task-3', title: 'Günün sonunda irəliləyişini yoxla', description: '', done: false, status: 'todo', progress: 0, priority: 1 },
  ],
  periodWeights: { months: {}, quarters: {} },
  dailyHistory: {},
  dailyLogs: {},
  dailyTarget: 50,
  timerSessions: [],
  activeTimer: null,
  streakThreshold: 80,
  unlockedBadges: [],
  theme: 'midnight',
}

export const STORAGE_KEY = 'roadmap_2027_planner_v5_today'
