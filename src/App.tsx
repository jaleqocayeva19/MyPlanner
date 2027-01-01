import { useCallback, useEffect, useRef, useState, type ChangeEvent, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import {
  Award,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudOff,
  Code2,
  Compass,
  Flame,
  Leaf,
  Languages,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  Timer,
  Trash2,
  Trophy,
  UserRound,
  Wallet,
  X,
} from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { INITIAL_DATA, STORAGE_KEY } from './data/initialData.js'
import { AiAgentDrawer } from './components/AiAgentDrawer'
import { AccountModal } from './components/AccountModal'
import { approveAgentAction as approveAgentActionRequest } from './services/aiAgentService.js'
import {
  countCloudData,
  ensureLocalTaskIdForCloudId,
  getMigrationState,
  hasLocalPlannerData,
  migrateLocalData,
  plannerSyncSnapshot,
  syncLocalData,
} from './lib/cloudSync'
import { supabase } from './lib/supabase.js'
import {
  addDays,
  fromDateKey,
  getDaysInMonth,
  getDaysInYear,
  getEarnedPointsForDate,
  getGoalBalForDate,
  getMonthStart,
  getWeekStart,
  isGoalScheduled,
  scoreDateRange,
  scoreDay,
  toDateKey,
} from './utils/weightedGoals.js'
import {
  calculateMonthlyMetrics,
  calculatePillarMetrics,
  calculateQuarterlyMetrics,
  calculateStreakDays,
  calculateWeeklyMetrics,
  validatePillarWeights,
} from './utils/calculations.js'
import './App.css'

type TabId = 'today' | 'weekly' | 'monthly' | 'quarterly' | 'annual'
type Theme = 'midnight' | 'paper' | 'architecture' | 'tactile' | 'forest'
type LegacyTheme = 'dark' | 'light' | 'daylight'

type Pillar = {
  id: string
  name: string
  description: string
  weight: number
  icon: string
  color: string
}

type Goal = {
  id: string
  title: string
  description: string
  pillarId: string
  quarter: number
  month: number
  weight: number
  status: 'todo' | 'in_progress' | 'done'
  progress: number
  bal: number
  durationMinutes: number
  startDate: string
  endDate?: string
  recurrence: 'daily' | 'weekdays' | 'custom_days' | 'once'
  customDays: number[]
  completedDates: string[]
  overrides: Record<string, GoalOverride>
  legacy?: { weight: number; progress: number; status: GoalStatus }
}

type GoalStatus = Goal['status']

type GoalOverride = { bal?: number; durationMinutes?: number; notes?: string }
type DailyLog = { earnedPoints: number; focusedMinutes?: Record<string, number> }
type TimerSession = { id: string; goalId: string; date: string; seconds: number; completedAt: number }
type ActiveTimer = {
  id: string
  goalId: string
  date: string
  durationMinutes: number
  elapsedSeconds: number
  startedAt: number | null
}

type PlannerTask = {
  id: string
  title: string
  description: string
  done: boolean
  status: GoalStatus
  progress: number
  priority: number
  week?: number
}

type PeriodWeightMap = Record<string, Record<string, number>>
type PeriodWeights = { months: PeriodWeightMap; quarters: PeriodWeightMap }
type DailyHistory = Record<string, number>
type SyncStatus = 'local' | 'syncing' | 'synced' | 'error'

type PlannerData = {
  pillars: Pillar[]
  goals: Goal[]
  tasks: PlannerTask[]
  dailyLogs: Record<string, DailyLog>
  periodWeights: PeriodWeights
  dailyHistory: DailyHistory
  dailyTarget: number
  timerSessions: TimerSession[]
  activeTimer: ActiveTimer | null
  dailyTaskDate?: string
  streakThreshold: 80 | 100
  unlockedBadges: number[]
  theme: Theme
}

type LegacyGoalData = Pick<Goal, 'id' | 'title' | 'description' | 'pillarId' | 'quarter' | 'month' | 'weight' | 'status' | 'progress'>

type ImportablePlannerData = Omit<PlannerData, 'theme' | 'periodWeights' | 'dailyHistory' | 'dailyLogs' | 'dailyTarget' | 'timerSessions' | 'activeTimer' | 'streakThreshold' | 'unlockedBadges' | 'tasks' | 'goals'> & {
  goals: (Goal | LegacyGoalData)[]
  tasks?: PlannerTask[]
  theme: Theme | LegacyTheme
  periodWeights?: PeriodWeights
  dailyHistory?: DailyHistory
  dailyLogs?: Record<string, DailyLog>
  dailyTarget?: number
  timerSessions?: TimerSession[]
  activeTimer?: ActiveTimer | null
  streakThreshold?: 80 | 100
  unlockedBadges?: number[]
}

const TABS: { id: TabId; label: string; icon: typeof CalendarDays }[] = [
  { id: 'today', label: 'Bu gün', icon: Sun },
  { id: 'weekly', label: 'Həftəlik', icon: CheckCircle2 },
  { id: 'monthly', label: 'Aylıq', icon: CalendarDays },
  { id: 'quarterly', label: 'Rüblük', icon: Target },
  { id: 'annual', label: 'İllik', icon: Compass },
]

const THEME_OPTIONS: { id: Theme; label: string; description: string }[] = [
  { id: 'midnight', label: 'Sakit Gecə', description: 'Modern şüşə · dərin göy' },
  { id: 'paper', label: 'İsti Kağız', description: 'Redaksiya dəftəri · krem' },
  { id: 'architecture', label: 'Memarlıq', description: 'Kəskin bento · qrafit' },
  { id: 'tactile', label: 'Neo-Tactile', description: 'Aydın kontur · yumşaq qum' },
  { id: 'forest', label: 'Meşə Sakitliyi', description: 'Orqanik sakitlik · şam' },
]

const MONTHLY_BADGE_THRESHOLD = 75

const PILLAR_ICONS: Record<string, typeof Compass> = {
  briefcase: BriefcaseBusiness,
  wallet: Wallet,
  book: BookOpen,
  code: Code2,
  languages: Languages,
  compass: Compass,
  leaf: Leaf,
  sparkles: Sparkles,
}

function isPeriodWeightMap(value: unknown, maxPeriod: number): value is PeriodWeightMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([period, weights]) => {
    if (!Number.isInteger(Number(period)) || Number(period) < 1 || Number(period) > maxPeriod) return false
    if (!weights || typeof weights !== 'object' || Array.isArray(weights)) return false
    return Object.entries(weights).every(([goalId, weight]) =>
      goalId.length > 0 && Number.isFinite(weight) && Number(weight) >= 0 && Number(weight) <= 100)
  })
}

function isPeriodWeights(value: unknown): value is PeriodWeights {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const weights = value as Record<string, unknown>
  return isPeriodWeightMap(weights.months, 12) && isPeriodWeightMap(weights.quarters, 4)
}

function isDailyHistory(value: unknown): value is DailyHistory {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([date, completion]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(completion)
    && Number(completion) >= 0
    && Number(completion) <= 100)
}

function isDailyLogs(value: unknown): value is Record<string, DailyLog> {
  if (!isRecord(value)) return false
  return Object.entries(value).every(([date, log]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date)
    && isRecord(log)
    && Number.isFinite(log.earnedPoints)
    && Number(log.earnedPoints) >= 0
    && (log.focusedMinutes === undefined || (isRecord(log.focusedMinutes)
      && Object.values(log.focusedMinutes).every((minutes) => Number.isFinite(minutes) && Number(minutes) >= 0))))
}

function isTimerSession(value: unknown) {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.goalId === 'string'
    && typeof value.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && Number.isFinite(value.seconds)
    && Number(value.seconds) >= 0
    && Number.isFinite(value.completedAt)
}

function isActiveTimer(value: unknown): value is ActiveTimer {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.goalId === 'string'
    && typeof value.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && Number.isFinite(value.durationMinutes)
    && Number(value.durationMinutes) > 0
    && Number.isFinite(value.elapsedSeconds)
    && Number(value.elapsedSeconds) >= 0
    && (value.startedAt === null || Number.isFinite(value.startedAt))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isUnifiedGoal(value: unknown): value is Goal {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && typeof value.title === 'string'
    && typeof value.description === 'string'
    && typeof value.pillarId === 'string'
    && Number.isInteger(value.quarter)
    && Number.isInteger(value.month)
    && Number.isFinite(value.weight)
    && ['todo', 'in_progress', 'done'].includes(String(value.status))
    && Number.isFinite(value.progress)
    && Number.isFinite(value.bal)
    && Number(value.bal) >= 1
    && Number(value.bal) <= 10
    && Number.isFinite(value.durationMinutes)
    && Number(value.durationMinutes) > 0
    && typeof value.startDate === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.startDate)
    && (value.endDate === undefined || (typeof value.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.endDate)))
    && ['daily', 'weekdays', 'custom_days', 'once'].includes(String(value.recurrence))
    && Array.isArray(value.customDays)
    && value.customDays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    && Array.isArray(value.completedDates)
    && value.completedDates.every((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))
    && isRecord(value.overrides)
    && Object.entries(value.overrides).every(([date, override]) =>
      /^\d{4}-\d{2}-\d{2}$/.test(date)
      && isRecord(override)
      && (override.bal === undefined || (Number.isFinite(override.bal) && Number(override.bal) >= 1 && Number(override.bal) <= 10))
      && (override.durationMinutes === undefined || (Number.isFinite(override.durationMinutes) && Number(override.durationMinutes) > 0))
      && (override.notes === undefined || typeof override.notes === 'string'))
}

function isGoalRecurrence(value: unknown): value is Goal['recurrence'] {
  return value === 'daily' || value === 'weekdays' || value === 'custom_days' || value === 'once'
}

function isLegacyGoal(value: unknown): value is LegacyGoalData {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && typeof value.title === 'string'
    && typeof value.description === 'string'
    && typeof value.pillarId === 'string'
    && Number.isInteger(value.quarter)
    && Number(value.quarter) >= 1
    && Number(value.quarter) <= 4
    && Number.isInteger(value.month)
    && Number(value.month) >= 1
    && Number(value.month) <= 12
    && Number.isFinite(value.weight)
    && Number(value.weight) >= 0
    && ['todo', 'in_progress', 'done'].includes(String(value.status))
    && Number.isFinite(value.progress)
    && Number(value.progress) >= 0
    && Number(value.progress) <= 100
}

function isLegacyTask(value: unknown) {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && typeof value.title === 'string'
    && typeof value.done === 'boolean'
    && (value.description === undefined || typeof value.description === 'string')
    && (value.status === undefined || ['todo', 'in_progress', 'done'].includes(String(value.status)))
    && (value.progress === undefined || (Number.isFinite(value.progress) && Number(value.progress) >= 0 && Number(value.progress) <= 100))
    && (value.priority === undefined || (Number.isFinite(value.priority) && Number(value.priority) >= 0))
    && (value.week === undefined || (Number.isInteger(value.week) && Number(value.week) >= 1 && Number(value.week) <= 52))
}

function isPlannerData(value: unknown): value is ImportablePlannerData {
  if (!isRecord(value)) return false
  const candidate = value
  return Array.isArray(candidate.pillars)
    && Array.isArray(candidate.goals)
    && (candidate.tasks === undefined || Array.isArray(candidate.tasks))
    && candidate.pillars.every((item) => item
      && typeof item.id === 'string'
      && typeof item.name === 'string'
      && typeof item.description === 'string'
      && typeof item.color === 'string'
      && typeof item.icon === 'string'
      && Number.isFinite(item.weight)
      && Number(item.weight) >= 0)
    && candidate.goals.every((item) => isUnifiedGoal(item) || isLegacyGoal(item))
    && (candidate.tasks === undefined || candidate.tasks.every(isLegacyTask))
    && (candidate.periodWeights === undefined || isPeriodWeights(candidate.periodWeights))
    && (candidate.dailyHistory === undefined || isDailyHistory(candidate.dailyHistory))
    && (candidate.dailyLogs === undefined || isDailyLogs(candidate.dailyLogs))
    && (candidate.dailyTarget === undefined || (Number.isFinite(candidate.dailyTarget) && Number(candidate.dailyTarget) > 0))
    && (candidate.timerSessions === undefined || (Array.isArray(candidate.timerSessions) && candidate.timerSessions.every(isTimerSession)))
    && (candidate.activeTimer === undefined || candidate.activeTimer === null || isActiveTimer(candidate.activeTimer))
    && (candidate.dailyTaskDate === undefined || (typeof candidate.dailyTaskDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(candidate.dailyTaskDate)))
    && (candidate.streakThreshold === undefined || candidate.streakThreshold === 80 || candidate.streakThreshold === 100)
    && (candidate.unlockedBadges === undefined || (Array.isArray(candidate.unlockedBadges)
      && candidate.unlockedBadges.every((month) => Number.isInteger(month) && month >= 1 && month <= 12)))
    && (candidate.theme === 'midnight'
      || candidate.theme === 'paper'
      || candidate.theme === 'architecture'
      || candidate.theme === 'tactile'
      || candidate.theme === 'forest'
      || candidate.theme === 'daylight'
      || candidate.theme === 'dark'
      || candidate.theme === 'light')
}

function normalizeTheme(theme: Theme | LegacyTheme): Theme {
  if (theme === 'dark') return 'midnight'
  if (theme === 'light') return 'paper'
  if (theme === 'daylight') return 'tactile'
  return theme
}

function normalizePlannerData(data: ImportablePlannerData): PlannerData {
  const today = getLocalDateKey(new Date())
  const rawTasks = data.tasks ?? []
  const fallbackPillarId = data.pillars[0]?.id ?? ''
  const goals: Goal[] = data.goals.map((value) => {
    if (isUnifiedGoal(value)) {
      const month = Number(value.startDate.slice(5, 7))
      const quarter = Math.ceil(month / 3)
      return {
        ...value,
        bal: Math.round(Number(value.bal)),
        durationMinutes: Math.max(1, Math.round(Number(value.durationMinutes))),
        month,
        quarter,
        weight: Math.round(Number(value.bal)),
        status: value.completedDates.includes(today) ? 'done' : 'todo',
        progress: value.completedDates.includes(today) ? 100 : 0,
        customDays: [...value.customDays] as number[],
        completedDates: [...new Set(value.completedDates as string[])],
        overrides: value.overrides as Record<string, GoalOverride>,
      }
    }
    const legacy = value as LegacyGoalData
    const bal = Math.min(10, Math.max(1, Math.round(legacy.weight)))
    return {
      ...legacy,
      bal,
      weight: bal,
      status: 'todo',
      progress: 0,
      durationMinutes: 30,
      startDate: today,
      recurrence: 'daily',
      customDays: [],
      completedDates: [],
      overrides: {},
      legacy: { weight: legacy.weight, progress: legacy.progress, status: legacy.status },
    }
  })
  for (const [index, value] of rawTasks.entries()) {
    const task = value as PlannerTask
    const weekly = task.week !== undefined
    const startDate = weekly
      ? addDays('2027-01-04', (task.week! - 1) * 7)
      : data.dailyTaskDate ?? today
    const bal = Math.min(10, Math.max(1, Math.round(task.priority ?? rawTasks.length - index)))
    const completedDates = !weekly && task.done && (data.dailyTaskDate ?? today) === today ? [today] : []
    goals.push({
      id: task.id,
      title: task.title,
      description: task.description ?? '',
      pillarId: fallbackPillarId,
      quarter: Math.ceil(Number(startDate.slice(5, 7)) / 3),
      month: Number(startDate.slice(5, 7)),
      weight: bal,
      status: completedDates.length ? 'done' : 'todo',
      progress: completedDates.length ? 100 : 0,
      bal,
      durationMinutes: 30,
      startDate,
      recurrence: weekly ? 'once' : 'daily',
      customDays: [],
      completedDates,
      overrides: {},
      legacy: { weight: task.priority ?? 1, progress: task.progress ?? (task.done ? 100 : 0), status: task.status ?? (task.done ? 'done' : 'todo') },
    })
  }
  const dailyLogs = { ...(data.dailyLogs ?? {}) }
  const completedToday = goals.filter((goal) =>
    goal.completedDates.includes(today) && rawTasks.some((task) => task.id === goal.id))
  if (completedToday.length > 0 && !dailyLogs[today]) {
    dailyLogs[today] = { earnedPoints: completedToday.reduce((total, goal) => total + goal.bal, 0) }
  }
  return {
    ...data,
    theme: normalizeTheme(data.theme),
    periodWeights: prunePeriodWeights(data.periodWeights ?? { months: {}, quarters: {} }, new Set(goals.map((goal) => goal.id))),
    dailyHistory: data.dailyHistory ?? {},
    dailyLogs,
    dailyTarget: Math.max(1, Math.round(data.dailyTarget ?? 50)),
    timerSessions: data.timerSessions ?? [],
    activeTimer: data.activeTimer ?? null,
    dailyTaskDate: today,
    streakThreshold: data.streakThreshold ?? 80,
    unlockedBadges: [...new Set(data.unlockedBadges ?? [])].sort((first, second) => first - second),
    goals,
    tasks: [],
  }
}

