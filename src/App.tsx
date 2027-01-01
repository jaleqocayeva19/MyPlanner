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
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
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
  calculateDailyCompletion,
  calculateMonthlyMetrics,
  calculateOverallReadiness,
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
}

type GoalStatus = Goal['status']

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
  periodWeights: PeriodWeights
  dailyHistory: DailyHistory
  dailyTaskDate?: string
  streakThreshold: 80 | 100
  unlockedBadges: number[]
  theme: Theme
}

type ImportablePlannerData = Omit<PlannerData, 'theme' | 'periodWeights' | 'dailyHistory' | 'streakThreshold' | 'unlockedBadges'> & {
  theme: Theme | LegacyTheme
  periodWeights?: PeriodWeights
  dailyHistory?: DailyHistory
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

function isPlannerData(value: unknown): value is ImportablePlannerData {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return Array.isArray(candidate.pillars)
    && Array.isArray(candidate.goals)
    && Array.isArray(candidate.tasks)
    && candidate.pillars.every((item) => item
      && typeof item.id === 'string'
      && typeof item.name === 'string'
      && typeof item.description === 'string'
      && typeof item.color === 'string'
      && typeof item.icon === 'string'
      && Number.isFinite(item.weight)
      && item.weight >= 0)
    && candidate.goals.every((item) => item
      && typeof item.id === 'string'
      && typeof item.title === 'string'
      && typeof item.description === 'string'
      && typeof item.pillarId === 'string'
      && Number.isInteger(item.quarter)
      && item.quarter >= 1
      && item.quarter <= 4
      && Number.isInteger(item.month)
      && item.month >= 1
      && item.month <= 12
      && Number.isFinite(item.weight)
      && item.weight >= 0
      && ['todo', 'in_progress', 'done'].includes(item.status)
      && Number.isFinite(item.progress)
      && item.progress >= 0
      && item.progress <= 100)
    && candidate.tasks.every((item) => item
      && typeof item.id === 'string'
      && typeof item.title === 'string'
      && typeof item.done === 'boolean'
      && (item.description === undefined || typeof item.description === 'string')
      && (item.status === undefined || ['todo', 'in_progress', 'done'].includes(item.status))
      && (item.progress === undefined || (Number.isFinite(item.progress) && item.progress >= 0 && item.progress <= 100))
      && (item.priority === undefined || (Number.isFinite(item.priority) && item.priority >= 0))
      && (item.week === undefined || (Number.isInteger(item.week) && item.week >= 1 && item.week <= 52)))
    && (candidate.periodWeights === undefined || isPeriodWeights(candidate.periodWeights))
    && (candidate.dailyHistory === undefined || isDailyHistory(candidate.dailyHistory))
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
  const goals = data.goals
  return {
    ...data,
    theme: normalizeTheme(data.theme),
    periodWeights: prunePeriodWeights(data.periodWeights ?? { months: {}, quarters: {} }, new Set(goals.map((goal) => goal.id))),
    dailyHistory: data.dailyHistory ?? {},
    dailyTaskDate: data.dailyTaskDate ?? getLocalDateKey(new Date()),
    streakThreshold: data.streakThreshold ?? 80,
    unlockedBadges: [...new Set(data.unlockedBadges ?? [])].sort((first, second) => first - second),
    goals,
    tasks: data.tasks.map((task, index) => ({
      ...task,
      description: task.description ?? '',
      status: task.status ?? (task.done ? 'done' : 'todo'),
      progress: task.progress ?? (task.done ? 100 : 0),
      priority: task.priority ?? data.tasks.length - index,
    })),
  }
}

function preparePlannerData(data: PlannerData): PlannerData {
  const today = getLocalDateKey(new Date())
  const previousTaskDate = data.dailyTaskDate ?? today
  let tasks = data.tasks
  let dailyHistory = data.dailyHistory
  if (previousTaskDate < today) {
    if (dailyHistory[previousTaskDate] === undefined) {
      dailyHistory = { ...dailyHistory, [previousTaskDate]: calculateDailyCompletion(tasks) }
    }
    tasks = tasks.map((task) => task.week === undefined
      ? { ...task, done: false, status: 'todo', progress: 0 }
      : task)
  }
  const completion = calculateDailyCompletion(tasks)
  dailyHistory = dailyHistory[today] === completion
    ? dailyHistory
    : { ...dailyHistory, [today]: completion }
  const unlockedBadges = new Set(data.unlockedBadges)
  for (const metric of calculateMonthlyMetrics(data.goals, data.periodWeights.months)) {
    if (metric.completion >= MONTHLY_BADGE_THRESHOLD) unlockedBadges.add(metric.month)
  }
  return {
    ...data,
    tasks,
    dailyHistory,
    dailyTaskDate: today,
    unlockedBadges: unlockedBadges.size === data.unlockedBadges.length
      ? data.unlockedBadges
      : [...unlockedBadges].sort((first, second) => first - second),
  }
}

function getNextStatus(status: GoalStatus): GoalStatus {
  if (status === 'todo') return 'in_progress'
  if (status === 'in_progress') return 'done'
  return 'todo'
}

function getProgressForStatus(status: GoalStatus, currentProgress: number) {
  if (status === 'done') return 100
  if (status === 'todo') return 0
  return currentProgress > 0 && currentProgress < 100 ? currentProgress : 10
}

function getStatusForProgress(progress: number): GoalStatus {
  if (progress === 100) return 'done'
  if (progress === 0) return 'todo'
  return 'in_progress'
}

function clampPeriodWeight(weight: number) {
  return Math.min(100, Math.max(0, Number.isFinite(weight) ? weight : 0))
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

function getCurrentPlannerWeek(weeks: ReturnType<typeof calculateWeeklyMetrics>) {
  const today = getLocalDateKey(new Date())
  return weeks.find((week) => week.startDate <= today && week.endDate >= today)?.week ?? 1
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
    if (!saved) return { data: INITIAL_DATA, message: '' }
    const parsed: unknown = JSON.parse(saved)
    if (isPlannerData(parsed)) return { data: preparePlannerData(normalizePlannerData(parsed)), message: '' }
    return { data: preparePlannerData(INITIAL_DATA), message: 'Saxlanmış məlumatlar oxunmadı; ilkin məlumatlar göstərilir.' }
  } catch {
    return { data: preparePlannerData(INITIAL_DATA), message: 'Saxlanmış məlumatlar oxunmadı; ilkin məlumatlar göstərilir.' }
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
  const [taskModal, setTaskModal] = useState<{
    goal: Goal | null
    pillarId: string | null
    allowTask: boolean
    initialMonth: number | null
  } | null>(null)
  const [weeklyTaskModal, setWeeklyTaskModal] = useState<{ week: number; task: PlannerTask | null } | null>(null)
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

  const dailyTasks = data.tasks.filter((task) => task.week === undefined)
  const completedTasks = dailyTasks.filter((task) => task.done).length
  const averageProgress = calculateOverallReadiness(data.pillars, data.goals)
  const quarterlyMetrics = calculateQuarterlyMetrics(data.goals, data.periodWeights.quarters)
  const monthlyMetrics = calculateMonthlyMetrics(data.goals, data.periodWeights.months)
  const weeklyMetrics = calculateWeeklyMetrics(data.goals)
  const activeWeek = selectedWeek ?? getCurrentPlannerWeek(weeklyMetrics)
  const dailyCompletion = calculateDailyCompletion(data.tasks)
  const streakDays = calculateStreakDays(data.dailyHistory, data.streakThreshold)
  const pillarMetrics = calculatePillarMetrics(data.pillars, data.goals)

  function openGoalModal(goal: Goal | null = null, pillarId: string | null = null, allowTask = false, initialMonth: number | null = null) {
    setTaskModal({ goal, pillarId, allowTask, initialMonth })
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
    setData({ ...structuredClone(INITIAL_DATA), theme })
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
      unlockedBadges: [],
    }))
    setConfirmation(null)
    setNotice('Məqsədlər və irəliləyiş təmizləndi.')
  }

  function setTaskProgress(taskId: string, progress: number) {
    setData((current) => ({
      ...current,
      tasks: current.tasks.map((task) => task.id === taskId
        ? { ...task, progress, status: getStatusForProgress(progress), done: progress === 100 }
        : task),
    }))
  }

  function cycleGoalStatus(goalId: string) {
    setData((current) => ({
      ...current,
      goals: current.goals.map((goal) => {
        if (goal.id !== goalId) return goal
        const status = getNextStatus(goal.status)
        return { ...goal, status, progress: getProgressForStatus(status, goal.progress) }
      }),
    }))
  }

  function setGoalProgress(goalId: string, progress: number) {
    setData((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === goalId
        ? { ...goal, progress, status: getStatusForProgress(progress) }
        : goal),
    }))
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
    setTaskModal(null)
    setNotice('Məqsəd yadda saxlanıldı.')
  }

  function deleteGoal(goalId: string) {
    if (!window.confirm('Bu məqsəd silinsin?')) return
    setData((current) => {
      const goals = current.goals.filter((goal) => goal.id !== goalId)
      return { ...current, goals, periodWeights: prunePeriodWeights(current.periodWeights, new Set(goals.map((goal) => goal.id))) }
    })
    setNotice('Məqsəd silindi.')
  }

  function saveTask(task: PlannerTask) {
    setData((current) => ({ ...current, tasks: [...current.tasks, task] }))
    setTaskModal(null)
    setNotice('Tapşırıq əlavə edildi.')
  }

  function saveWeeklyTask(task: PlannerTask) {
    setData((current) => {
      const exists = current.tasks.some((item) => item.id === task.id)
      return {
        ...current,
        tasks: exists
          ? current.tasks.map((item) => item.id === task.id ? task : item)
          : [...current.tasks, task],
      }
    })
    setWeeklyTaskModal(null)
    setNotice('Həftəlik tapşırıq yadda saxlanıldı.')
  }

  function deleteTask(taskId: string) {
    if (!window.confirm('Bu tapşırıq silinsin?')) return
    setData((current) => ({ ...current, tasks: current.tasks.filter((task) => task.id !== taskId) }))
    setNotice('Tapşırıq silindi.')
  }

  function setPeriodWeight(scope: 'months' | 'quarters', period: number, goalId: string, weight: number) {
    const boundedWeight = clampPeriodWeight(weight)
    setData((current) => ({
      ...current,
      periodWeights: {
        ...current.periodWeights,
        [scope]: {
          ...current.periodWeights[scope],
          [String(period)]: {
            ...current.periodWeights[scope][String(period)],
            [goalId]: boundedWeight,
          },
        },
      },
    }))
  }

  function addGoalToPeriod(scope: 'months' | 'quarters', period: number, goalId: string) {
    const goal = data.goals.find((item) => item.id === goalId)
    if (!goal) return
    setPeriodWeight(scope, period, goalId, clampPeriodWeight(goal.weight))
    setNotice('Məqsəd seçilmiş dövrə əlavə edildi.')
  }

  function balancePeriod(scope: 'months' | 'quarters', period: number, goals: Goal[]) {
    if (!goals.length) return
    const current = data.periodWeights[scope][String(period)] ?? {}
    const weights = goals.map((goal) => Object.prototype.hasOwnProperty.call(current, goal.id)
      ? current[goal.id]
      : clampPeriodWeight(goal.weight))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    const rawWeights = weights.map((weight) => total > 0 ? weight / total * 100 : 100 / weights.length)
    const balancedWeights = rawWeights.map(Math.floor)
    const remaining = 100 - balancedWeights.reduce((sum, weight) => sum + weight, 0)
    const remainderOrder = rawWeights
      .map((weight, index) => ({ index, remainder: weight - Math.floor(weight) }))
      .sort((first, second) => second.remainder - first.remainder)
    for (let index = 0; index < remaining; index += 1) {
      balancedWeights[remainderOrder[index].index] += 1
    }
    setData((currentData) => ({
      ...currentData,
      periodWeights: {
        ...currentData.periodWeights,
        [scope]: {
          ...currentData.periodWeights[scope],
          [String(period)]: {
            ...currentData.periodWeights[scope][String(period)],
            ...Object.fromEntries(goals.map((goal, index) => [goal.id, balancedWeights[index]])),
          },
        },
      },
    }))
    setNotice('Seçilmiş dövrün məqsəd çəkiləri 100%-ə balanslaşdırıldı.')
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
    const existingTitles = new Set(data.tasks
      .filter((task) => task.week === week)
      .map((task) => task.title.trim().toLocaleLowerCase('az')))
    const uniqueTitles = [...new Set(titles.map((title) => title.trim()).filter(Boolean))]
      .filter((title) => !existingTitles.has(title.toLocaleLowerCase('az')))
    if (!uniqueTitles.length) {
      setNotice(`Bu tapşırıqlar Həftə ${week} planında artıq var.`)
      return
    }
    setData((current) => ({
      ...current,
      tasks: [
        ...current.tasks,
        ...uniqueTitles.map((title, index) => ({
          id: `ai-task-${Date.now()}-${index}`,
          title,
          description: 'AI Köməkçi tərəfindən təklif edilib və təsdiqlənib.',
          done: false,
          status: 'todo' as const,
          progress: 0,
          priority: uniqueTitles.length - index,
          week,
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
      const existing = current.tasks.find((task) => task.id === localId)
      const priority = typeof savedTask.metadata.priority === 'number'
        ? savedTask.metadata.priority
        : existing?.priority ?? 1
      const task: PlannerTask = {
        id: localId,
        title: savedTask.title,
        description: savedTask.description,
        done: savedTask.status === 'done' || savedTask.progress >= 100,
        status: savedTask.status,
        progress: savedTask.progress,
        priority,
        week: savedTask.week ?? undefined,
      }
      return {
        ...current,
        tasks: existing
          ? current.tasks.map((item) => item.id === localId ? task : item)
          : [...current.tasks, task],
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
            averageProgress={averageProgress}
            completedTasks={completedTasks}
            annualProgress={averageProgress}
            quarterProgress={quarterlyMetrics[selectedQuarter - 1]?.completion ?? 0}
            weekProgress={weeklyMetrics[activeWeek - 1]?.completion ?? 0}
            dailyProgress={dailyCompletion}
            selectedQuarter={selectedQuarter}
            selectedWeek={activeWeek}
            streakDays={streakDays}
            streakThreshold={data.streakThreshold}
            onSetStreakThreshold={setStreakThreshold}
            onSetTaskProgress={setTaskProgress}
            onCycleGoalStatus={cycleGoalStatus}
            onSetGoalProgress={setGoalProgress}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onCreateGoal={() => openGoalModal(null, null, true)}
            onNavigate={setActiveTab}
            onNavigateToPillars={navigateToPillars}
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
            onSelectQuarter={setSelectedQuarter}
            onCycleGoalStatus={cycleGoalStatus}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onSetGoalProgress={setGoalProgress}
            periodWeights={data.periodWeights.quarters}
            onSetPeriodWeight={(quarter, goalId, weight) => setPeriodWeight('quarters', quarter, goalId, weight)}
            onAddExistingGoal={(quarter, goalId) => addGoalToPeriod('quarters', quarter, goalId)}
            onBalancePeriod={(quarter, goals) => balancePeriod('quarters', quarter, goals)}
            onAddGoal={(quarter) => openGoalModal(null, null, false, (quarter - 1) * 3 + 1)}
          />
        )}
        {activeTab === 'monthly' && (
          <MonthlyPage
            goals={data.goals}
            pillars={data.pillars}
            metrics={monthlyMetrics}
            onAddGoal={(month) => openGoalModal(null, null, false, month)}
            onCycleGoalStatus={cycleGoalStatus}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onSetGoalProgress={setGoalProgress}
            periodWeights={data.periodWeights.months}
            onSetPeriodWeight={(month, goalId, weight) => setPeriodWeight('months', month, goalId, weight)}
            onAddExistingGoal={(month, goalId) => addGoalToPeriod('months', month, goalId)}
            onBalancePeriod={(month, goals) => balancePeriod('months', month, goals)}
          />
        )}
        {activeTab === 'weekly' && (
          <WeeklyPage
            goals={data.goals}
            tasks={data.tasks}
            pillars={data.pillars}
            metrics={weeklyMetrics}
            selectedWeek={activeWeek}
            onSelectWeek={setSelectedWeek}
            onSetGoalProgress={setGoalProgress}
            onEditGoal={(goal) => openGoalModal(goal)}
            onDeleteGoal={deleteGoal}
            onCreateGoal={(month) => openGoalModal(null, null, false, month)}
            onCreateTask={(week) => setWeeklyTaskModal({ week, task: null })}
            onEditTask={(task, week) => setWeeklyTaskModal({ week, task })}
            onSetTaskProgress={setTaskProgress}
            onDeleteTask={deleteTask}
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
      {taskModal && (
        <TaskModal
          pillars={data.pillars}
          goal={taskModal.goal}
          initialPillarId={taskModal.pillarId}
          initialMonth={taskModal.initialMonth}
          allowTask={taskModal.allowTask}
          onClose={() => setTaskModal(null)}
          onSaveGoal={saveGoal}
          onSaveTask={saveTask}
        />
      )}
      {weeklyTaskModal && (
        <WeeklyTaskModal
          task={weeklyTaskModal.task}
          week={weeklyTaskModal.week}
          onClose={() => setWeeklyTaskModal(null)}
          onSave={saveWeeklyTask}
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
  averageProgress,
  completedTasks,
  annualProgress,
  quarterProgress,
  weekProgress,
  dailyProgress,
  selectedQuarter,
  selectedWeek,
  streakDays,
  streakThreshold,
  onSetStreakThreshold,
  onSetTaskProgress,
  onCycleGoalStatus,
  onSetGoalProgress,
  onEditGoal,
  onDeleteGoal,
  onCreateGoal,
  onNavigate,
  onNavigateToPillars,
}: {
  data: PlannerData
  averageProgress: number
  completedTasks: number
  annualProgress: number
  quarterProgress: number
  weekProgress: number
  dailyProgress: number
  selectedQuarter: number
  selectedWeek: number
  streakDays: number
  streakThreshold: 80 | 100
  onSetStreakThreshold: (threshold: 80 | 100) => void
  onSetTaskProgress: (taskId: string, progress: number) => void
  onCycleGoalStatus: (goalId: string) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCreateGoal: () => void
  onNavigate: (tab: TabId) => void
  onNavigateToPillars: () => void
}) {
  const [today] = useState(() => {
    const date = new Date()
    const weekdays = ['bazar', 'bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə']
    const months = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr']
    return `${weekdays[date.getDay()]}, ${date.getDate()} ${months[date.getMonth()]}`
  })
  const prioritizedGoals = [...data.goals].sort((first, second) => second.weight - first.weight)
  const dailyTasks = data.tasks.filter((task) => task.week === undefined)
  const prioritizedTasks = [...dailyTasks].sort((first, second) => second.priority - first.priority)
  const totalGoalPoints = data.goals.reduce((total, goal) => total + goal.weight, 0)

  return (
    <>
      <PageHeading eyebrow={today} title="Yavaş-yavaş, öz ritmində." subtitle="Böyük dəyişikliklər kiçik, davamlı addımlardan başlayır.">
        <button className="primary-button" onClick={onCreateGoal}><Plus size={16} /> Yeni məqsəd</button>
      </PageHeading>
      <div className="quote-strip"><Sparkles size={14} /><span>“Tələsmədən də irəliləmək olar.”</span><small>Bu günün xatırlatması</small></div>
      <ReadinessCard
        averageProgress={averageProgress}
        completed={data.goals.filter((goal) => goal.status === 'done').length}
        total={data.goals.length}
      />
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
      <section className="stats-grid" aria-label="Planın icmalı">
        <article className="stat-card">
          <div className="stat-top"><span>Məqsəd balları</span><span className="stat-icon sage-icon"><Target size={17} /></span></div>
          <div className="stat-number">{totalGoalPoints}<small> bal</small></div>
          <div className="stat-foot">illik hədəf çəkisi</div>
        </article>
        <article className="stat-card">
          <div className="stat-top"><span>Aktiv məqsədlər</span><span className="stat-icon clay-icon"><Compass size={17} /></span></div>
          <div className="stat-number">{data.goals.length}<small> məqsəd</small></div>
          <div className="stat-foot">{data.pillars.length} həyat istiqaməti</div>
        </article>
        <article className="stat-card">
          <div className="stat-top"><span>Bu gün tamamlanan</span><span className="stat-icon gold-icon"><Check size={17} /></span></div>
          <div className="stat-number">{completedTasks}<small> / {dailyTasks.length}</small></div>
          <div className="stat-foot">kiçik addımlar da sayılır</div>
        </article>
      </section>

      <section className="today-grid">
        <article className="panel tasks-panel">
          <div className="panel-heading">
            <div><p className="eyebrow">GÜNÜN AXARIŞI</p><h2>Tapşırıqlar</h2></div>
            <span className="date-chip"><CalendarDays size={14} /> GÜNÜN PLANI</span>
          </div>
          <p className="panel-intro">Vacib olanı seç, qalanını öz ritmində tamamla.</p>
          <div className="focus-list">
            {prioritizedTasks.length ? prioritizedTasks.map((task) => (
              <article className={`daily-task-row${task.done ? ' completed' : ''}`} key={task.id}>
                <label className="daily-task-check">
                  <input
                    type="checkbox"
                    checked={task.done}
                    onChange={(event) => onSetTaskProgress(task.id, event.target.checked ? 100 : 0)}
                    aria-label={`${task.title} tapşırığını ${task.done ? 'tamamlanmayıb' : 'tamamlanıb'} kimi qeyd et`}
                  />
                  <span aria-hidden="true"><Check size={13} /></span>
                </label>
                <span className="daily-task-title">{task.title}</span>
                <span className="daily-task-priority">P{task.priority}</span>
              </article>
            )) : (
              <div className="empty-state compact-empty">
                <CheckCircle2 size={24} />
                <h2>Bu gün üçün tapşırıq yoxdur</h2>
                <p>Kiçik bir addım əlavə et və gününə rahatlıqla başla.</p>
                <button className="text-link" onClick={onCreateGoal}><Plus size={15} /> Tapşırıq və ya məqsəd yarat</button>
              </div>
            )}
          </div>
          <div className="soft-divider" />
          <div className="gentle-reminder"><span>☀</span><p><strong>Kiçik xatırlatma</strong> — fasilə də planın bir hissəsidir.</p></div>
        </article>
        <article className="panel goals-panel">
          <div className="panel-heading">
            <div><p className="eyebrow">ÇƏKİLİ PRIORİTETLƏR</p><h2>Məqsədlər</h2></div>
            <button className="icon-link" onClick={onNavigateToPillars} aria-label="İstiqamətləri idarə et"><MoreHorizontal size={20} /></button>
          </div>
          <div className="focus-list">
            {prioritizedGoals.length ? prioritizedGoals.map((goal) => {
              const pillar = data.pillars.find((item) => item.id === goal.pillarId)
              return (
                <article className={`focus-item goal-row ${pillar?.color ?? 'sage'}`} key={goal.id}>
                  <div className="focus-item-heading">
                    <div className="goal-row-title">
                      <div className="goal-row-meta">
                        <span className={`pillar-badge ${pillar?.color ?? 'sage'}`}>{pillar?.name ?? 'İstiqamət göstərilməyib'}</span>
                        <span className="goal-weight-pill">{goal.weight} bal</span>
                      </div>
                      <h3>{goal.title}</h3>
                    </div>
                    <div className="item-actions">
                      <button className="icon-link" onClick={() => onEditGoal(goal)} aria-label={`${goal.title} məqsədini redaktə et`}><Pencil size={14} /></button>
                      <button className="icon-link danger-link" onClick={() => onDeleteGoal(goal.id)} aria-label={`${goal.title} məqsədini sil`}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <p className="focus-description">{goal.description}</p>
                  <ProgressControls
                    label={goal.title}
                    status={goal.status}
                    progress={goal.progress}
                    onCycle={() => onCycleGoalStatus(goal.id)}
                    onProgress={(progress) => onSetGoalProgress(goal.id, progress)}
                  />
                </article>
              )
            }) : (
              <div className="empty-state compact-empty">
                <Target size={24} />
                <h2>Hələlik məqsəd yoxdur</h2>
                <p>Yeni məqsəd əlavə edərək irəliləyişini izləməyə başla.</p>
                <button className="text-link" onClick={onCreateGoal}><Plus size={15} /> Yeni məqsəd</button>
              </div>
            )}
          </div>
          <button className="panel-footer-link" onClick={() => onNavigate('annual')}>İllik plana keç <ChevronRight size={15} /></button>
        </article>
      </section>
    </>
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
          <small>Gündəlik tapşırıqların prioritetinə görə çəkili hesablanır.</small>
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
  onSelectQuarter,
  onCycleGoalStatus,
  onEditGoal,
  onDeleteGoal,
  onSetGoalProgress,
  periodWeights,
  onSetPeriodWeight,
  onAddExistingGoal,
  onBalancePeriod,
  onAddGoal,
}: {
  goals: Goal[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateQuarterlyMetrics>
  selectedQuarter: number
  onSelectQuarter: (quarter: number) => void
  onCycleGoalStatus: (goalId: string) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
  periodWeights: PeriodWeightMap
  onSetPeriodWeight: (quarter: number, goalId: string, weight: number) => void
  onAddExistingGoal: (quarter: number, goalId: string) => void
  onBalancePeriod: (quarter: number, goals: Goal[]) => void
  onAddGoal: (quarter: number) => void
}) {
  const quarters = [
    { name: 'Yeni başlanğıclar', months: 'Yan–Mar', tone: 'q1' },
    { name: 'Təməl qurmaq', months: 'Apr–İyn', tone: 'q2' },
    { name: 'Böyümək və kəşf', months: 'İyl–Sen', tone: 'q3' },
    { name: 'Yekunlaşdırmaq', months: 'Okt–Dek', tone: 'q4' },
  ]
  const selectedMetric = metrics[selectedQuarter - 1]
  const weightsForQuarter = periodWeights[String(selectedQuarter)] ?? {}
  const quarterGoals = goals
    .filter((goal) => goal.quarter === selectedQuarter || Object.prototype.hasOwnProperty.call(weightsForQuarter, goal.id))
    .sort((first, second) => {
      const firstWeight = weightsForQuarter[first.id] ?? clampPeriodWeight(first.weight)
      const secondWeight = weightsForQuarter[second.id] ?? clampPeriodWeight(second.weight)
      return secondWeight - firstWeight
    })
  const totalPeriodWeight = quarterGoals.reduce((total, goal) => total + (weightsForQuarter[goal.id] ?? clampPeriodWeight(goal.weight)), 0)
  const availableGoals = goals.filter((goal) => !quarterGoals.some((periodGoal) => periodGoal.id === goal.id))
  return (
    <>
      <PageHeading eyebrow="2027 · İLİN RİTMİ" title="Rüblük plan" subtitle="Rüb seç, hədəflərinə və irəliləyişinə birlikdə bax." />
      <div className="period-master-detail quarterly-master-detail">
        <aside className="period-rail" aria-label="Rüb seçimi">
          <div className="period-rail-heading"><strong>2027</strong><span>Rüblər</span></div>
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
        <div className="period-weight-toolbar">
          <span>Seçilmiş rübün çəkisi: <strong>{totalPeriodWeight}%</strong></span>
          <button className="balance-button" onClick={() => onBalancePeriod(selectedQuarter, quarterGoals)} disabled={!quarterGoals.length || Math.abs(totalPeriodWeight - 100) < 0.001}>
            <SlidersHorizontal size={14} /> 100%-ə balanslaşdır
          </button>
        </div>
        {quarterGoals.length ? (
          <div className="period-goal-list">
            {quarterGoals.map((goal) => (
              <PeriodGoalCard
                key={goal.id}
                goal={goal}
                pillar={pillars.find((pillar) => pillar.id === goal.pillarId)}
                periodWeight={weightsForQuarter[goal.id] ?? clampPeriodWeight(goal.weight)}
                periodLabel="rüb"
                onSetPeriodWeight={(weight) => onSetPeriodWeight(selectedQuarter, goal.id, weight)}
                onSetProgress={(progress) => onSetGoalProgress(goal.id, progress)}
                onCycleStatus={() => onCycleGoalStatus(goal.id)}
                onEdit={() => onEditGoal(goal)}
                onDelete={() => onDeleteGoal(goal.id)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state period-empty"><Target size={25} /><h2>Bu rübdə məqsəd yoxdur</h2><p>Mövcud məqsədi bu rübə əlavə et və ya yenisini yarat.</p></div>
        )}
        <PeriodGoalPicker goals={availableGoals} onAdd={(goalId) => onAddExistingGoal(selectedQuarter, goalId)} />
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
  onAddGoal,
  onCycleGoalStatus,
  onEditGoal,
  onDeleteGoal,
  onSetGoalProgress,
  periodWeights,
  onSetPeriodWeight,
  onAddExistingGoal,
  onBalancePeriod,
}: {
  goals: Goal[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateMonthlyMetrics>
  onAddGoal: (month: number) => void
  onCycleGoalStatus: (goalId: string) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
  periodWeights: PeriodWeightMap
  onSetPeriodWeight: (month: number, goalId: string, weight: number) => void
  onAddExistingGoal: (month: number, goalId: string) => void
  onBalancePeriod: (month: number, goals: Goal[]) => void
}) {
  const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr']
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date()
    return now.getFullYear() === 2027 ? now.getMonth() + 1 : 1
  })
  const selectedMetric = metrics[selectedMonth - 1]
  const weightsForMonth = periodWeights[String(selectedMonth)] ?? {}
  const monthGoals = goals.filter((goal) =>
    goal.month === selectedMonth || Object.prototype.hasOwnProperty.call(weightsForMonth, goal.id))
    .sort((first, second) =>
      (weightsForMonth[second.id] ?? clampPeriodWeight(second.weight))
      - (weightsForMonth[first.id] ?? clampPeriodWeight(first.weight)))
  const totalPeriodWeight = monthGoals.reduce((total, goal) => total + (weightsForMonth[goal.id] ?? clampPeriodWeight(goal.weight)), 0)
  const availableGoals = goals.filter((goal) => !monthGoals.some((periodGoal) => periodGoal.id === goal.id))
  const groups = pillars
    .map((pillar) => ({
      pillar,
      goals: monthGoals.filter((goal) => goal.pillarId === pillar.id),
    }))
    .filter((group) => group.goals.length)
  return (
    <>
      <PageHeading eyebrow="AY-AY · ADDIM-ADDIM" title="Aylıq plan" subtitle="Ay seç, məqsədlərini istiqamətlər üzrə nəzərdən keçir.">
        <button className="primary-button" onClick={() => onAddGoal(selectedMonth)}><Plus size={16} /> Yeni məqsəd</button>
      </PageHeading>
      <div className="period-master-detail monthly-master-detail">
        <aside className="period-rail" aria-label="Ay seçimi">
          <div className="period-rail-heading"><strong>2027</strong><span>Aylar</span></div>
          <div className="period-rail-list">
            {months.map((month, index) => {
              const metric = metrics[index]
              return (
                <button
                  key={month}
                  className={`period-rail-item${selectedMonth === index + 1 ? ' selected' : ''}`}
                  onClick={() => setSelectedMonth(index + 1)}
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
            onClick={() => setSelectedMonth(index + 1)}
          >
            <span>{String(index + 1).padStart(2, '0')}</span>{month}
          </button>
        ))}
      </section>
      <section className="month-summary">
        <article><span>Hədəf balları</span><strong>{selectedMetric.targetPoints}</strong><small>bu ay üçün</small></article>
        <article><span>Tamamlanan ballar</span><strong>{selectedMetric.completedPoints}</strong><small>çəkili irəliləyiş</small></article>
        <article><span>Tamamlanma</span><strong>{selectedMetric.completion}<small>%</small></strong><span className="summary-track"><span style={{ width: `${selectedMetric.completion}%` }} /></span></article>
      </section>
      <section className="month-goals-section">
        <div className="period-heading month-period-heading">
          <div><p className="eyebrow">2027 · {String(selectedMonth).padStart(2, '0')}</p><h2>{months[selectedMonth - 1]}</h2></div>
          <span className="month-goal-count">{monthGoals.length} məqsəd</span>
        </div>
        <div className="period-weight-toolbar">
          <span>Seçilmiş ayın çəkisi: <strong>{totalPeriodWeight}%</strong></span>
          <button className="balance-button" onClick={() => onBalancePeriod(selectedMonth, monthGoals)} disabled={!monthGoals.length || Math.abs(totalPeriodWeight - 100) < 0.001}>
            <SlidersHorizontal size={14} /> 100%-ə balanslaşdır
          </button>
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
                    <span>{pillarGoals.reduce((total, goal) => total + (weightsForMonth[goal.id] ?? clampPeriodWeight(goal.weight)), 0)}%</span>
                  </div>
                  <div className="period-goal-list">
                    {pillarGoals.map((goal) => (
                      <PeriodGoalCard
                        key={goal.id}
                        goal={goal}
                        pillar={pillar}
                        periodWeight={weightsForMonth[goal.id] ?? clampPeriodWeight(goal.weight)}
                        periodLabel="ay"
                        onSetPeriodWeight={(weight) => onSetPeriodWeight(selectedMonth, goal.id, weight)}
                        onSetProgress={(progress) => onSetGoalProgress(goal.id, progress)}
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
        <PeriodGoalPicker goals={availableGoals} onAdd={(goalId) => onAddExistingGoal(selectedMonth, goalId)} />
      </section>
      <div className="quiet-note"><CalendarDays size={16} /><span>Ayın sonunda özünə sual ver: nələr yaxşı alındı?</span></div>
        </div>
      </div>
    </>
  )
}

function PeriodGoalCard({ goal, pillar, onCycleStatus, onEdit, onDelete, periodWeight, periodLabel, onSetPeriodWeight, onSetProgress }: {
  goal: Goal
  pillar: Pillar | undefined
  onCycleStatus: () => void
  onEdit: () => void
  onDelete: () => void
  periodWeight?: number
  periodLabel?: string
  onSetPeriodWeight?: (weight: number) => void
  onSetProgress?: (progress: number) => void
}) {
  return (
    <article className={`period-goal-card ${pillar?.color ?? 'sage'}`}>
      <div className="period-goal-top">
        <div>
          <span className={`pillar-badge ${pillar?.color ?? 'sage'}`}>{pillar?.name ?? 'İstiqamət göstərilməyib'}</span>
          <span className="period-goal-points">{periodWeight === undefined ? `${goal.weight} bal` : `${periodWeight}% · ${periodLabel}`}</span>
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
        <div className="period-goal-progress"><strong>{goal.progress}%</strong><div role="progressbar" aria-label={`${goal.title} irəliləyişi`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={goal.progress}><span style={{ width: `${goal.progress}%` }} /></div>
          {onSetProgress && <input aria-label={`${goal.title} irəliləyişi`} type="range" min="0" max="100" value={goal.progress} onChange={(event) => onSetProgress(Number(event.target.value))} />}
        </div>
      </div>
      {periodWeight !== undefined && onSetPeriodWeight && (
        <label className="period-weight-control">
          <span>{periodLabel === 'ay' ? 'Bu ayın çəkisi' : 'Bu rübün çəkisi'} <strong>{periodWeight}%</strong></span>
          <input aria-label={`${goal.title} üçün ${periodLabel} çəkisi`} type="range" min="0" max="100" step="1" value={periodWeight} onChange={(event) => onSetPeriodWeight(Number(event.target.value))} />
        </label>
      )}
    </article>
  )
}

function PeriodGoalPicker({ goals, onAdd }: { goals: Goal[]; onAdd: (goalId: string) => void }) {
  const [selectedGoalId, setSelectedGoalId] = useState('')
  const goalId = goals.some((goal) => goal.id === selectedGoalId) ? selectedGoalId : goals[0]?.id ?? ''
  return (
    <div className="period-goal-picker">
      <label>
        <span>Mövcud məqsədi dövrə əlavə et</span>
        <select value={goalId} onChange={(event) => setSelectedGoalId(event.target.value)} disabled={!goals.length}>
          {goals.length ? goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>) : <option value="">Əlavə ediləcək məqsəd yoxdur</option>}
        </select>
      </label>
      <button className="quiet-button" disabled={!goalId} onClick={() => onAdd(goalId)}><Plus size={14} /> Dövrə əlavə et</button>
    </div>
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
  tasks,
  pillars,
  metrics,
  selectedWeek,
  onSelectWeek,
  onSetGoalProgress,
  onEditGoal,
  onDeleteGoal,
  onCreateGoal,
  onCreateTask,
  onEditTask,
  onSetTaskProgress,
  onDeleteTask,
}: {
  goals: Goal[]
  tasks: PlannerTask[]
  pillars: Pillar[]
  metrics: ReturnType<typeof calculateWeeklyMetrics>
  selectedWeek: number
  onSelectWeek: (week: number) => void
  onSetGoalProgress: (goalId: string, progress: number) => void
  onEditGoal: (goal: Goal) => void
  onDeleteGoal: (goalId: string) => void
  onCreateGoal: (month: number) => void
  onCreateTask: (week: number) => void
  onEditTask: (task: PlannerTask, week: number) => void
  onSetTaskProgress: (taskId: string, progress: number) => void
  onDeleteTask: (taskId: string) => void
}) {
  const selectedWeekRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selectedWeekRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedWeek])
  const selectedMetrics = metrics.find((week) => week.week === selectedWeek) ?? metrics[0]
  const weeklyGoals = goals
    .filter((goal) => selectedMetrics.goalIds.includes(goal.id))
    .sort((first, second) => second.weight - first.weight)
  const weekGoalPoints = new Map(selectedMetrics.goalWeights.map(({ id, weight }) => [id, weight]))
  const selectedMonth = Number(selectedMetrics.startDate.slice(5, 7))
  const weeklyTasks = tasks.filter((task) => task.week === selectedWeek).sort((first, second) => second.priority - first.priority)

  return (
    <>
      <PageHeading eyebrow="HƏFTƏLİK PLAN" title="Davamlılıq intizamdan önəmlidir." subtitle="Həftəni seç, məqsədlərini kiçik addımlarla irəli apar.">
        <button className="primary-button" onClick={() => onCreateTask(selectedWeek)}><Plus size={15} /> Həftəlik tapşırıq</button>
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
        <button className="quiet-button" onClick={() => onCreateTask(selectedWeek)}><Plus size={14} /> Tapşırıq əlavə et</button>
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
          <span>Tapşırıqlar</span>
          <strong>{weeklyTasks.filter((task) => task.done).length}<small> / {weeklyTasks.length}</small></strong>
        </article>
      </section>

      <section className="panel weekly-goals-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">HƏFTƏNİN İRƏLİLƏYİŞİ</p>
            <h2>Həftəlik məqsədlər</h2>
            <p className="panel-intro">Dəyişikliklər planında avtomatik yadda saxlanılır.</p>
          </div>
          <span className="week-count">{weeklyGoals.filter((goal) => goal.progress === 100).length}<small> / {weeklyGoals.length} tamamlandı</small></span>
        </div>
        {weeklyGoals.length ? (
          <div className="weekly-goal-list">
            {weeklyGoals.map((goal) => {
              const pillar = pillars.find((item) => item.id === goal.pillarId)
              const checked = goal.progress === 100
              const weekPoints = weekGoalPoints.get(goal.id) ?? 0
              return (
                <article className={`weekly-goal-card ${pillar?.color ?? 'sage'}${checked ? ' completed' : ''}`} key={goal.id}>
                  <div className="weekly-goal-main">
                    <label className="weekly-goal-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => onSetGoalProgress(goal.id, event.target.checked ? 100 : 0)}
                        aria-label={`${goal.title} məqsədini ${checked ? 'tamamlanmayıb' : 'tamamlanıb'} kimi qeyd et`}
                      />
                      <span className="weekly-checkmark" aria-hidden="true"><Check size={13} /></span>
                    </label>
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
                    </div>
                  </div>
                  <div className="weekly-goal-progress">
                    <label htmlFor={`weekly-progress-${goal.id}`}>Məqsədin irəliləyişi <strong>{goal.progress}%</strong></label>
                    <input
                      id={`weekly-progress-${goal.id}`}
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={goal.progress}
                      onChange={(event) => onSetGoalProgress(goal.id, Number(event.target.value))}
                    />
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="empty-state weekly-empty">
            <CalendarDays size={25} />
            <h2>Bu həftəyə məqsəd təyin edilməyib</h2>
            <p>Bu həftənin başladığı aya məqsəd əlavə edib planını qura bilərsən.</p>
            <button className="primary-button" onClick={() => onCreateGoal(selectedMonth)}><Plus size={15} /> Bu həftəyə məqsəd əlavə et</button>
          </div>
        )}
      </section>
      <section className="panel weekly-tasks-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">HƏFTƏLİK İNTİZAM</p><h2>Tapşırıqlar</h2></div>
          <button className="quiet-button" onClick={() => onCreateTask(selectedWeek)}><Plus size={14} /> Tapşırıq əlavə et</button>
        </div>
        {weeklyTasks.length ? (
          <div className="weekly-task-list">
            {weeklyTasks.map((task) => (
              <article className={`weekly-task-row${task.done ? ' completed' : ''}`} key={task.id}>
                <label className="daily-task-check">
                  <input
                    type="checkbox"
                    checked={task.done}
                    onChange={(event) => onSetTaskProgress(task.id, event.target.checked ? 100 : 0)}
                    aria-label={`${task.title} tapşırığını ${task.done ? 'tamamlanmayıb' : 'tamamlanıb'} kimi qeyd et`}
                  />
                  <span aria-hidden="true"><Check size={13} /></span>
                </label>
                <div className="weekly-task-copy"><strong>{task.title}</strong>{task.description && <p>{task.description}</p>}</div>
                <span className="daily-task-priority">P{task.priority}</span>
                <StatusToggle status={task.status} onCycle={() => onSetTaskProgress(task.id, getProgressForStatus(getNextStatus(task.status), task.progress))} />
                <label className="weekly-task-progress">
                  <span>{task.progress}%</span>
                  <input aria-label={`${task.title} irəliləyişi`} type="range" min="0" max="100" value={task.progress} onChange={(event) => onSetTaskProgress(task.id, Number(event.target.value))} />
                </label>
                <div className="item-actions">
                  <button className="icon-link" onClick={() => onEditTask(task, selectedWeek)} aria-label={`${task.title} tapşırığını redaktə et`}><Pencil size={13} /></button>
                  <button className="icon-link danger-link" onClick={() => onDeleteTask(task.id)} aria-label={`${task.title} tapşırığını sil`}><Trash2 size={13} /></button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state weekly-empty"><CheckCircle2 size={24} /><h2>Bu həftə üçün tapşırıq yoxdur</h2><p>Həftəyə uyğun kiçik addımlar əlavə edə bilərsən.</p><button className="quiet-button" onClick={() => onCreateTask(selectedWeek)}><Plus size={14} /> Tapşırıq əlavə et</button></div>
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

function WeeklyTaskModal({ task, week, onClose, onSave }: {
  task: PlannerTask | null
  week: number
  onClose: () => void
  onSave: (task: PlannerTask) => void
}) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [priority, setPriority] = useState(task?.priority ?? 2)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) return
    onSave({
      id: task?.id ?? createId(),
      title: cleanTitle,
      description: description.trim(),
      priority,
      week,
      done: task?.done ?? false,
      status: task?.status ?? 'todo',
      progress: task?.progress ?? 0,
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="weekly-task-title">
        <div className="modal-heading">
          <div><p className="eyebrow">HƏFTƏ {week} · 2027</p><h2 id="weekly-task-title">{task ? 'Tapşırığı redaktə et' : 'Həftəlik tapşırıq'}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Pəncərəni bağla"><X size={18} /></button>
        </div>
        <form className="planner-form" onSubmit={submit}>
          <label className="form-field"><span>Tapşırığın adı</span><input autoFocus required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Həftə üçün kiçik addım" /></label>
          <label className="form-field"><span>Açıqlama</span><textarea rows={2} maxLength={400} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Əlavə qeydlər" /></label>
          <label className="form-field"><span>Prioritet</span><select value={priority} onChange={(event) => setPriority(Number(event.target.value))}><option value={3}>Yüksək</option><option value={2}>Orta</option><option value={1}>Aşağı</option></select></label>
          <div className="modal-actions"><button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button><button type="submit" className="primary-button">Yadda saxla</button></div>
        </form>
      </section>
    </div>
  )
}

function TaskModal({
  pillars,
  goal,
  initialPillarId,
  initialMonth,
  allowTask,
  onClose,
  onSaveGoal,
  onSaveTask,
}: {
  pillars: Pillar[]
  goal: Goal | null
  initialPillarId: string | null
  initialMonth: number | null
  allowTask: boolean
  onClose: () => void
  onSaveGoal: (goal: Goal) => void
  onSaveTask: (task: PlannerTask) => void
}) {
  const [kind, setKind] = useState<'goal' | 'task'>(pillars.length ? 'goal' : 'task')
  const [title, setTitle] = useState(goal?.title ?? '')
  const [description, setDescription] = useState(goal?.description ?? '')
  const [pillarId, setPillarId] = useState(goal?.pillarId ?? initialPillarId ?? pillars[0]?.id ?? '')
  const [quarter, setQuarter] = useState(goal?.quarter ?? Math.ceil((initialMonth ?? 1) / 3))
  const [month, setMonth] = useState(goal?.month ?? initialMonth ?? 1)
  const [weight, setWeight] = useState(goal?.weight ?? 5)
  const [status, setStatus] = useState<GoalStatus>(goal?.status ?? 'todo')
  const [progress, setProgress] = useState(goal?.progress ?? 0)
  const [priority, setPriority] = useState(2)
  const editing = Boolean(goal)
  const isTask = allowTask && !editing && kind === 'task'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) return
    if (isTask) {
      onSaveTask({
        id: createId(),
        title: cleanTitle,
        description: description.trim(),
        status: 'todo',
        progress: 0,
        done: false,
        priority,
      })
      return
    }
    if (!pillars.some((pillar) => pillar.id === pillarId)) return
    onSaveGoal({
      id: goal?.id ?? createId(),
      title: cleanTitle,
      description: description.trim(),
      pillarId,
      quarter,
      month,
      weight,
      status,
      progress,
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="task-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">PLANINA ƏLAVƏ ET</p><h2 id="task-modal-title">{editing ? 'Məqsədi redaktə et' : isTask ? 'Yeni tapşırıq' : 'Yeni məqsəd'}</h2></div>
          <button className="icon-link" onClick={onClose} aria-label="Pəncərəni bağla"><X size={18} /></button>
        </div>
        {allowTask && !editing && (
          <div className="modal-type-switch" role="group" aria-label="Plan növü">
            <button type="button" className={kind === 'goal' ? 'selected' : ''} disabled={!pillars.length} onClick={() => setKind('goal')}>Məqsəd</button>
            <button type="button" className={kind === 'task' ? 'selected' : ''} onClick={() => setKind('task')}>Gündəlik tapşırıq</button>
          </div>
        )}
        <form className="planner-form" onSubmit={submit}>
          <label className="form-field">
            <span>{isTask ? 'Tapşırığın adı' : 'Məqsədin adı'}</span>
            <input autoFocus required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={isTask ? 'Məsələn, 20 dəqiqə oxu' : 'Məqsədini qısa yaz'} />
          </label>
          <label className="form-field">
            <span>Açıqlama</span>
            <textarea rows={2} maxLength={400} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Əlavə qeydlər" />
          </label>
          {isTask ? (
            <label className="form-field">
              <span>Prioritet</span>
              <select value={priority} onChange={(event) => setPriority(Number(event.target.value))}>
                <option value={3}>Yüksək</option>
                <option value={2}>Orta</option>
                <option value={1}>Aşağı</option>
              </select>
            </label>
          ) : (
            <>
              <label className="form-field">
                <span>İstiqamət</span>
                <select required value={pillarId} onChange={(event) => setPillarId(event.target.value)}>
                  {pillars.map((pillar) => <option value={pillar.id} key={pillar.id}>{pillar.name}</option>)}
                </select>
              </label>
              <div className="form-grid">
                <label className="form-field">
                  <span>Rüb</span>
                  <select value={quarter} onChange={(event) => {
                    const nextQuarter = Number(event.target.value)
                    setQuarter(nextQuarter)
                    if (Math.ceil(month / 3) !== nextQuarter) setMonth((nextQuarter - 1) * 3 + 1)
                  }}>
                    {[1, 2, 3, 4].map((value) => <option value={value} key={value}>Q{value}</option>)}
                  </select>
                </label>
                <label className="form-field">
                  <span>Ay</span>
                  <select value={month} onChange={(event) => {
                    const nextMonth = Number(event.target.value)
                    setMonth(nextMonth)
                    setQuarter(Math.ceil(nextMonth / 3))
                  }}>
                    {['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'].map((name, index) => <option value={index + 1} key={name}>{name}</option>)}
                  </select>
                </label>
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>Çəki / bal</span>
                  <input type="number" min="0" step="1" value={weight} onChange={(event) => setWeight(Number(event.target.value))} />
                </label>
                <label className="form-field">
                  <span>Status</span>
                  <select value={status} onChange={(event) => setStatus(event.target.value as GoalStatus)}>
                    <option value="todo">Gözləyir</option>
                    <option value="in_progress">Davam edir</option>
                    <option value="done">Tamamlandı</option>
                  </select>
                </label>
              </div>
              <label className="form-field">
                <span>İrəliləyiş · {progress}%</span>
                <input type="range" min="0" max="100" value={progress} onChange={(event) => setProgress(Number(event.target.value))} />
              </label>
            </>
          )}
          <div className="modal-actions">
            <button type="button" className="quiet-button" onClick={onClose}>Ləğv et</button>
            <button type="submit" className="primary-button" disabled={!isTask && !pillars.length}>Yadda saxla</button>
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