function preparePlannerData(data: PlannerData): PlannerData {
  const dailyHistory = { ...data.dailyHistory }
  for (const [date, log] of Object.entries(data.dailyLogs)) {
    dailyHistory[date] = Math.min(100, Math.max(0, log.earnedPoints / data.dailyTarget * 100))
  }
  const unlockedBadges = new Set(data.unlockedBadges)
  for (const metric of calculateMonthlyMetrics(data.goals, data.periodWeights.months)) {
    if (metric.completion >= MONTHLY_BADGE_THRESHOLD) unlockedBadges.add(metric.month)
  }
  return {
    ...data,
    dailyHistory,
    unlockedBadges: unlockedBadges.size === data.unlockedBadges.length
      ? data.unlockedBadges
      : [...unlockedBadges].sort((first, second) => first - second),
  }
}

function prunePeriodWeights(periodWeights: PeriodWeights, goalIds: Set<string>): PeriodWeights {
  const prune = (periods: PeriodWeightMap) => Object.fromEntries(
    Object.entries(periods).map(([period, weights]) => [
      period,
      Object.fromEntries(Object.entries(weights).filter(([goalId]) => goalIds.has(goalId))),
    ]),
  )
  return { months: prune(periodWeights.months), quarters: prune(periodWeights.quarters) }
}

function getLocalDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatDateAzerbaijani(dateKey: string) {
  const date = fromDateKey(dateKey)
  const weekdays = ['bazar', 'bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə']
  const months = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr']
  return `${weekdays[date.getDay()]}, ${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`
}

function withGoalCompletion(data: PlannerData, goalId: string, date: string, completed: boolean): PlannerData {
  const goal = data.goals.find((item) => item.id === goalId)
  if (!goal) return data
  const wasCompleted = goal.completedDates.includes(date)
  if (wasCompleted === completed) return data

  const previousPoints = getEarnedPointsForDate(data.goals, date, data.dailyLogs, data.dailyHistory, data.dailyTarget)
  const pointChange = getGoalBalForDate(goal, date) * (completed ? 1 : -1)
  const earnedPoints = Math.max(0, previousPoints + pointChange)
  const completedDates = completed
    ? [...goal.completedDates, date]
    : goal.completedDates.filter((completedDate) => completedDate !== date)
  const today = getLocalDateKey(new Date())
  return {
    ...data,
    goals: data.goals.map((item) => item.id === goalId
      ? {
        ...item,
        completedDates,
        ...(date === today ? { status: completed ? 'done' : 'todo', progress: completed ? 100 : 0 } : {}),
      }
      : item),
    dailyLogs: { ...data.dailyLogs, [date]: { ...data.dailyLogs[date], earnedPoints } },
    dailyHistory: {
      ...data.dailyHistory,
      [date]: Math.min(100, earnedPoints / data.dailyTarget * 100),
    },
  }
}

function getScheduledDates(goal: Goal, startDate: string, endDate: string) {
  const dates: string[] = []
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    if (isGoalScheduled(goal, date)) dates.push(date)
  }
  return dates
}

function getCurrentPlannerWeek(weeks: ReturnType<typeof calculateWeeklyMetrics>, date = getLocalDateKey(new Date())) {
  return weeks.find((week) => week.startDate <= date && week.endDate >= date)?.week ?? 1
}

const STATUS_LABELS: Record<GoalStatus, string> = {
  todo: 'Gözləyir',
  in_progress: 'Davam edir',
  done: 'Tamamlandı',
}

function createId() {
  return crypto.randomUUID()
}

function readSavedData(): { data: PlannerData; message: string } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return { data: preparePlannerData(normalizePlannerData(INITIAL_DATA)), message: '' }
    const parsed: unknown = JSON.parse(saved)
    if (isPlannerData(parsed)) return { data: preparePlannerData(normalizePlannerData(parsed)), message: '' }
    return { data: preparePlannerData(normalizePlannerData(INITIAL_DATA)), message: 'Saxlanmış məlumatlar oxunmadı; ilkin məlumatlar göstərilir.' }
  } catch {
    return { data: preparePlannerData(normalizePlannerData(INITIAL_DATA)), message: 'Saxlanmış məlumatlar oxunmadı; ilkin məlumatlar göstərilir.' }
  }
}

function App() {
  const [initial] = useState(readSavedData)
  const [data, setDataState] = useState<PlannerData>(initial.data)
  const setData: Dispatch<SetStateAction<PlannerData>> = (update) => {
    setDataState((current) => preparePlannerData(
      typeof update === 'function' ? update(current) : update,
    ))
  }
  const [activeTab, setActiveTab] = useState<TabId>('today')
  const [selectedDate, setSelectedDate] = useState(() => toDateKey())
  const [annualSection, setAnnualSection] = useState<'overview' | 'pillars'>('overview')
  const [selectedQuarter, setSelectedQuarter] = useState(() => {
    const now = new Date()
    return now.getFullYear() === 2027 ? Math.floor(now.getMonth() / 3) + 1 : 1
  })
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null)
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)
  const [aiAgentOpen, setAiAgentOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [session, setSession] = useState<Session | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local')
  const [migrationCheckedUserId, setMigrationCheckedUserId] = useState<string | null>(null)
  const [migratedUserId, setMigratedUserId] = useState<string | null>(null)
  const [cloudCounts, setCloudCounts] = useState<{ pillars: number; tasks: number; memories: number } | null>(null)
  const [migrationError, setMigrationError] = useState('')
  const [memoryRevision, setMemoryRevision] = useState(0)
  const theme = data.theme
  const [notice, setNotice] = useState(initial.message)
  const fileInput = useRef<HTMLInputElement>(null)
  const [goalModal, setGoalModal] = useState<{
    goal: Goal | null
    pillarId: string | null
    initialDate: string
  } | null>(null)
  const [pillarModal, setPillarModal] = useState<Pillar | 'new' | null>(null)
  const [pillarToDelete, setPillarToDelete] = useState<Pillar | null>(null)
  const [confirmation, setConfirmation] = useState<'restore' | 'clear' | null>(null)
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve())
  const syncGenerationRef = useRef(0)
  const sessionUserIdRef = useRef<string | null>(null)
  const acceptSession = useCallback((nextSession: Session | null) => {
    const nextUserId = nextSession?.user.id ?? null
    if (sessionUserIdRef.current !== nextUserId) {
      setMigratedUserId(null)
      setMigrationCheckedUserId(null)
      setCloudCounts(null)
      setMigrationError('')
      setSyncStatus('local')
      sessionUserIdRef.current = nextUserId
    }
    setSession(nextSession)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.design = theme
  }, [theme])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch (error) {
      console.error('Plan məlumatları bu cihazda saxlanıla bilmədi.', error)
    }
  }, [data])

  useEffect(() => {
    const timer = data.activeTimer
    if (!timer || timer.startedAt === null) return
    let finalized = false
    const interval = window.setInterval(() => {
      const elapsed = timer.elapsedSeconds + Math.floor((Date.now() - timer.startedAt!) / 1000)
      if (elapsed < timer.durationMinutes * 60 || finalized) return
      finalized = true
      window.clearInterval(interval)
      setData((current) => {
        if (current.activeTimer?.id !== timer.id) return current
        const seconds = Math.round(timer.durationMinutes * 60)
        const session: TimerSession = {
          id: timer.id,
          goalId: timer.goalId,
          date: timer.date,
          seconds,
          completedAt: Date.now(),
        }
        const log = current.dailyLogs[timer.date] ?? { earnedPoints: 0 }
        const focusedMinutes = {
          ...(log.focusedMinutes ?? {}),
          [timer.goalId]: (log.focusedMinutes?.[timer.goalId] ?? 0) + Math.floor(seconds / 60),
        }
        return {
          ...current,
          activeTimer: null,
          timerSessions: [...current.timerSessions, session],
          dailyLogs: { ...current.dailyLogs, [timer.date]: { ...log, focusedMinutes } },
        }
      })
      setNotice('Fokus sessiyası tamamlandı və vaxt qeydə alındı.')
    }, 500)
    return () => window.clearInterval(interval)
  }, [data.activeTimer])

  useEffect(() => {
    if (!supabase) return
    let active = true
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      acceptSession(nextSession)
    })
    void supabase.auth.getSession().then(({ data: result, error }) => {
      if (!active) return
      if (error) {
        setNotice(`Hesab məlumatları oxunmadı: ${error.message}`)
        return
      }
      acceptSession(result.session)
    })
    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [acceptSession])

  useEffect(() => {
    const userId = session?.user.id
    if (!supabase || !userId) return
    const client = supabase
    let active = true
    void Promise.resolve().then(async () => {
      const alreadyMigrated = getMigrationState(userId)
      const counts = await countCloudData(client, userId)
      return { alreadyMigrated, counts }
    }).then(({ alreadyMigrated, counts }) => {
      if (!active) return
      setMigratedUserId(alreadyMigrated ? userId : null)
      setMigrationCheckedUserId(userId)
      setCloudCounts(counts)
      setMigrationError('')
      setSyncStatus(alreadyMigrated ? 'syncing' : 'local')
    }).catch((error: unknown) => {
      if (!active) return
      setMigrationError(error instanceof Error ? error.message : 'Bulud məlumatlarını yoxlamaq mümkün olmadı.')
      setMigrationCheckedUserId(userId)
      setSyncStatus('error')
    })
    return () => {
      active = false
    }
  }, [session?.user.id])

  useEffect(() => {
    const userId = session?.user.id
    if (!supabase || !userId || migratedUserId !== userId) return
    const generation = ++syncGenerationRef.current
    const timeout = window.setTimeout(() => {
      syncQueueRef.current = syncQueueRef.current.then(async () => {
        if (generation !== syncGenerationRef.current || !supabase) return
        setSyncStatus('syncing')
        await syncLocalData(supabase, userId, plannerSyncSnapshot(data))
        if (generation === syncGenerationRef.current) setSyncStatus('synced')
      }).catch((error: unknown) => {
        if (generation !== syncGenerationRef.current) return
        setSyncStatus('error')
        const message = error instanceof Error ? error.message : 'Buludla sinxronizasiya baş tutmadı.'
        setMigrationError(message)
        setNotice(`Buludla sinxronizasiya baş tutmadı: ${message}`)
      })
    }, 450)
    return () => window.clearTimeout(timeout)
  }, [data, memoryRevision, migratedUserId, session?.user.id])

  const onMemoryChange = useCallback(() => {
    setMemoryRevision((revision) => revision + 1)
  }, [])

  async function migrateLocalPlanner() {
    if (!supabase || !session) throw new Error('Əvvəlcə Supabase hesabına daxil olun.')
    setMigrationError('')
    setSyncStatus('syncing')
    try {
      await migrateLocalData(supabase, session.user.id, plannerSyncSnapshot(data))
      setMigratedUserId(session.user.id)
      setMigrationCheckedUserId(session.user.id)
      setSyncStatus('synced')
      setCloudCounts(await countCloudData(supabase, session.user.id))
      setNotice('Yerli məlumatlar hesaba köçürüldü. Sinxronizasiya aktivdir.')
    } catch (error) {
      setSyncStatus('error')
      const message = error instanceof Error ? error.message : 'Məlumatları hesaba köçürmək mümkün olmadı.'
      setMigrationError(message)
      throw error
    }
  }

  async function signOut() {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    setSession(null)
    setMigratedUserId(null)
    setMigrationCheckedUserId(null)
    setSyncStatus('local')
  }

  const migrationAvailable = Boolean(
    session
    && migrationCheckedUserId === session.user.id
    && migratedUserId !== session.user.id
    && hasLocalPlannerData(data),
  )

  const selectedYear = Number(selectedDate.slice(0, 4))
  const dailyScore = scoreDay(selectedDate, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
  const weeklyMetrics = calculateWeeklyMetrics(data.goals, selectedYear).map((week) => {
    const score = scoreDateRange(week.startDate, 7, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
    return { ...week, ...score, completedPoints: score.earnedPoints }
  })
  const activeWeek = selectedWeek ?? getCurrentPlannerWeek(weeklyMetrics, selectedDate)
  const yearScore = scoreDateRange(
    `${selectedYear}-01-01`,
    getDaysInYear(selectedYear),
    data.goals,
    data.dailyLogs,
    data.dailyHistory,
    data.dailyTarget,
  )
  const quarterlyMetrics = Array.from({ length: 4 }, (_, index) => {
    const quarterStartMonth = index * 3 + 1
    const startDate = `${selectedYear}-${String(quarterStartMonth).padStart(2, '0')}-01`
    const days = [0, 1, 2].reduce((total, offset) => total + getDaysInMonth(selectedYear, quarterStartMonth + offset), 0)
    const score = scoreDateRange(startDate, days, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
    return { quarter: index + 1, ...score, completedPoints: score.earnedPoints }
  })
  const monthlyMetrics = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1
    const startDate = `${selectedYear}-${String(month).padStart(2, '0')}-01`
    const score = scoreDateRange(startDate, getDaysInMonth(selectedYear, month), data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
    return { month, ...score, completedPoints: score.earnedPoints }
  })
  const averageProgress = yearScore.completion
  const dailyCompletion = dailyScore.completion
  const streakDays = calculateStreakDays(data.dailyHistory, data.streakThreshold)
  const pillarMetrics = calculatePillarMetrics(data.pillars, data.goals)

  function openGoalModal(goal: Goal | null = null, pillarId: string | null = null, initialDate = selectedDate) {
    setGoalModal({ goal, pillarId, initialDate })
  }

  function selectDate(date: string) {
    setSelectedDate(date)
    setSelectedWeek(null)
    setSelectedQuarter(Math.ceil(Number(date.slice(5, 7)) / 3))
  }

  function navigateToPillars() {
    setAnnualSection('pillars')
    setActiveTab('annual')
  }

  function selectTheme(nextTheme: Theme) {
    setData((current) => ({ ...current, theme: nextTheme }))
    setThemeMenuOpen(false)
  }

  function setStreakThreshold(threshold: 80 | 100) {
    setData((current) => ({ ...current, streakThreshold: threshold }))
  }

  function exportData() {
    try {
      const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = `${STORAGE_KEY}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('Ehtiyat nüsxəsi endirildi.')
    } catch {
      setNotice('Ehtiyat nüsxəsi yaradılarkən xəta baş verdi.')
    }
  }

  async function importData(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const imported = parsed && typeof parsed === 'object' && 'data' in parsed
        ? (parsed as { data: unknown }).data
        : parsed
      if (!isPlannerData(imported)) throw new Error('invalid backup')
      setData(normalizePlannerData(imported))
      setNotice('Ehtiyat nüsxəsi yükləndi.')
      setActiveTab('today')
    } catch {
      setNotice('Fayl oxunmadı. Düzgün JSON ehtiyat nüsxəsi seçin.')
    } finally {
      event.target.value = ''
    }
  }

  function restoreDefaults() {
    setData(normalizePlannerData({ ...structuredClone(INITIAL_DATA), theme }))
    setConfirmation(null)
    setNotice('İlkin plan bərpa edildi.')
  }

  function clearAll() {
    setData((current) => ({
      ...current,
      goals: [],
      tasks: [],
      periodWeights: { months: {}, quarters: {} },
      dailyHistory: {},
      dailyLogs: {},
      timerSessions: [],
      activeTimer: null,
      unlockedBadges: [],
    }))
    setConfirmation(null)
    setNotice('Məqsədlər və irəliləyiş təmizləndi.')
  }

  function cycleGoalStatus(goalId: string) {
    const goal = data.goals.find((item) => item.id === goalId)
    if (goal) setData((current) => withGoalCompletion(current, goalId, selectedDate, !goal.completedDates.includes(selectedDate)))
  }

  function setGoalProgress(goalId: string, progress: number) {
    setData((current) => withGoalCompletion(current, goalId, selectedDate, progress === 100))
  }

  function saveGoal(goal: Goal) {
    setData((current) => {
      const exists = current.goals.some((item) => item.id === goal.id)
      return {
        ...current,
        goals: exists
          ? current.goals.map((item) => item.id === goal.id ? goal : item)
          : [...current.goals, goal],
      }
    })
    setGoalModal(null)
    setNotice('Məqsəd yadda saxlanıldı.')
  }

  function deleteGoal(goalId: string) {
    if (!window.confirm('Məqsəd bu gündən arxivlənsin? Tarixi qeydlər saxlanılacaq.')) return
    const lastActiveDate = addDays(getLocalDateKey(new Date()), -1)
    setData((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === goalId
        ? { ...goal, endDate: goal.endDate && goal.endDate < lastActiveDate ? goal.endDate : lastActiveDate }
        : goal),
    }))
    setNotice('Məqsəd arxivləndi; tarixi qeydlər saxlanıldı.')
  }

  function setDailyTarget(target: number) {
    if (!Number.isFinite(target) || target < 1) return
    setData((current) => ({ ...current, dailyTarget: Math.round(target) }))
  }

  function updateGoalOverride(goalId: string, date: string, field: keyof GoalOverride, value: number | string | undefined) {
    setData((current) => ({
      ...current,
      goals: current.goals.map((goal) => {
        if (goal.id !== goalId) return goal
        const existing = goal.overrides[date] ?? {}
        const next = { ...existing }
        if (value === undefined || value === '') delete next[field]
        else if (field === 'notes') next.notes = String(value)
        else if (field === 'bal') next.bal = Math.min(10, Math.max(1, Math.round(Number(value))))
        else if (field === 'durationMinutes') next.durationMinutes = Math.max(1, Math.round(Number(value)))
        const overrides = { ...goal.overrides }
        if (Object.keys(next).length) overrides[date] = next
        else delete overrides[date]
        return { ...goal, overrides }
      }),
    }))
  }

  function startFocusTimer(goal: Goal, date: string) {
    if (data.activeTimer) {
      setNotice('Əvvəlcə aktiv taymeri dayandırın və ya sıfırlayın.')
      return
    }
    setData((current) => ({
      ...current,
      activeTimer: {
        id: createId(),
        goalId: goal.id,
        date,
        durationMinutes: goal.overrides[date]?.durationMinutes ?? goal.durationMinutes,
        elapsedSeconds: 0,
        startedAt: Date.now(),
      },
    }))
  }

  function pauseFocusTimer() {
    setData((current) => {
      const timer = current.activeTimer
      if (!timer || timer.startedAt === null) return current
      return {
        ...current,
        activeTimer: {
          ...timer,
          elapsedSeconds: timer.elapsedSeconds + Math.floor((Date.now() - timer.startedAt) / 1000),
          startedAt: null,
        },
      }
    })
  }

  function resumeFocusTimer() {
    setData((current) => current.activeTimer?.startedAt === null
      ? { ...current, activeTimer: { ...current.activeTimer, startedAt: Date.now() } }
      : current)
  }

  function resetFocusTimer() {
    setData((current) => current.activeTimer
      ? { ...current, activeTimer: { ...current.activeTimer, elapsedSeconds: 0, startedAt: null } }
      : current)
  }

  function savePillar(pillar: Pillar) {
    setData((current) => {
      const exists = current.pillars.some((item) => item.id === pillar.id)
      return {
        ...current,
        pillars: exists
          ? current.pillars.map((item) => item.id === pillar.id ? pillar : item)
          : [...current.pillars, pillar],
      }
    })
    setPillarModal(null)
    setNotice('İstiqamət yadda saxlanıldı.')
  }

  function deletePillar(pillarId: string, migrateToId?: string) {
    setData((current) => {
      const goals = current.goals.map((goal) => goal.pillarId === pillarId && migrateToId
        ? { ...goal, pillarId: migrateToId }
        : goal).filter((goal) => goal.pillarId !== pillarId)
      return {
        ...current,
        pillars: current.pillars.filter((pillar) => pillar.id !== pillarId),
        goals,
        periodWeights: prunePeriodWeights(current.periodWeights, new Set(goals.map((goal) => goal.id))),
      }
    })
    setPillarToDelete(null)
    setNotice(migrateToId ? 'İstiqamət silindi və məqsədlər köçürüldü.' : 'İstiqamət silindi.')
  }

  function balanceWeights() {
    if (!data.pillars.length) return
    const sourceWeights = data.pillars.map((pillar) => Math.max(0, pillar.weight))
    const total = sourceWeights.reduce((sum, weight) => sum + weight, 0)
    const rawWeights = sourceWeights.map((weight) => total > 0 ? weight / total * 100 : 100 / sourceWeights.length)
    const balancedWeights = rawWeights.map(Math.floor)
    const remaining = 100 - balancedWeights.reduce((sum, weight) => sum + weight, 0)
    const remainderOrder = rawWeights
      .map((weight, index) => ({ index, remainder: weight - Math.floor(weight) }))
      .sort((a, b) => b.remainder - a.remainder)
    for (let index = 0; index < remaining; index += 1) {
      balancedWeights[remainderOrder[index].index] += 1
    }
    setData((current) => ({
      ...current,
      pillars: current.pillars.map((pillar, index) => ({ ...pillar, weight: balancedWeights[index] })),
    }))
    setNotice('İstiqamət çəkiləri 100%-ə balanslaşdırıldı.')
  }

  function addAgentWeeklyTasks(week: number, titles: string[]) {
    const existingTitles = new Set(data.goals
      .filter((goal) => goal.recurrence === 'once' && goal.startDate === weeklyMetrics.find((item) => item.week === week)?.startDate)
      .map((goal) => goal.title.trim().toLocaleLowerCase('az')))
    const uniqueTitles = [...new Set(titles.map((title) => title.trim()).filter(Boolean))]
      .filter((title) => !existingTitles.has(title.toLocaleLowerCase('az')))
    if (!uniqueTitles.length) {
      setNotice(`Bu tapşırıqlar Həftə ${week} planında artıq var.`)
      return
    }
    const startDate = weeklyMetrics.find((item) => item.week === week)?.startDate ?? selectedDate
    const pillarId = data.pillars[0]?.id ?? ''
    setData((current) => ({
      ...current,
      goals: [
        ...current.goals,
        ...uniqueTitles.map((title, index) => ({
          id: `ai-task-${Date.now()}-${index}`,
          title,
          description: 'AI Köməkçi tərəfindən təklif edilib və təsdiqlənib.',
          pillarId,
          quarter: Math.ceil(Number(startDate.slice(5, 7)) / 3),
          month: Number(startDate.slice(5, 7)),
          weight: 1,
          status: 'todo' as const,
          progress: 0,
          bal: 1,
          durationMinutes: 30,
          startDate,
          recurrence: 'once' as const,
          customDays: [],
          completedDates: [],
          overrides: {},
        })),
      ],
    }))
    setNotice(`${uniqueTitles.length} təsdiqlənmiş tapşırıq Həftə ${week} planına əlavə edildi.`)
  }

  async function applyAgentTaskApproval(actionId: string) {
    if (!session) throw new Error('Əvvəlcə Supabase hesabına daxil olun.')
    const savedTask = await approveAgentActionRequest(actionId)
    const localId = ensureLocalTaskIdForCloudId(session.user.id, savedTask.id)
    setData((current) => {
      const existing = current.goals.find((goal) => goal.id === localId)
      const bal = Math.min(10, Math.max(1, Math.round(
        typeof savedTask.metadata.priority === 'number' ? savedTask.metadata.priority : existing?.bal ?? 1,
      )))
      const metadataStartDate = typeof savedTask.metadata.start_date === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(savedTask.metadata.start_date)
        ? savedTask.metadata.start_date
        : selectedDate
      const metadataRecurrence = savedTask.metadata.recurrence
      const recurrence: Goal['recurrence'] = isGoalRecurrence(metadataRecurrence)
        ? metadataRecurrence
        : existing?.recurrence ?? 'once'
      const startDate = existing?.startDate ?? metadataStartDate
      const goal: Goal = {
        id: localId,
        title: savedTask.title,
        description: savedTask.description,
        pillarId: current.pillars[0]?.id ?? existing?.pillarId ?? '',
        quarter: Math.ceil(Number(startDate.slice(5, 7)) / 3),
        month: Number(startDate.slice(5, 7)),
        weight: bal,
        status: 'todo',
        progress: 0,
        bal,
        durationMinutes: existing?.durationMinutes ?? 30,
        startDate,
        recurrence,
        customDays: [],
        completedDates: existing?.completedDates ?? [],
        overrides: existing?.overrides ?? {},
      }
      return {
        ...current,
        goals: existing
          ? current.goals.map((item) => item.id === localId ? goal : item)
          : [...current.goals, goal],
      }
    })
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#main" aria-label="Yol Xəritəsi — ana səhifə" onClick={() => setActiveTab('today')}>
          <span className="brand-mark"><Compass size={20} strokeWidth={1.7} /></span>
          <span className="brand-copy">
            <span className="brand-title">2027 Yol Xəritəsi və Çəkili Planlayıcı</span>
            <span className="brand-year">Şəxsi planlayıcı</span>
          </span>
        </a>
        <div className="header-actions" aria-label="Plan idarəetməsi">
          <button className="action-button" onClick={exportData}>
            <ArrowDownToLine size={15} />
            <span>İxrac et</span>
          </button>
          <button className="action-button" onClick={() => fileInput.current?.click()}>
            <ArrowUpFromLine size={15} />
            <span>İdxal et</span>
          </button>
          <button className="action-button secondary-action" onClick={() => setConfirmation('restore')}>
            <RotateCcw size={15} />
            <span>Bərpa et</span>
          </button>
          <button className="action-button clear-action" onClick={() => setConfirmation('clear')}>
            <Trash2 size={15} />
            <span>Təmizlə</span>
          </button>
          <button
            className="action-button ai-agent-trigger"
            type="button"
            onClick={() => setAiAgentOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={aiAgentOpen}
          >
            <Sparkles size={15} />
            <span>AI Köməkçi</span>
          </button>
          <span className={`sync-status-pill sync-${syncStatus}`} role="status" aria-live="polite">
            {syncStatus === 'syncing'
              ? <LoaderCircle size={13} className="sync-spinner" />
              : syncStatus === 'synced'
                ? <Cloud size={13} />
                : syncStatus === 'error'
                  ? <CloudOff size={13} />
                  : <CloudOff size={13} />}
            <span>{syncStatus === 'syncing'
              ? 'Yüklənir...'
              : syncStatus === 'synced'
                ? 'Sinxronlaşdırıldı'
                : syncStatus === 'error'
                  ? 'Sinxronizasiya xətası'
                  : 'Yerli rejim'}</span>
          </span>
          <button
            className="action-button account-trigger"
            type="button"
            onClick={() => setAccountOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={accountOpen}
          >
            {session?.user.email ? <UserRound size={15} /> : <LogIn size={15} />}
            <span>{session?.user.email ?? 'Hesab / Giriş'}</span>
          </button>
          <div className="theme-picker">
            <button
              className="theme-picker-trigger"
              onClick={() => setThemeMenuOpen((open) => !open)}
              aria-haspopup="true"
              aria-expanded={themeMenuOpen}
              aria-label="Dizayn sistemi seç"
            >
              <Palette size={16} />
              <span>Dizayn sistemi</span>
              <ChevronRight className={themeMenuOpen ? 'theme-chevron expanded' : 'theme-chevron'} size={13} />
            </button>
            {themeMenuOpen && (
              <div className="theme-menu" role="group" aria-label="Dizayn sistemi seçici">
                {THEME_OPTIONS.map((option) => (
                  <button
                    className={`theme-option${theme === option.id ? ' selected' : ''}`}
                    key={option.id}
                    aria-pressed={theme === option.id}
                    onClick={() => selectTheme(option.id)}
                  >
                    <span className="theme-preview" data-design={option.id} aria-hidden="true">
                      <span className="theme-preview-heading"><i /><i /></span>
                      <span className="theme-preview-content"><i /><i /></span>
                      <span className="theme-preview-progress"><i /></span>
                    </span>
                    <span className="theme-option-copy"><strong>{option.label}</strong><small>{option.description}</small></span>
                    {theme === option.id && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            ref={fileInput}
            className="visually-hidden"
            type="file"
            accept="application/json,.json"
            onChange={importData}
            aria-label="JSON ehtiyat nüsxəsi seç"
          />
        </div>
      </header>

      <main id="main" className="main-content">
        {notice && (
          <div className="notice" role="status">
            <span>{notice}</span>
            <button aria-label="Bildirişi bağla" onClick={() => setNotice('')}>×</button>
          </div>
        )}
        {activeTab === 'today' && (
          <TodayPage
            data={data}
            selectedDate={selectedDate}
            dailyProgress={dailyCompletion}
            streakDays={streakDays}
            onSelectDate={selectDate}
            onSetStreakThreshold={setStreakThreshold}
            onSetDailyTarget={setDailyTarget}
            onToggleGoal={(goalId, date, completed) => setData((current) => withGoalCompletion(current, goalId, date, completed))}
            onOverrideChange={updateGoalOverride}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onCreateGoal={() => openGoalModal()}
            onStartTimer={startFocusTimer}
            onPauseTimer={pauseFocusTimer}
            onResumeTimer={resumeFocusTimer}
            onResetTimer={resetFocusTimer}
          />
        )}
        {activeTab === 'annual' && (
          <AnnualPage
            section={annualSection}
            onSelectSection={setAnnualSection}
            data={data}
            averageProgress={averageProgress}
            monthlyMetrics={monthlyMetrics}
            quarterlyMetrics={quarterlyMetrics}
            pillarMetrics={pillarMetrics}
            annualProgress={averageProgress}
            quarterProgress={quarterlyMetrics[selectedQuarter - 1]?.completion ?? 0}
            weekProgress={weeklyMetrics[activeWeek - 1]?.completion ?? 0}
            dailyProgress={dailyCompletion}
            selectedQuarter={selectedQuarter}
            selectedWeek={activeWeek}
            streakDays={streakDays}
            streakThreshold={data.streakThreshold}
            onSetStreakThreshold={setStreakThreshold}
            onOpenPillars={navigateToPillars}
            onOpenQuarterly={(quarter) => {
              if (quarter) setSelectedQuarter(quarter)
              setActiveTab('quarterly')
            }}
            onAddGoal={() => openGoalModal()}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onCycleGoalStatus={cycleGoalStatus}
            onSetGoalProgress={setGoalProgress}
            onAddPillar={() => setPillarModal('new')}
            onEditPillar={(pillar) => setPillarModal(pillar)}
            onDeletePillar={setPillarToDelete}
            onBalanceWeights={balanceWeights}
            onAddGoalToPillar={(pillarId) => openGoalModal(null, pillarId)}
          />
        )}
        {activeTab === 'quarterly' && (
          <QuarterlyPage
            goals={data.goals}
            pillars={data.pillars}
            metrics={quarterlyMetrics}
            selectedQuarter={selectedQuarter}
            selectedYear={selectedYear}
            onSelectQuarter={setSelectedQuarter}
            onCycleGoalStatus={cycleGoalStatus}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onAddGoal={(quarter) => openGoalModal(null, null, `${selectedYear}-${String((quarter - 1) * 3 + 1).padStart(2, '0')}-01`)}
          />
        )}
        {activeTab === 'monthly' && (
          <MonthlyPage
            goals={data.goals}
            pillars={data.pillars}
            metrics={monthlyMetrics}
            selectedDate={selectedDate}
            selectedYear={selectedYear}
            onSelectDate={selectDate}
            onAddGoal={(month) => openGoalModal(null, null, `${selectedYear}-${String(month).padStart(2, '0')}-01`)}
            onCycleGoalStatus={cycleGoalStatus}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
          />
        )}
        {activeTab === 'weekly' && (
          <WeeklyPage
            goals={data.goals}
            pillars={data.pillars}
            metrics={weeklyMetrics}
            selectedWeek={activeWeek}
            onSelectWeek={setSelectedWeek}
            onToggleGoal={(goalId, date, completed) => setData((current) => withGoalCompletion(current, goalId, date, completed))}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onCreateGoal={(month) => openGoalModal(null, null, `${selectedYear}-${String(month).padStart(2, '0')}-01`)}
          />
        )}
      </main>

      <nav className="bottom-dock" aria-label="Əsas naviqasiya">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`dock-tab${activeTab === id ? ' active' : ''}`}
            onClick={() => setActiveTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
          >
            <Icon size={19} strokeWidth={activeTab === id ? 2 : 1.7} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <AiAgentDrawer
        open={aiAgentOpen}
        onClose={() => setAiAgentOpen(false)}
        onMemoryChange={onMemoryChange}
        goals={data.goals}
        tasks={data.tasks}
        activeWeek={activeWeek}
        readiness={averageProgress}
        onAddWeeklyTasks={addAgentWeeklyTasks}
        onApproveAgentTask={applyAgentTaskApproval}
      />
      <AccountModal
        open={accountOpen}
        session={session}
        syncStatus={syncStatus}
        migrationAvailable={migrationAvailable}
        cloudCounts={cloudCounts}
        migrationError={migrationError}
        onMigrate={migrateLocalPlanner}
        onSignOut={signOut}
        onClose={() => setAccountOpen(false)}
      />
      {goalModal && (
        <TaskModal
          pillars={data.pillars}
          goal={goalModal.goal}
          initialPillarId={goalModal.pillarId}
          initialDate={goalModal.initialDate}
          onClose={() => setGoalModal(null)}
          onSaveGoal={saveGoal}
        />
      )}
      {pillarModal && (
        <PillarModal
          pillar={pillarModal === 'new' ? null : pillarModal}
          onClose={() => setPillarModal(null)}
          onSave={savePillar}
        />
      )}
      {pillarToDelete && (
        <DeletePillarModal
          pillar={pillarToDelete}
          goals={data.goals.filter((goal) => goal.pillarId === pillarToDelete.id)}
          otherPillars={data.pillars.filter((pillar) => pillar.id !== pillarToDelete.id)}
          onClose={() => setPillarToDelete(null)}
          onDelete={(targetId) => deletePillar(pillarToDelete.id, targetId)}
        />
      )}
      {confirmation && (
        <ConfirmationModal
          title={confirmation === 'restore' ? 'İlkin planı bərpa et?' : 'Bütün məqsədləri təmizlə?'}
          description={confirmation === 'restore'
            ? 'Cari istiqamətlər, məqsədlər və tapşırıqlar ilkin 8 istiqamət və 9 məqsədlə əvəz olunacaq.'
            : 'Bütün məqsədlər, tapşırıqlar və irəliləyiş silinəcək. İstiqamətlər və görünüş ayarları saxlanılacaq.'}
          confirmLabel={confirmation === 'restore' ? 'Bərpa et' : 'Təmizlə'}
          destructive={confirmation === 'clear'}
          onClose={() => setConfirmation(null)}
          onConfirm={confirmation === 'restore' ? restoreDefaults : clearAll}
        />
      )}
    </div>
  )
}

function PageHeading({ eyebrow, title, subtitle, children }: { eyebrow: string; title: string; subtitle: string; children?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      {children}
    </div>
  )
}

function TodayPage({
  data,
  selectedDate,
  dailyProgress,
  streakDays,
  onSetStreakThreshold,
  onSelectDate,
  onSetDailyTarget,
  onToggleGoal,
  onOverrideChange,
  onEditGoal,
  onDeleteGoal,
  onCreateGoal,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onResetTimer,
}: {
  data: PlannerData
  selectedDate: string
  dailyProgress: number
  streakDays: number
  onSetStreakThreshold: (threshold: 80 | 100) => void
  onSelectDate: (date: string) => void
  onSetDailyTarget: (target: number) => void
  onToggleGoal: (goalId: string, date: string, completed: boolean) => void
  onOverrideChange: (goalId: string, date: string, field: keyof GoalOverride, value: number | string | undefined) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCreateGoal: () => void
  onStartTimer: (goal: Goal, date: string) => void
  onPauseTimer: () => void
  onResumeTimer: () => void
  onResetTimer: () => void
}) {
  const goals = data.goals
    .filter((goal) => isGoalScheduled(goal, selectedDate))
    .sort((first, second) => Number(second.completedDates.includes(selectedDate)) - Number(first.completedDates.includes(selectedDate))
      || getGoalBalForDate(second, selectedDate) - getGoalBalForDate(first, selectedDate))
  const earnedPoints = data.dailyLogs[selectedDate]?.earnedPoints
    ?? Math.round((data.dailyHistory[selectedDate] ?? 0) * data.dailyTarget) / 100
  const bonusPoints = Math.max(0, earnedPoints - data.dailyTarget)
  const dateLabel = formatDateAzerbaijani(selectedDate)
  const today = toDateKey()
  const catMood = dailyProgress >= 100 ? 'happy' : dailyProgress >= 50 ? 'active' : 'sleepy'

  return (
    <>
      <PageHeading eyebrow={dateLabel} title="Günün məqsədləri" subtitle="Kiçik, davamlı addımlarla öz ritmində irəlilə.">
        <button className="primary-button" onClick={onCreateGoal}><Plus size={16} /> Yeni məqsəd</button>
      </PageHeading>
      <section className="planner-date-nav panel" aria-label="Tarixə keçid">
        <button className="quiet-button" onClick={() => onSelectDate(addDays(selectedDate, -1))} aria-label="Əvvəlki gün"><ChevronRight className="chevron-back" size={17} /></button>
        <strong>{dateLabel}</strong>
        <button className="quiet-button" onClick={() => onSelectDate(addDays(selectedDate, 1))} aria-label="Növbəti gün"><ChevronRight size={17} /></button>
        {selectedDate !== today && <button className="text-link" onClick={() => onSelectDate(today)}>Bu günə qayıt</button>}
        <label className="daily-target-setting"><span>Günlük hədəf</span><input type="number" min="1" step="1" value={data.dailyTarget} onChange={(event) => onSetDailyTarget(Number(event.target.value))} /> <small>bal</small></label>
      </section>

      <section className="goal-dashboard-top">
        <article className="daily-score-card panel">
          <div className="daily-score-copy">
            <p className="eyebrow">GÜNLÜK BAL</p>
            <strong className="daily-score-number">{dailyProgress}<small>%</small></strong>
            <p>{earnedPoints.toFixed(1)} / {data.dailyTarget} bal</p>
            {bonusPoints > 0 && <span className="bonus-badge">+{bonusPoints.toFixed(1)} bonus bal</span>}
            <div className="daily-score-ring" role="progressbar" aria-label="Günlük məqsəd faizi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={dailyProgress} style={{ '--score-progress': `${dailyProgress * 3.6}deg` } as React.CSSProperties}>
              <span>{dailyProgress}%</span>
            </div>
          </div>
          <svg className={`planner-cat ${catMood}`} viewBox="0 0 160 140" role="img" aria-label={catMood === 'happy' ? 'Məmnun pişik' : catMood === 'active' ? 'Oyaq pişik' : 'Dincələn pişik'}>
            <path className="cat-tail" d="M111 101c23 1 26-18 13-24" />
            <ellipse className="cat-body" cx="81" cy="91" rx="43" ry="31" />
            <path className="cat-ear" d="m48 52 2-29 24 19m26 0 23-19 2 30" />
            <circle className="cat-head" cx="85" cy="61" r="38" />
            <path className="cat-face" d={catMood === 'sleepy' ? 'M68 61q6 5 12 0m13 0q6 5 12 0' : 'M67 59q5-8 10 0m15 0q5-8 10 0'} />
            <path className="cat-nose" d="m82 70 5 4 5-4m-5 4q-5 7-10 1m10-1q5 7 10 1" />
            {catMood === 'happy' && <path className="cat-cheek" d="M49 71h15m42 0h15" />}
            <circle className="cat-collar" cx="83" cy="99" r="4" />
          </svg>
        </article>
        <TimerCard
          timer={data.activeTimer}
          goal={data.goals.find((item) => item.id === data.activeTimer?.goalId)}
          focusedMinutes={data.dailyLogs[data.activeTimer?.date ?? selectedDate]?.focusedMinutes?.[data.activeTimer?.goalId ?? ''] ?? 0}
          onPause={onPauseTimer}
          onResume={onResumeTimer}
          onReset={onResetTimer}
        />
      </section>

      <StreakWidget streakDays={streakDays} dailyProgress={dailyProgress} threshold={data.streakThreshold} onThresholdChange={onSetStreakThreshold} />

      <section className="panel unified-goals-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">VƏRDİŞLƏR VƏ PLANLAR</p><h2>Aktiv məqsədlər</h2><p className="panel-intro">{goals.filter((goal) => goal.completedDates.includes(selectedDate)).length} / {goals.length} tamamlanıb · bal yalnız bu tarixin qeydinə yazılır.</p></div>
          <button className="quiet-button" onClick={onCreateGoal}><Plus size={15} /> Məqsəd əlavə et</button>
        </div>
        {goals.length ? (
          <div className="unified-goal-list">
            {goals.map((goal) => {
              const pillar = data.pillars.find((item) => item.id === goal.pillarId)
              const completed = goal.completedDates.includes(selectedDate)
              const override = goal.overrides[selectedDate] ?? {}
              const bal = override.bal ?? goal.bal
              const duration = override.durationMinutes ?? goal.durationMinutes
              const focusedMinutes = data.dailyLogs[selectedDate]?.focusedMinutes?.[goal.id] ?? 0
              return (
                <article className={`unified-goal-card ${pillar?.color ?? 'sage'}${completed ? ' completed' : ''}`} key={goal.id}>
                  <label className="unified-goal-check">
                    <input type="checkbox" checked={completed} onChange={(event) => onToggleGoal(goal.id, selectedDate, event.target.checked)} aria-label={`${goal.title} məqsədini ${completed ? 'tamamlanmayıb' : 'tamamlanıb'} kimi qeyd et`} />
                    <span aria-hidden="true"><Check size={14} /></span>
                  </label>
                  <div className="unified-goal-content">
                    <div className="unified-goal-heading">
                      <div><div className="goal-row-meta"><span className={`pillar-badge ${pillar?.color ?? 'sage'}`}>{pillar?.name ?? 'İstiqamət göstərilməyib'}</span><span className="goal-weight-pill">{bal} bal</span><span className="goal-frequency">{goal.recurrence === 'daily' ? 'Hər gün' : goal.recurrence === 'weekdays' ? 'Həftə içi' : goal.recurrence === 'custom_days' ? 'Seçilmiş günlər' : 'Birdəfəlik'}</span></div><h3>{goal.title}</h3></div>
                      <div className="item-actions">
                        <button className="icon-link" onClick={() => onEditGoal(goal)} aria-label={`${goal.title} məqsədini redaktə et`}><Pencil size={14} /></button>
                        <button className="icon-link danger-link" onClick={() => onDeleteGoal(goal.id)} aria-label={`${goal.title} məqsədini arxivlə`}><Trash2 size={14} /></button>
                      </div>
                    </div>
                    {goal.description && <p className="focus-description">{goal.description}</p>}
                    {override.notes && <p className="goal-override-note">{override.notes}</p>}
                    <div className="goal-card-meta"><span><Timer size={13} /> {duration} dəq</span>{focusedMinutes > 0 && <span>Bu gün fokus: {focusedMinutes} dəq</span>}<button className="text-link" disabled={Boolean(data.activeTimer)} onClick={() => onStartTimer(goal, selectedDate)}><Play size={13} /> Fokus et</button></div>
                    <details className="goal-override-details">
                      <summary>Bu tarix üçün fərdi düzəliş</summary>
                      <div className="goal-override-fields">
                        <label><span>Bal</span><input type="number" min="1" max="10" value={override.bal ?? ''} placeholder={String(goal.bal)} onChange={(event) => onOverrideChange(goal.id, selectedDate, 'bal', event.target.value ? Number(event.target.value) : undefined)} /></label>
                        <label><span>Müddət (dəq)</span><input type="number" min="1" value={override.durationMinutes ?? ''} placeholder={String(goal.durationMinutes)} onChange={(event) => onOverrideChange(goal.id, selectedDate, 'durationMinutes', event.target.value ? Number(event.target.value) : undefined)} /></label>
                        <label className="override-notes"><span>Qeyd</span><textarea rows={2} value={override.notes ?? ''} onChange={(event) => onOverrideChange(goal.id, selectedDate, 'notes', event.target.value || undefined)} placeholder="Yalnız bu tarix üçün qeyd" /></label>
                        <button className="text-link" onClick={() => {
                          onOverrideChange(goal.id, selectedDate, 'bal', undefined)
                          onOverrideChange(goal.id, selectedDate, 'durationMinutes', undefined)
                          onOverrideChange(goal.id, selectedDate, 'notes', undefined)
                        }}>Fərdi düzəlişləri təmizlə</button>
                      </div>
                    </details>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="empty-state"><CalendarDays size={26} /><h2>Bu tarix üçün aktiv məqsəd yoxdur</h2><p>Yeni məqsəd əlavə et və ya gələcək tarixə keç.</p><button className="primary-button" onClick={onCreateGoal}><Plus size={15} /> İlk məqsədi yarat</button></div>
        )}
      </section>
      <DashboardInsights data={data} selectedDate={selectedDate} onSelectDate={onSelectDate} />
    </>
  )
}

function TimerCard({ timer, goal, focusedMinutes, onPause, onResume, onReset }: {
  timer: ActiveTimer | null
  goal: Goal | undefined
  focusedMinutes: number
  onPause: () => void
  onResume: () => void
  onReset: () => void
}) {
  const [timerNow, setTimerNow] = useState(() => Date.now())
  const timerId = timer?.id
  const timerStartedAt = timer?.startedAt
  useEffect(() => {
    if (!timerId || timerStartedAt === null || timerStartedAt === undefined) return
    const interval = window.setInterval(() => setTimerNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [timerId, timerStartedAt])
  const totalSeconds = (timer?.durationMinutes ?? 0) * 60
  const elapsedSeconds = timer
    ? Math.min(totalSeconds, timer.elapsedSeconds + (timer.startedAt === null ? 0 : Math.floor((timerNow - timer.startedAt) / 1000)))
    : 0
  const remaining = Math.max(0, totalSeconds - elapsedSeconds)
  const progress = totalSeconds ? elapsedSeconds / totalSeconds * 100 : 0
  return (
    <article className="focus-timer-card panel">
      <div className="timer-card-heading"><div><p className="eyebrow">FOKUS ZAMANI</p><h2>{timer ? goal?.title ?? 'Məqsəd' : 'Diqqət vaxtı'}</h2></div><span className="timer-icon"><Timer size={17} /></span></div>
      {timer ? (
        <>
          <div className="focus-timer-body">
            <div className="focus-timer-ring" style={{ '--timer-progress': `${progress * 3.6}deg` } as React.CSSProperties}><span>{`${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`}</span></div>
            <div><strong>{timer.durationMinutes} dəqiqəlik fokus</strong><p>Bu məqsəd üçün qeydə alınan: {focusedMinutes} dəq</p><small>{timer.date}</small></div>
          </div>
          <div className="timer-controls">
            {timer.startedAt === null ? <button className="quiet-button" onClick={onResume}><Play size={14} /> Davam et</button> : <button className="quiet-button" onClick={onPause}><Pause size={14} /> Fasilə</button>}
            <button className="icon-link" onClick={onReset} aria-label="Taymeri sıfırla"><RotateCcw size={15} /></button>
          </div>
        </>
      ) : <div className="timer-empty"><p>Məqsəd siyahısından <strong>Fokus et</strong> seçərək taymeri başlat.</p><small>Bitmiş fokus vaxtı həmin günün tarixçəsinə əlavə olunur.</small></div>}
    </article>
  )
}

function DashboardInsights({ data, selectedDate, onSelectDate }: {
  data: PlannerData
  selectedDate: string
  onSelectDate: (date: string) => void
}) {
  const weekStart = getWeekStart(selectedDate)
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
  const date = fromDateKey(selectedDate)
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const monthDays = getDaysInMonth(year, month)
  const monthStart = getMonthStart(selectedDate)
  const weekdayOffset = (fromDateKey(monthStart).getDay() + 6) % 7
  const calendarCells = [
    ...Array.from({ length: weekdayOffset }, () => null),
    ...Array.from({ length: monthDays }, (_, index) => addDays(monthStart, index)),
  ]
  while (calendarCells.length % 7) calendarCells.push(null)
  const monthScores = Array.from({ length: 12 }, (_, index) => {
    const monthNumber = index + 1
    const start = `${year}-${String(monthNumber).padStart(2, '0')}-01`
    const score = scoreDateRange(start, getDaysInMonth(year, monthNumber), data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
    return { month: monthNumber, completion: score.completion }
  })
  const weekScore = scoreDateRange(weekStart, 7, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
  const monthScore = scoreDateRange(monthStart, monthDays, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
  const yearScore = scoreDateRange(`${year}-01-01`, getDaysInYear(year), data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
  const points = monthScores.map((item, index) => ({
    x: 18 + index * 28,
    y: 104 - item.completion * 0.82,
  }))
  const linePath = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
  const areaPath = `${linePath} L ${points[points.length - 1].x} 108 L ${points[0].x} 108 Z`
  const weekdayLabels = ['B.e', 'Ç.a', 'Ç', 'C.a', 'C', 'Ş', 'B']
  const monthLabels = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek']
  return (
    <section className="dashboard-insights" aria-label="Günlük, həftəlik, aylıq və illik tarixçə">
      <article className="insight-card panel weekly-chart-card">
        <div className="insight-heading"><div><p className="eyebrow">7 GÜN</p><h2>Həftəlik ritm</h2></div><span>{weekScore.earnedPoints.toFixed(0)} / {weekScore.targetPoints} bal{weekScore.bonusPoints > 0 && <b className="bonus-badge">+{weekScore.bonusPoints.toFixed(0)}</b>}</span></div>
        <div className="weekly-bars">
          {weekDays.map((day, index) => {
            const score = scoreDay(day, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
            return <button className={`weekly-bar-item${day === selectedDate ? ' selected' : ''}`} key={day} onClick={() => onSelectDate(day)} aria-label={`${day}: ${score.completion}%`}>
              <span className="bar-value">{score.completion}%</span><span className="weekly-bar-track"><i style={{ height: `${score.completion}%` }} /></span><small>{weekdayLabels[index]}</small>
            </button>
          })}
        </div>
      </article>
      <article className="insight-card panel month-heatmap-card">
        <div className="insight-heading">
          <div><p className="eyebrow">{year}</p><h2>Aylıq tarixçə</h2></div>
          <div className="heatmap-month-nav"><button className="icon-link" onClick={() => onSelectDate(addDays(monthStart, -1))} aria-label="Əvvəlki ay"><ChevronRight className="chevron-back" size={15} /></button><strong>{['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'][month - 1]}</strong><button className="icon-link" onClick={() => onSelectDate(addDays(monthStart, monthDays))} aria-label="Növbəti ay"><ChevronRight size={15} /></button></div>
          <span>{monthScore.earnedPoints.toFixed(0)} / {monthScore.targetPoints} bal{monthScore.bonusPoints > 0 && <b className="bonus-badge">+{monthScore.bonusPoints.toFixed(0)}</b>}</span>
        </div>
        <div className="heatmap-grid" role="grid" aria-label={`${month} ayının irəliləyişi`}>
          {weekdayLabels.map((label) => <span className="heatmap-weekday" key={label}>{label}</span>)}
          {calendarCells.map((day, index) => {
            if (!day) return <span className="heatmap-empty" key={`empty-${index}`} />
            const score = scoreDay(day, data.goals, data.dailyLogs, data.dailyHistory, data.dailyTarget)
            return <button className={`heatmap-day${day === selectedDate ? ' selected' : ''}`} key={day} onClick={() => onSelectDate(day)} aria-label={`${day}: ${score.completion}%`} style={{ '--heat-level': `${Math.max(0.08, score.completion / 100)}` } as React.CSSProperties}>{Number(day.slice(8, 10))}</button>
          })}
        </div>
      </article>
      <article className="insight-card panel yearly-chart-card">
        <div className="insight-heading"><div><p className="eyebrow">{year} · 12 AY</p><h2>İllik irəliləyiş</h2></div><span>{yearScore.earnedPoints.toFixed(0)} / {yearScore.targetPoints} bal{yearScore.bonusPoints > 0 && <b className="bonus-badge">+{yearScore.bonusPoints.toFixed(0)}</b>}</span></div>
        <div className="year-chart-wrap">
          <svg viewBox="0 0 344 124" role="img" aria-label={`${year} ili üzrə aylıq tamamlanma qrafiki`} preserveAspectRatio="none">
            <defs><linearGradient id="year-area-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-green)" stopOpacity=".28" /><stop offset="100%" stopColor="var(--chart-green)" stopOpacity=".02" /></linearGradient></defs>
            <path d={areaPath} fill="url(#year-area-fill)" />
            <path d={linePath} fill="none" stroke="var(--chart-green)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            {points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="3.2" fill="var(--chart-green)" />)}
          </svg>
          <div className="year-chart-labels">{monthLabels.map((label, index) => <button key={label} onClick={() => onSelectDate(`${year}-${String(index + 1).padStart(2, '0')}-01`)} aria-label={`${label} ayına keç`}>{label}</button>)}</div>
        </div>
      </article>
    </section>
  )
}

function ReadinessCard({ averageProgress, completed, total }: {
  averageProgress: number
  completed: number
  total: number
}) {
  return (
    <section className="readiness-card" aria-label="Ümumi 2027 Hazırlıq Balı">
      <div className="readiness-copy">
        <p className="eyebrow">ÜMUMİ 2027 HAZIRLIQ BALI (%)</p>
        <strong>{averageProgress}<span>%</span></strong>
        <p>Pillarlara və məqsəd ballarına əsaslanan çəkili irəliləyiş.</p>
      </div>
      <div className="readiness-visual">
        <div
          className="readiness-ring"
          role="progressbar"
          aria-label="Ümumi 2027 Hazırlıq Balı"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={averageProgress}
          style={{ '--readiness-progress': `${averageProgress * 3.6}deg` } as React.CSSProperties}
        >
          <span>{averageProgress}%</span>
        </div>
        <span>{completed} / {total} məqsəd tamamlanıb</span>
      </div>
    </section>
  )
}

function AnalyticsMotivation({
  annualProgress,
  quarterProgress,
  weekProgress,
  dailyProgress,
  selectedQuarter,
  selectedWeek,
  streakDays,
  streakThreshold,
  onSetStreakThreshold,
}: {
  annualProgress: number
  quarterProgress: number
  weekProgress: number
  dailyProgress: number
  selectedQuarter: number
  selectedWeek: number
  streakDays: number
  streakThreshold: 80 | 100
  onSetStreakThreshold: (threshold: 80 | 100) => void
}) {
  const rings = [
    { label: 'İllik', detail: '2027', value: annualProgress, tone: 'annual' },
    { label: 'Rüblük', detail: `Q${selectedQuarter}`, value: quarterProgress, tone: 'quarter' },
    { label: 'Həftəlik', detail: `Həftə ${selectedWeek}`, value: weekProgress, tone: 'week' },
    { label: 'Günlük', detail: 'Bu gün', value: dailyProgress, tone: 'day' },
  ]
  return (
    <section className="analytics-motivation" aria-label="İrəliləyiş və ardıcıllıq">
      <div className="progress-ring-strip">
        {rings.map(({ label, detail, value, tone }) => (
          <article className={`progress-ring-item ${tone}`} key={label}>
            <div
              className="compact-progress-ring"
              role="progressbar"
              aria-label={`${label} irəliləyişi`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={value}
              style={{ '--ring-progress': `${Math.max(0, Math.min(100, value)) * 3.6}deg` } as React.CSSProperties}
            >
              <span>{value}%</span>
            </div>
            <div className="progress-ring-copy"><strong>{label}</strong><small>{detail}</small></div>
          </article>
        ))}
      </div>
      <StreakWidget
        streakDays={streakDays}
        dailyProgress={dailyProgress}
        threshold={streakThreshold}
        onThresholdChange={onSetStreakThreshold}
      />
    </section>
  )
}

function StreakWidget({ streakDays, dailyProgress, threshold, onThresholdChange }: {
  streakDays: number
  dailyProgress: number
  threshold: 80 | 100
  onThresholdChange: (threshold: 80 | 100) => void
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  return (
    <section className="streak-widget">
      <div className="streak-widget-top">
        <span className="streak-icon"><Flame size={18} /></span>
        <div className="streak-count"><span>Ardıcıllıq</span><strong>{streakDays} <small>gün</small></strong></div>
        <button
          className="icon-link streak-settings-trigger"
          aria-label="Ardıcıllıq hədəfini tənzimlə"
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <SlidersHorizontal size={16} />
        </button>
      </div>
      <p>Gündəlik hədəf · {threshold}% <span>· Bu gün {dailyProgress}%</span></p>
      {settingsOpen && (
        <div className="streak-settings-popover" role="group" aria-label="Ardıcıllıq ayarları">
          <label>
            <span>Günlük tamamlama hədəfi</span>
            <select value={threshold} onChange={(event) => {
              const value = Number(event.target.value)
              if (value === 80 || value === 100) onThresholdChange(value)
            }}>
              <option value={80}>80% və ya daha çox</option>
              <option value={100}>100%</option>
            </select>
          </label>
          <small>Ardıcıllıq günlük bal hədəfinə görə hesablanır.</small>
        </div>
      )}
    </section>
  )
}

function ProgressControls({ label, status, progress, onCycle, onProgress }: {
  label: string
  status: GoalStatus
  progress: number
  onCycle: () => void
  onProgress: (progress: number) => void
}) {
  return (
    <div className="progress-controls">
      <StatusToggle status={status} onCycle={onCycle} />
      <label className="progress-slider compact-slider">
        <span>İrəliləyiş <strong>{progress}%</strong></span>
        <input aria-label={`${label} irəliləyişi`} type="range" min="0" max="100" value={progress} onChange={(event) => onProgress(Number(event.target.value))} />
      </label>
    </div>
  )
}

function StatusToggle({ status, onCycle }: { status: GoalStatus; onCycle: () => void }) {
  return (
    <button className={`status-pill status-${status}`} onClick={onCycle} aria-label={`Status: ${STATUS_LABELS[status]}. Növbəti statusa keçir`}>
        <span />
        {STATUS_LABELS[status]}
    </button>
  )
}

function AnnualPage({
  section,
  onSelectSection,
  data,
  averageProgress,
  monthlyMetrics,
  quarterlyMetrics,
  pillarMetrics,
  annualProgress,
  quarterProgress,
  weekProgress,
  dailyProgress,
  selectedQuarter,
  selectedWeek,
  streakDays,
  streakThreshold,
  onSetStreakThreshold,
  onOpenPillars,
  onOpenQuarterly,
  onAddGoal,
  onEditGoal,
  onDeleteGoal,
  onCycleGoalStatus,
  onSetGoalProgress,
  onAddPillar,
  onEditPillar,
  onDeletePillar,
  onBalanceWeights,
  onAddGoalToPillar,
}: {
  section: 'overview' | 'pillars'
  onSelectSection: (section: 'overview' | 'pillars') => void
  data: PlannerData
  averageProgress: number
  monthlyMetrics: ReturnType<typeof calculateMonthlyMetrics>
  quarterlyMetrics: ReturnType<typeof calculateQuarterlyMetrics>
  pillarMetrics: ReturnType<typeof calculatePillarMetrics>
  annualProgress: number
  quarterProgress: number
  weekProgress: number
  dailyProgress: number
  selectedQuarter: number
  selectedWeek: number
  streakDays: number
  streakThreshold: 80 | 100
  onSetStreakThreshold: (threshold: 80 | 100) => void
  onOpenPillars: () => void
  onOpenQuarterly: (quarter?: number) => void
  onAddGoal: () => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCycleGoalStatus: (goalId: string) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
  onAddPillar: () => void
  onEditPillar: (pillar: Pillar) => void
  onDeletePillar: (pillar: Pillar) => void
  onBalanceWeights: () => void
  onAddGoalToPillar: (pillarId: string) => void
}) {
  return (
    <div className="annual-page">
      <div className="annual-subtabs" role="tablist" aria-label="İllik plan bölmələri">
        <button
          role="tab"
          aria-selected={section === 'overview'}
          className={section === 'overview' ? 'selected' : ''}
          onClick={() => onSelectSection('overview')}
        >
          İllik İcmal
        </button>
        <button
          role="tab"
          aria-selected={section === 'pillars'}
          className={section === 'pillars' ? 'selected' : ''}
          onClick={() => onSelectSection('pillars')}
        >
          İstiqamətlər
        </button>
      </div>
      {section === 'overview' ? (
        <AnnualOverview
          data={data}
          averageProgress={averageProgress}
          monthlyMetrics={monthlyMetrics}
          quarterlyMetrics={quarterlyMetrics}
          pillarMetrics={pillarMetrics}
          annualProgress={annualProgress}
          quarterProgress={quarterProgress}
          weekProgress={weekProgress}
          dailyProgress={dailyProgress}
          selectedQuarter={selectedQuarter}
          selectedWeek={selectedWeek}
          streakDays={streakDays}
          streakThreshold={streakThreshold}
          onSetStreakThreshold={onSetStreakThreshold}
          onOpenPillars={onOpenPillars}
          onOpenQuarterly={onOpenQuarterly}
          onAddGoal={onAddGoal}
          onEditGoal={onEditGoal}
          onDeleteGoal={onDeleteGoal}
          onCycleGoalStatus={onCycleGoalStatus}
        />
      ) : (
        <DirectionsPage
          data={data}
          pillarMetrics={pillarMetrics}
          onAddPillar={onAddPillar}
          onEditPillar={onEditPillar}
          onDeletePillar={onDeletePillar}
          onBalanceWeights={onBalanceWeights}
          onAddGoal={onAddGoalToPillar}
          onEditGoal={onEditGoal}
          onDeleteGoal={onDeleteGoal}
          onCycleGoalStatus={onCycleGoalStatus}
          onSetGoalProgress={onSetGoalProgress}
        />
      )}
    </div>
  )
}

function AnnualOverview({
  data,
  averageProgress,
  monthlyMetrics,
  quarterlyMetrics,
  pillarMetrics,
  annualProgress,
  quarterProgress,
  weekProgress,
  dailyProgress,
  selectedQuarter,
  selectedWeek,
  streakDays,
  streakThreshold,
  onSetStreakThreshold,
  onOpenPillars,
  onOpenQuarterly,
  onAddGoal,
  onEditGoal,
  onDeleteGoal,
  onCycleGoalStatus,
}: {
  data: PlannerData
  averageProgress: number
  monthlyMetrics: ReturnType<typeof calculateMonthlyMetrics>
  quarterlyMetrics: ReturnType<typeof calculateQuarterlyMetrics>
  pillarMetrics: ReturnType<typeof calculatePillarMetrics>
  annualProgress: number
  quarterProgress: number
  weekProgress: number
  dailyProgress: number
  selectedQuarter: number
  selectedWeek: number
  streakDays: number
  streakThreshold: 80 | 100
  onSetStreakThreshold: (threshold: 80 | 100) => void
  onOpenPillars: () => void
  onOpenQuarterly: (quarter?: number) => void
  onAddGoal: () => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCycleGoalStatus: (goalId: string) => void
}) {
  const quarterLabels = ['Yan–Mar', 'Apr–İyn', 'İyl–Sen', 'Okt–Dek']
  const goals = [...data.goals].sort((first, second) => second.weight - first.weight)
  return (
    <>
      <PageHeading eyebrow="2027 · İLLİK PLAN" title="İllik xəritə" subtitle="Hazırlıq balına, rüblərə və əsas məqsədlərinə bir yerdən bax.">
        <button className="primary-button" onClick={onAddGoal}><Plus size={15} /> Yeni məqsəd</button>
      </PageHeading>
      <ReadinessCard averageProgress={averageProgress} completed={data.goals.filter((goal) => goal.status === 'done').length} total={data.goals.length} />
      <AnalyticsMotivation
        annualProgress={annualProgress}
        quarterProgress={quarterProgress}
        weekProgress={weekProgress}
        dailyProgress={dailyProgress}
        selectedQuarter={selectedQuarter}
        selectedWeek={selectedWeek}
        streakDays={streakDays}
        streakThreshold={streakThreshold}
        onSetStreakThreshold={onSetStreakThreshold}
      />
      <section className="stats-grid annual-stats" aria-label="İllik göstəricilər">
        <article className="stat-card"><span className="stat-top">Məqsəd balları</span><strong className="stat-number">{data.goals.reduce((sum, goal) => sum + goal.weight, 0)}<small> bal</small></strong><span className="stat-foot">2027 üçün ümumi çəki</span></article>
        <article className="stat-card"><span className="stat-top">Məqsədlər</span><strong className="stat-number">{data.goals.length}<small> məqsəd</small></strong><span className="stat-foot">{data.goals.filter((goal) => goal.status === 'in_progress').length} məqsəd davam edir</span></article>
        <article className="stat-card"><span className="stat-top">İstiqamətlər</span><strong className="stat-number">{data.pillars.length}<small> istiqamət</small></strong><button className="annual-inline-link" onClick={onOpenPillars}>İdarə et <ChevronRight size={13} /></button></article>
      </section>
      <section className="annual-quarter-section">
        <div className="annual-section-heading">
          <div><p className="eyebrow">İLİN MƏRHƏLƏLƏRİ</p><h2>Rüblər</h2></div>
          <button className="text-link" onClick={() => onOpenQuarterly()}>Rüblük plana bax <ChevronRight size={15} /></button>
        </div>
        <div className="annual-quarter-grid">
          {quarterlyMetrics.map((metric, index) => (
            <button className={`annual-quarter-card q${metric.quarter}`} data-index={`Q${metric.quarter}`} key={metric.quarter} onClick={() => onOpenQuarterly(metric.quarter)}>
              <span><strong>Q{metric.quarter}</strong><small>{quarterLabels[index]}</small></span>
              <strong>{metric.completion}%</strong>
              <small>{metric.targetPoints} hədəf bal</small>
              <span className="annual-quarter-track"><span style={{ width: `${metric.completion}%` }} /></span>
            </button>
          ))}
        </div>
      </section>
      <MonthlyBadges metrics={monthlyMetrics} unlockedMonths={data.unlockedBadges} />
      <section className="annual-pillar-section">
        <div className="annual-section-heading">
          <div><p className="eyebrow">BALANSLI İRƏLİLƏYİŞ</p><h2>İstiqamətlər üzrə</h2></div>
          <button className="text-link" onClick={onOpenPillars}>Hamısını idarə et <ChevronRight size={15} /></button>
        </div>
        <div className="annual-pillar-list">
          {pillarMetrics.map((pillar) => (
            <div className={`annual-pillar-row ${data.pillars.find((item) => item.id === pillar.id)?.color ?? 'sage'}`} key={pillar.id}>
              <span className="annual-pillar-name">{pillar.name}</span>
              <span className="annual-pillar-track"><span style={{ width: `${pillar.completion}%` }} /></span>
              <strong>{pillar.completion}%</strong>
              <small>{pillar.weight}% çəki</small>
            </div>
          ))}
        </div>
      </section>
      <section className="annual-goals-section">
        <div className="annual-section-heading">
          <div><p className="eyebrow">İLLİK PRIORİTETLƏR</p><h2>Məqsədlər</h2></div>
          <button className="quiet-button" onClick={onAddGoal}><Plus size={14} /> Məqsəd əlavə et</button>
        </div>
        {goals.length ? (
          <div className="period-goal-list">
            {goals.map((goal) => (
              <PeriodGoalCard
                key={goal.id}
                goal={goal}
                pillar={data.pillars.find((pillar) => pillar.id === goal.pillarId)}
                onCycleStatus={() => onCycleGoalStatus(goal.id)}
                onEdit={() => onEditGoal(goal)}
                onDelete={() => onDeleteGoal(goal.id)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state period-empty"><Target size={24} /><h2>Hələlik məqsəd yoxdur</h2><p>İllik planını yeni məqsədlərlə qur.</p><button className="primary-button" onClick={onAddGoal}><Plus size={14} /> Yeni məqsəd</button></div>
        )}
      </section>
    </>
  )
}

const MONTHLY_BADGE_LABELS = [
  'Yanvar İntizamı',
  'Fevral Kodu',
  'Mart Fokus',
  'Aprel Təməli',
  'May Səbri',
  'İyun Araşdırması',
  'İyul Öyrənməsi',
  'Avqust Enerjisi',
  'Sentyabr İnkişafı',
  'Oktyabr Cəsarəti',
  'Noyabr Davamlılığı',
  'Dekabr Yekunu',
]

function MonthlyBadges({ metrics, unlockedMonths }: {
  metrics: ReturnType<typeof calculateMonthlyMetrics>
  unlockedMonths: number[]
}) {
  const unlocked = new Set(unlockedMonths)
  return (
    <section className="monthly-badges-section">
      <div className="annual-section-heading">
        <div>
          <p className="eyebrow">AYLIQ UĞURLAR</p>
          <h2><Award size={19} /> Nişanlar</h2>
          <p className="badges-intro">Ayın çəkili tamamlanması {MONTHLY_BADGE_THRESHOLD}%-ə çatanda nişan açılır.</p>
        </div>
        <span className="badge-count">{unlocked.size} / 12 açılıb</span>
      </div>
      <div className="monthly-badges-grid">
        {MONTHLY_BADGE_LABELS.map((name, index) => {
          const month = index + 1
          const isUnlocked = unlocked.has(month)
          const completion = metrics[index]?.completion ?? 0
          return (
            <article
              className={`monthly-badge${isUnlocked ? ' unlocked' : ''}`}
              key={name}
              aria-label={`${name}: ${isUnlocked ? 'açıqdır' : 'kilidlidir'}, ${completion}% tamamlanıb`}
            >
              <span className="monthly-badge-icon">{isUnlocked ? <Trophy size={17} /> : <LockKeyhole size={15} />}</span>
              <strong>{name}</strong>
              <small>{completion}% tamamlanıb</small>
              <span className="monthly-badge-track"><span style={{ width: `${completion}%` }} /></span>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function DirectionsPage({
  data,
  pillarMetrics,
  onAddPillar,
  onEditPillar,
  onDeletePillar,
  onBalanceWeights,
  onAddGoal,
  onEditGoal,
  onDeleteGoal,
  onCycleGoalStatus,
  onSetGoalProgress,
}: {
  data: PlannerData
  pillarMetrics: ReturnType<typeof calculatePillarMetrics>
  onAddPillar: () => void
  onEditPillar: (pillar: Pillar) => void
  onDeletePillar: (pillar: Pillar) => void
  onBalanceWeights: () => void
  onAddGoal: (pillarId: string) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCycleGoalStatus: (goalId: string) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
}) {
  const totalWeight = data.pillars.reduce((sum, pillar) => sum + pillar.weight, 0)
  const weightsValid = validatePillarWeights(data.pillars)
  return (
    <>
      <PageHeading eyebrow="HƏYAT BALANSI" title="İstiqamətlər" subtitle="Enerjini həyatının fərqli sahələri arasında bölüşdür.">
        <button className="primary-button" onClick={onAddPillar}><Plus size={16} /> Yeni istiqamət</button>
      </PageHeading>
      <div className={`weight-summary${weightsValid ? ' weight-summary-valid' : ' weight-summary-invalid'}`}>
        <div>
          <strong>{weightsValid ? 'Çəki balansı düzgündür' : 'İstiqamət çəkiləri 100%-ə bərabər deyil'}</strong>
          <span>Hazırkı cəm: {totalWeight}%</span>
        </div>
        {!weightsValid && <button className="balance-button" onClick={onBalanceWeights}><SlidersHorizontal size={15} /> 100%-ə balanslaşdır</button>}
      </div>
      <section className="pillar-grid">
        {data.pillars.length ? data.pillars.map((pillar, index) => {
          const Icon = PILLAR_ICONS[pillar.icon] ?? Leaf
          const metrics = pillarMetrics.find((item) => item.id === pillar.id)
          const goals = data.goals
            .filter((goal) => goal.pillarId === pillar.id)
            .sort((first, second) => second.weight - first.weight)
          return (
            <article className="pillar-card" key={pillar.id}>
              <div className="pillar-card-head">
                <div className={`pillar-icon ${pillar.color}`}><Icon size={19} strokeWidth={1.8} /></div>
                <span className="pillar-index">{String(index + 1).padStart(2, '0')}</span>
                <div className="item-actions">
                  <button className="icon-link" onClick={() => onEditPillar(pillar)} aria-label={`${pillar.name} istiqamətini redaktə et`}><Pencil size={14} /></button>
                  <button className="icon-link danger-link" onClick={() => onDeletePillar(pillar)} aria-label={`${pillar.name} istiqamətini sil`}><Trash2 size={14} /></button>
                </div>
              </div>
              <h2>{pillar.name}</h2>
              <p>{pillar.description}</p>
              <div className="pillar-card-footer"><span>{metrics?.completion ?? 0}% tamamlanıb · {metrics?.targetPoints ?? 0} hədəf bal</span><strong>{pillar.weight}<small>% çəki</small></strong></div>
              <p className="pillar-contribution">Ümumi hazırlığa töhfə · {metrics?.weightedContribution ?? 0}%</p>
              <div className="pillar-weight-track"><span style={{ width: `${metrics?.completion ?? 0}%` }} /></div>
              <div className="pillar-goal-heading">
                <span>Məqsədlər · {goals.length}</span>
                <button className="mini-add-button" onClick={() => onAddGoal(pillar.id)}><Plus size={13} /> Əlavə et</button>
              </div>
              {goals.length ? (
                <div className="pillar-goal-list">
                  {goals.map((goal) => (
                    <div className="pillar-goal" key={goal.id}>
                      <div className="pillar-goal-head">
                        <div><strong>{goal.title}</strong><span>{goal.weight} bal · Q{goal.quarter}</span></div>
                        <div className="item-actions">
                          <button className="icon-link" onClick={() => onEditGoal(goal)} aria-label={`${goal.title} məqsədini redaktə et`}><Pencil size={13} /></button>
                          <button className="icon-link danger-link" onClick={() => onDeleteGoal(goal.id)} aria-label={`${goal.title} məqsədini sil`}><Trash2 size={13} /></button>
                        </div>
                      </div>
                      <ProgressControls
                        label={goal.title}
                        status={goal.status}
                        progress={goal.progress}
                        onCycle={() => onCycleGoalStatus(goal.id)}
                        onProgress={(progress) => onSetGoalProgress(goal.id, progress)}
                      />
                    </div>
                  ))}
                </div>
              ) : <p className="pillar-empty-goals">Bu istiqamət üçün hələ məqsəd yoxdur.</p>}
            </article>
          )
        }) : <div className="empty-state"><Compass size={25} /><h2>İstiqamət qalmayıb</h2><p>Yeni istiqamət yarat və planını yenidən qur.</p><button className="primary-button" onClick={onAddPillar}><Plus size={15} /> Yeni istiqamət</button></div>}
      </section>
    </>
  )
}

function QuarterlyPage({
  goals,
  pillars,
  metrics,
  selectedQuarter,
  selectedYear,
  onSelectQuarter,
  onCycleGoalStatus,
  onEditGoal,
  onDeleteGoal,
  onAddGoal,
}: {
  goals: Goal[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateQuarterlyMetrics>
  selectedQuarter: number
  selectedYear: number
  onSelectQuarter: (quarter: number) => void
  onCycleGoalStatus: (goalId: string) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onAddGoal: (quarter: number) => void
}) {
  const quarters = [
    { name: 'Yeni başlanğıclar', months: 'Yan–Mar', tone: 'q1' },
    { name: 'Təməl qurmaq', months: 'Apr–İyn', tone: 'q2' },
    { name: 'Böyümək və kəşf', months: 'İyl–Sen', tone: 'q3' },
    { name: 'Yekunlaşdırmaq', months: 'Okt–Dek', tone: 'q4' },
  ]
  const selectedMetric = metrics[selectedQuarter - 1]
  const quarterStartMonth = (selectedQuarter - 1) * 3 + 1
  const quarterStartDate = `${selectedYear}-${String(quarterStartMonth).padStart(2, '0')}-01`
  const quarterDays = [0, 1, 2].reduce((total, offset) => total + getDaysInMonth(selectedYear, quarterStartMonth + offset), 0)
  const quarterEndDate = addDays(quarterStartDate, quarterDays - 1)
  const quarterGoals = goals
    .filter((goal) => getScheduledDates(goal, quarterStartDate, quarterEndDate).length > 0)
    .sort((first, second) => second.bal - first.bal)
  return (
    <>
      <PageHeading eyebrow={`${selectedYear} · İLİN RİTMİ`} title="Rüblük plan" subtitle="Rüb seç, məqsədlərinin bal və tarixçəsinə bax." />
      <div className="period-master-detail quarterly-master-detail">
        <aside className="period-rail" aria-label="Rüb seçimi">
          <div className="period-rail-heading"><strong>{selectedYear}</strong><span>Rüblər</span></div>
          <div className="period-rail-list">
            {metrics.map((metric, index) => (
              <button
                key={metric.quarter}
                className={`period-rail-item q${metric.quarter}${selectedQuarter === metric.quarter ? ' selected' : ''}`}
                onClick={() => onSelectQuarter(metric.quarter)}
                aria-pressed={selectedQuarter === metric.quarter}
              >
                <span className="period-rail-mark">Q{metric.quarter}</span>
                <span className="period-rail-copy"><strong>{quarters[index].months}</strong><small>{metric.targetPoints} bal</small></span>
                <span className="period-rail-progress">{metric.completion}%</span>
              </button>
            ))}
          </div>
        </aside>
        <div className="period-detail">
      <section className="quarter-tabs" role="tablist" aria-label="Rüb seç">
        {metrics.map((metric, index) => (
          <button
            className={`quarter-tab ${quarters[index].tone}${selectedQuarter === metric.quarter ? ' selected' : ''}`}
            key={metric.quarter}
            role="tab"
            aria-selected={selectedQuarter === metric.quarter}
            onClick={() => onSelectQuarter(metric.quarter)}
          >
            <span className="quarter-tab-top"><strong>Q{metric.quarter}</strong><small>{quarters[index].months}</small></span>
            <span className="quarter-tab-bottom"><span>{metric.targetPoints} hədəf bal</span><strong>{metric.completion}%</strong></span>
            <span className="quarter-tab-track"><span style={{ width: `${metric.completion}%` }} /></span>
          </button>
        ))}
      </section>
      <section className={`period-panel quarter-panel q${selectedQuarter}`} data-index={`Q${selectedQuarter}`}>
        <div className="period-heading">
          <div>
            <p className="eyebrow">Q{selectedQuarter} · {quarters[selectedQuarter - 1].months}</p>
            <h2>{quarters[selectedQuarter - 1].name}</h2>
          </div>
          <div className="period-actions">
            <div className="period-total"><strong>{selectedMetric.completedPoints}</strong><span>/ {selectedMetric.targetPoints} bal tamamlanıb</span><b>{selectedMetric.completion}%</b></div>
            <button className="primary-button" onClick={() => onAddGoal(selectedQuarter)}><Plus size={14} /> Yeni məqsəd</button>
          </div>
        </div>
        {quarterGoals.length ? (
          <div className="period-goal-list">
            {quarterGoals.map((goal) => (
              <PeriodGoalCard
                key={goal.id}
                goal={goal}
                pillar={pillars.find((pillar) => pillar.id === goal.pillarId)}
                onCycleStatus={() => onCycleGoalStatus(goal.id)}
                onEdit={() => onEditGoal(goal)}
                onDelete={() => onDeleteGoal(goal.id)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state period-empty"><Target size={25} /><h2>Bu rübdə məqsəd yoxdur</h2><p>Mövcud məqsədi bu rübə əlavə et və ya yenisini yarat.</p></div>
        )}
      </section>
      <div className="quiet-note"><Sparkles size={16} /><span>Hər rübün sonunda dayan, bax və planını yenilə.</span></div>
        </div>
      </div>
    </>
  )
}

function MonthlyPage({
  goals,
  pillars,
  metrics,
  selectedDate,
  selectedYear,
  onSelectDate,
  onAddGoal,
  onCycleGoalStatus,
  onEditGoal,
  onDeleteGoal,
}: {
  goals: Goal[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateMonthlyMetrics>
  selectedDate: string
  selectedYear: number
  onSelectDate: (date: string) => void
  onAddGoal: (month: number) => void
  onCycleGoalStatus: (goalId: string) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
}) {
  const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr']
  const selectedMonth = Number(selectedDate.slice(5, 7))
  const selectedMetric = metrics[selectedMonth - 1]
  const monthStartDate = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-01`
  const monthEndDate = addDays(monthStartDate, getDaysInMonth(selectedYear, selectedMonth) - 1)
  const monthGoals = goals.filter((goal) => getScheduledDates(goal, monthStartDate, monthEndDate).length > 0)
    .sort((first, second) => second.bal - first.bal)
  const groups = pillars
    .map((pillar) => ({
      pillar,
      goals: monthGoals.filter((goal) => goal.pillarId === pillar.id),
    }))
    .filter((group) => group.goals.length)
  return (
    <>
      <PageHeading eyebrow={`${selectedYear} · AY-AY`} title="Aylıq plan" subtitle="Ayı seç, məqsədlərinin balını və tarixçəsini yoxla.">
        <button className="primary-button" onClick={() => onAddGoal(selectedMonth)}><Plus size={16} /> Yeni məqsəd</button>
      </PageHeading>
      <div className="period-master-detail monthly-master-detail">
        <aside className="period-rail" aria-label="Ay seçimi">
          <div className="period-rail-heading"><strong>{selectedYear}</strong><span>Aylar</span></div>
          <div className="period-rail-list">
            {months.map((month, index) => {
              const metric = metrics[index]
              return (
                <button
                  key={month}
                  className={`period-rail-item${selectedMonth === index + 1 ? ' selected' : ''}`}
                  onClick={() => onSelectDate(`${selectedYear}-${String(index + 1).padStart(2, '0')}-01`)}
                  aria-pressed={selectedMonth === index + 1}
                >
                  <span className="period-rail-mark">{String(index + 1).padStart(2, '0')}</span>
                  <span className="period-rail-copy"><strong>{month}</strong><small>{metric.targetPoints} bal</small></span>
                  <span className="period-rail-progress">{metric.completion}%</span>
                </button>
              )
            })}
          </div>
        </aside>
        <div className="period-detail">
      <section className="month-selector" aria-label="Ay seç">
        {months.map((month, index) => (
          <button
            className={`month-select-button${selectedMonth === index + 1 ? ' selected' : ''}`}
            key={month}
            aria-pressed={selectedMonth === index + 1}
            onClick={() => onSelectDate(`${selectedYear}-${String(index + 1).padStart(2, '0')}-01`)}
          >
            <span>{String(index + 1).padStart(2, '0')}</span>{month}
          </button>
        ))}
      </section>
      <section className="month-summary">
        <article><span>Hədəf balları</span><strong>{selectedMetric.targetPoints}</strong><small>bu ay üçün</small></article>
        <article><span>Qazanılan ballar</span><strong>{selectedMetric.completedPoints}</strong><small>{(selectedMetric.bonusPoints ?? 0) > 0 ? `+${selectedMetric.bonusPoints} bonus` : 'qeyd edilmiş tarixçə'}</small></article>
        <article><span>Tamamlanma</span><strong>{selectedMetric.completion}<small>%</small></strong><span className="summary-track"><span style={{ width: `${selectedMetric.completion}%` }} /></span></article>
      </section>
      <section className="month-goals-section">
        <div className="period-heading month-period-heading">
          <div><p className="eyebrow">{selectedYear} · {String(selectedMonth).padStart(2, '0')}</p><h2>{months[selectedMonth - 1]}</h2></div>
          <span className="month-goal-count">{monthGoals.length} məqsəd</span>
        </div>
        {groups.length ? (
          <div className="month-pillar-groups">
            {groups.map(({ pillar, goals: pillarGoals }) => {
              const Icon = PILLAR_ICONS[pillar.icon] ?? Leaf
              return (
                <section className="month-pillar-group" key={pillar.id}>
                  <div className="month-pillar-heading">
                    <span className={`pillar-icon ${pillar.color}`}><Icon size={16} /></span>
                    <h3>{pillar.name}</h3>
                    <span>{pillarGoals.reduce((total, goal) => total + goal.bal, 0)} bal</span>
                  </div>
                  <div className="period-goal-list">
                    {pillarGoals.map((goal) => (
                      <PeriodGoalCard
                        key={goal.id}
                        goal={goal}
                        pillar={pillar}
                        onCycleStatus={() => onCycleGoalStatus(goal.id)}
                        onEdit={() => onEditGoal(goal)}
                        onDelete={() => onDeleteGoal(goal.id)}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        ) : (
          <div className="empty-state period-empty"><CalendarDays size={25} /><h2>{months[selectedMonth - 1]} üçün məqsəd yoxdur</h2><p>Mövcud məqsədi bu aya əlavə et və ya yenisini yarat.</p></div>
        )}
      </section>
      <div className="quiet-note"><CalendarDays size={16} /><span>Ayın sonunda özünə sual ver: nələr yaxşı alındı?</span></div>
        </div>
      </div>
    </>
  )
}

function PeriodGoalCard({ goal, pillar, onCycleStatus, onEdit, onDelete }: {
  goal: Goal
  pillar: Pillar | undefined
  onCycleStatus: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <article className={`period-goal-card ${pillar?.color ?? 'sage'}`}>
      <div className="period-goal-top">
        <div>
          <span className={`pillar-badge ${pillar?.color ?? 'sage'}`}>{pillar?.name ?? 'İstiqamət göstərilməyib'}</span>
          <span className="period-goal-points">{goal.bal} bal · {goal.durationMinutes} dəq</span>
        </div>
        <div className="item-actions">
          <button className="icon-link" onClick={onEdit} aria-label={`${goal.title} məqsədini redaktə et`}><Pencil size={14} /></button>
          <button className="icon-link danger-link" onClick={onDelete} aria-label={`${goal.title} məqsədini sil`}><Trash2 size={14} /></button>
        </div>
      </div>
      <h3>{goal.title}</h3>
      <p>{goal.description}</p>
      <div className="period-goal-bottom">
        <StatusToggle status={goal.status} onCycle={onCycleStatus} />
      </div>
    </article>
  )
}

function formatWeekDate(date: string) {
  const monthNames = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek']
  const value = new Date(`${date}T00:00:00Z`)
  return `${value.getUTCDate()} ${monthNames[value.getUTCMonth()]}`
}

function formatWeekRange(week: ReturnType<typeof calculateWeeklyMetrics>[number]) {
  const startYear = week.startDate.slice(0, 4)
  const endYear = week.endDate.slice(0, 4)
  return `${formatWeekDate(week.startDate)} – ${formatWeekDate(week.endDate)}${endYear !== startYear ? ` ${endYear}` : ''}`
}

function WeeklyPage({
  goals,
  pillars,
  metrics,
  selectedWeek,
  onSelectWeek,
  onToggleGoal,
  onEditGoal,
  onDeleteGoal,
  onCreateGoal,
}: {
  goals: Goal[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateWeeklyMetrics>
  selectedWeek: number
  onSelectWeek: (week: number) => void
  onToggleGoal: (goalId: string, date: string, completed: boolean) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCreateGoal: (month: number) => void
}) {
  const selectedWeekRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selectedWeekRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedWeek])
  const selectedMetrics = metrics.find((week) => week.week === selectedWeek) ?? metrics[0]
  const weekDates = Array.from({ length: 7 }, (_, index) => addDays(selectedMetrics.startDate, index))
  const weeklyGoals = goals.filter((goal) => weekDates.some((date) => isGoalScheduled(goal, date)))
    .sort((first, second) => second.bal - first.bal)
  const weekGoalPoints = new Map(weeklyGoals.map((goal) => [
    goal.id,
    weekDates.reduce((sum, date) => sum + (isGoalScheduled(goal, date) ? getGoalBalForDate(goal, date) : 0), 0),
  ]))
  const selectedMonth = Number(selectedMetrics.startDate.slice(5, 7))
  const completedOccurrences = weeklyGoals.reduce((total, goal) => total + weekDates.filter((date) =>
    isGoalScheduled(goal, date) && goal.completedDates.includes(date)).length, 0)
  const totalOccurrences = weeklyGoals.reduce((total, goal) => total + weekDates.filter((date) => isGoalScheduled(goal, date)).length, 0)

  return (
    <>
      <PageHeading eyebrow="HƏFTƏLİK PLAN" title="Davamlılıq intizamdan önəmlidir." subtitle="Həftəni seç, məqsədlərinin gündəlik tarixçəsinə bax.">
        <button className="primary-button" onClick={() => onCreateGoal(selectedMonth)}><Plus size={15} /> Məqsəd əlavə et</button>
      </PageHeading>
      <div className="period-master-detail weekly-master-detail">
        <aside className="period-rail week-period-rail" aria-label="2027-ci ilin həftələri">
          <div className="period-rail-heading"><strong>2027</strong><span>52 həftə</span></div>
          <div className="period-rail-list">
            {metrics.map((week) => (
              <button
                key={week.week}
                ref={selectedWeek === week.week ? selectedWeekRef : null}
                className={`period-rail-item week-rail-item${selectedWeek === week.week ? ' selected' : ''}`}
                onClick={() => onSelectWeek(week.week)}
                aria-pressed={selectedWeek === week.week}
              >
                <span className={`period-rail-dot${week.completion === 100 ? ' complete' : ''}`} style={{ '--period-progress': `${week.completion * 3.6}deg` } as React.CSSProperties} />
                <span className="period-rail-copy"><strong>Həftə {week.week}</strong><small>{formatWeekRange(week)}</small></span>
                <span className="period-rail-progress">{week.completion}%</span>
              </button>
            ))}
          </div>
        </aside>
        <div className="period-detail">
      <div className="weekly-detail-heading">
        <div><p className="eyebrow">HƏFTƏ {selectedWeek} · 2027</p><h2>{formatWeekRange(selectedMetrics)}</h2></div>
        <button className="quiet-button" onClick={() => onCreateGoal(selectedMonth)}><Plus size={14} /> Məqsəd əlavə et</button>
      </div>
      <section className="week-navigation panel" aria-label="Həftə seçimi">
        <button
          className="week-step-button"
          onClick={() => onSelectWeek(Math.max(1, selectedWeek - 1))}
          disabled={selectedWeek <= 1}
          aria-label="Əvvəlki həftə"
        >
          <ChevronRight className="chevron-back" size={17} />
        </button>
        <label className="week-select-wrap">
          <span className="eyebrow">2027-Cİ İL</span>
          <select value={selectedWeek} onChange={(event) => onSelectWeek(Number(event.target.value))} aria-label="Həftəni seç">
            {metrics.map((week) => (
              <option key={week.week} value={week.week}>
                Həftə {week.week} · {formatWeekRange(week)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="week-step-button"
          onClick={() => onSelectWeek(Math.min(metrics.length, selectedWeek + 1))}
          disabled={selectedWeek >= metrics.length}
          aria-label="Növbəti həftə"
        >
          <ChevronRight size={17} />
        </button>
        <p className="week-date-range">{formatWeekRange(selectedMetrics)}</p>
      </section>

      <section className="week-summary" aria-label="Həftənin göstəriciləri">
        <article className="week-summary-card">
          <span>Hədəf balları</span>
          <strong>{selectedMetrics.targetPoints}<small> bal</small></strong>
        </article>
        <article className="week-summary-card">
          <span>Tamamlanma</span>
          <strong>{selectedMetrics.completion}<small>%</small></strong>
        </article>
        <article className="week-summary-card">
          <span>Həftəlik məqsədlər</span>
          <strong>{weeklyGoals.length}<small> məqsəd</small></strong>
        </article>
        <article className="week-summary-card">
          <span>Tamamlanan hallar</span>
          <strong>{completedOccurrences}<small> / {totalOccurrences}</small></strong>
        </article>
      </section>

      <section className="panel weekly-goals-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">HƏFTƏNİN İRƏLİLƏYİŞİ</p>
            <h2>Məqsədlər</h2>
            <p className="panel-intro">Dəyişikliklər planında avtomatik yadda saxlanılır.</p>
          </div>
          <span className="week-count">{completedOccurrences}<small> / {totalOccurrences} tamamlandı</small></span>
        </div>
        {weeklyGoals.length ? (
          <div className="weekly-goal-list">
            {weeklyGoals.map((goal) => {
              const pillar = pillars.find((item) => item.id === goal.pillarId)
              const weekPoints = weekGoalPoints.get(goal.id) ?? 0
              return (
                <article className={`weekly-goal-card ${pillar?.color ?? 'sage'}`} key={goal.id}>
                  <div className="weekly-goal-main">
                    <div className="weekly-goal-copy">
                      <div className="weekly-goal-meta">
                        <span className={`pillar-badge ${pillar?.color ?? 'sage'}`}>{pillar?.name ?? 'İstiqamət göstərilməyib'}</span>
                        <span className="period-goal-points">{weekPoints.toFixed(2)} bal / həftə</span>
                        <div className="item-actions">
                          <button className="icon-link" onClick={() => onEditGoal(goal)} aria-label={`${goal.title} məqsədini redaktə et`}><Pencil size={13} /></button>
                          <button className="icon-link danger-link" onClick={() => onDeleteGoal(goal.id)} aria-label={`${goal.title} məqsədini sil`}><Trash2 size={13} /></button>
                        </div>
                      </div>
                      <h3>{goal.title}</h3>
                      {goal.description && <p>{goal.description}</p>}
                      <div className="weekly-occurrences">
                        {weekDates.map((date) => {
                          if (!isGoalScheduled(goal, date)) return null
                          const done = goal.completedDates.includes(date)
                          return <button className={`weekly-occurrence${done ? ' complete' : ''}`} key={date} onClick={() => onToggleGoal(goal.id, date, !done)} aria-pressed={done} aria-label={`${date} ${done ? 'tamamlanıb' : 'tamamlanmayıb'}`}>
                            <span>{['B.e', 'Ç.a', 'Ç', 'C.a', 'C', 'Ş', 'B'][fromDateKey(date).getDay() === 0 ? 6 : fromDateKey(date).getDay() - 1]}</span><small>{date.slice(8)}</small><Check size={11} />
                          </button>
                        })}
                      </div>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="empty-state weekly-empty">
            <CalendarDays size={25} />
            <h2>Bu həftəyə məqsəd təyin edilməyib</h2>
            <p>Bu həftə üçün gündəlik və ya birdəfəlik məqsəd əlavə edə bilərsən.</p>
            <button className="primary-button" onClick={() => onCreateGoal(selectedMonth)}><Plus size={15} /> Bu həftəyə məqsəd əlavə et</button>
          </div>
        )}
      </section>
      <section className="weekly-footnote"><span>♡</span><p>Fasilə vermək də irəliləyişin bir hissəsidir.</p></section>
        </div>
      </div>
    </>
  )
}

function ConfirmationModal({ title, description, confirmLabel, destructive, onClose, onConfirm }: {
  title: string
  description: string
  confirmLabel: string
  destructive: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="planner-modal confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="confirmation-title">
        <div className="modal-heading">
          <div><p className="eyebrow">PLANIN İDARƏ EDİLMƏSİ</p><h2 id="confirmation-title">{title}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Bağla"><X size={17} /></button>
        </div>
        <p className="modal-copy">{description}</p>
        <div className="modal-actions">
          <button className="quiet-button" onClick={onClose}>Ləğv et</button>
          <button className={destructive ? 'danger-button' : 'primary-button'} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>
  )
}

function TaskModal({
  pillars,
  goal,
  initialPillarId,
  initialDate,
  onClose,
  onSaveGoal,
}: {
  pillars: Pillar[]
  goal: Goal | null
  initialPillarId: string | null
  initialDate: string
  onClose: () => void
  onSaveGoal: (goal: Goal) => void
}) {
  const [title, setTitle] = useState(goal?.title ?? '')
  const [description, setDescription] = useState(goal?.description ?? '')
  const [pillarId, setPillarId] = useState(goal?.pillarId ?? initialPillarId ?? pillars[0]?.id ?? '')
  const [bal, setBal] = useState(goal?.bal ?? 5)
  const [durationMinutes, setDurationMinutes] = useState(goal?.durationMinutes ?? 30)
  const [startDate, setStartDate] = useState(goal?.startDate ?? initialDate)
  const [endDate, setEndDate] = useState(goal?.endDate ?? '')
  const [recurrence, setRecurrence] = useState<Goal['recurrence']>(goal?.recurrence ?? 'daily')
  const [customDays, setCustomDays] = useState(goal?.customDays ?? [])
  const editing = Boolean(goal)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle || !pillars.some((pillar) => pillar.id === pillarId)) return
    const month = Number(startDate.slice(5, 7))
    const boundedBal = Math.min(10, Math.max(1, Math.round(bal)))
    onSaveGoal({
      id: goal?.id ?? createId(),
      title: cleanTitle,
      description: description.trim(),
      pillarId,
      quarter: Math.ceil(month / 3),
      month,
      weight: boundedBal,
      status: goal?.status ?? 'todo',
      progress: goal?.progress ?? 0,
      bal: boundedBal,
      durationMinutes: Math.max(1, Math.round(durationMinutes)),
      startDate,
      ...(endDate ? { endDate } : {}),
      recurrence,
      customDays: recurrence === 'custom_days' ? customDays : [],
      completedDates: goal?.completedDates ?? [],
      overrides: goal?.overrides ?? {},
      ...(goal?.legacy ? { legacy: goal.legacy } : {}),
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="goal-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">VƏRDİŞ VƏ PLAN</p><h2 id="goal-modal-title">{editing ? 'Məqsədi redaktə et' : 'Yeni məqsəd'}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Pəncərəni bağla"><X size={18} /></button>
        </div>
        <form className="planner-form" onSubmit={submit}>
          <label className="form-field">
            <span>Məqsədin adı</span>
            <input autoFocus required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Məsələn, 20 dəqiqə kitab oxu" />
          </label>
          <label className="form-field">
            <span>Qeydlər</span>
            <textarea rows={2} maxLength={400} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Məqsəd haqqında qeydlər" />
          </label>
          <label className="form-field">
            <span>İstiqamət</span>
            <select required value={pillarId} onChange={(event) => setPillarId(event.target.value)}>
              {pillars.map((pillar) => <option value={pillar.id} key={pillar.id}>{pillar.name}</option>)}
            </select>
          </label>
          <div className="form-grid">
            <label className="form-field"><span>Bal · 1–10</span><input type="number" min="1" max="10" step="1" value={bal} onChange={(event) => setBal(Number(event.target.value))} /></label>
            <label className="form-field"><span>Müddət · dəqiqə</span><input type="number" min="1" step="1" value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))} /></label>
          </div>
          <div className="form-grid">
            <label className="form-field"><span>Başlama tarixi</span><input required type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
            <label className="form-field"><span>Bitmə tarixi · istəyə bağlı</span><input type="date" min={startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
          </div>
          <label className="form-field">
            <span>Təkrarlanma</span>
            <select value={recurrence} onChange={(event) => setRecurrence(event.target.value as Goal['recurrence'])}>
              <option value="daily">Hər gün</option>
              <option value="weekdays">Həftə içi</option>
              <option value="custom_days">Seçilmiş günlər</option>
              <option value="once">Birdəfəlik · tamamlanana qədər aktiv</option>
            </select>
          </label>
          {recurrence === 'custom_days' && (
            <fieldset className="custom-days-field">
              <legend>Hansı günlərdə?</legend>
              {[['B.e', 1], ['Ç.a', 2], ['Ç', 3], ['C.a', 4], ['C', 5], ['Ş', 6], ['B', 0]].map(([label, day]) => (
                <label key={day}><input type="checkbox" checked={customDays.includes(Number(day))} onChange={(event) => setCustomDays((current) => event.target.checked ? [...current, Number(day)].sort() : current.filter((value) => value !== Number(day)))} /><span>{label}</span></label>
              ))}
            </fieldset>
          )}
          <div className="modal-actions">
            <button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button>
            <button type="submit" className="primary-button" disabled={!pillars.length || (recurrence === 'custom_days' && customDays.length === 0)}>Yadda saxla</button>
          </div>
        </form>
      </section>
    </div>
  )
}

const PILLAR_COLORS = [
  { id: 'sage', label: 'Adaçayı' },
  { id: 'clay', label: 'Gil' },
  { id: 'blue', label: 'Dəniz' },
  { id: 'gold', label: 'Qızılı' },
  { id: 'rose', label: 'Gül' },
]

const PILLAR_ICON_OPTIONS = [
  { id: 'book', label: 'Kitab' },
  { id: 'briefcase', label: 'İş' },
  { id: 'code', label: 'Kod' },
  { id: 'sparkles', label: 'Layihə' },
  { id: 'languages', label: 'Dil' },
  { id: 'compass', label: 'Kompas' },
  { id: 'wallet', label: 'Maliyyə' },
  { id: 'leaf', label: 'Yarpaq' },
]

function PillarModal({ pillar, onClose, onSave }: {
  pillar: Pillar | null
  onClose: () => void
  onSave: (pillar: Pillar) => void
}) {
  const [name, setName] = useState(pillar?.name ?? '')
  const [description, setDescription] = useState(pillar?.description ?? '')
  const [weight, setWeight] = useState(pillar?.weight ?? 0)
  const [color, setColor] = useState(pillar?.color ?? 'sage')
  const [icon, setIcon] = useState(pillar?.icon ?? 'book')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanName = name.trim()
    if (!cleanName || !Number.isFinite(weight) || weight < 0) return
    onSave({
      id: pillar?.id ?? createId(),
      name: cleanName,
      description: description.trim(),
      weight,
      color,
      icon,
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="pillar-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">HƏYAT BALANSI</p><h2 id="pillar-modal-title">{pillar ? 'İstiqaməti redaktə et' : 'Yeni istiqamət'}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Pəncərəni bağla"><X size={18} /></button>
        </div>
        <form className="planner-form" onSubmit={submit}>
          <label className="form-field"><span>İstiqamətin adı</span><input autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="form-field"><span>Açıqlama</span><textarea rows={2} maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
          <div className="form-grid">
            <label className="form-field"><span>Çəki · %</span><input type="number" min="0" step="1" value={weight} onChange={(event) => setWeight(Number(event.target.value))} /></label>
            <label className="form-field"><span>Rəng</span><select value={color} onChange={(event) => setColor(event.target.value)}>{PILLAR_COLORS.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}</select></label>
          </div>
          <label className="form-field">
            <span>Nişan</span>
            <select value={icon} onChange={(event) => setIcon(event.target.value)}>{PILLAR_ICON_OPTIONS.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}</select>
          </label>
          <div className="modal-actions">
            <button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button>
            <button type="submit" className="primary-button">Yadda saxla</button>
          </div>
        </form>
      </section>
    </div>
  )
}

function DeletePillarModal({ pillar, goals, otherPillars, onClose, onDelete }: {
  pillar: Pillar
  goals: Goal[]
  otherPillars: Pillar[]
  onClose: () => void
  onDelete: (migrateToId?: string) => void
}) {
  const [targetId, setTargetId] = useState(otherPillars[0]?.id ?? '')
  const cannotMigrate = goals.length > 0 && !otherPillars.length

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (goals.length && !targetId) return
    onDelete(goals.length ? targetId : undefined)
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="delete-pillar-title">
        <div className="modal-heading">
          <div><p className="eyebrow">İSTİQAMƏTİ SİL</p><h2 id="delete-pillar-title">{pillar.name}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Pəncərəni bağla"><X size={18} /></button>
        </div>
        {goals.length ? (
          <>
            <p className="modal-copy">Bu istiqamətdə {goals.length} məqsəd var. Silməzdən əvvəl onları başqa istiqamətə köçür.</p>
            {otherPillars.length ? (
              <form className="planner-form" onSubmit={submit}>
                <label className="form-field"><span>Məqsədləri köçür</span><select value={targetId} onChange={(event) => setTargetId(event.target.value)}>{otherPillars.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
                <div className="modal-actions"><button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button><button type="submit" className="danger-button">Köçür və sil</button></div>
              </form>
            ) : (
              <div className="modal-actions"><span className="form-error">Məqsədləri köçürmək üçün əvvəlcə başqa istiqamət yarat.</span><button type="button" className="quiet-button" onClick={onClose}>Bağla</button></div>
            )}
          </>
        ) : (
          <form className="planner-form" onSubmit={submit}>
            <p className="modal-copy">Bu istiqamət silinəcək. Bu əməliyyat geri qaytarılmır.</p>
            <div className="modal-actions"><button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button><button type="submit" className="danger-button" disabled={cannotMigrate}>İstiqaməti sil</button></div>
          </form>
        )}
      </section>
    </div>
  )
}

export default App
