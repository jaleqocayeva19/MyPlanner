import type { SupabaseClient } from '@supabase/supabase-js'

export const MEMORY_STORAGE_KEY = 'roadmap_2027_ai_memory_v1'

export type CloudPillar = {
  id: string
  name: string
  description: string
  weight: number
  color: string
  icon: string
}

export type CloudGoal = {
  id: string
  title: string
  description: string
  pillarId: string
  quarter: number
  month: number
  weight: number
  status: 'todo' | 'in_progress' | 'done'
  progress: number
  bal?: number
  durationMinutes?: number
  startDate?: string
  endDate?: string
  recurrence?: 'daily' | 'weekdays' | 'custom_days' | 'once'
  customDays?: number[]
  completedDates?: string[]
  overrides?: Record<string, { bal?: number; durationMinutes?: number; notes?: string }>
}

export type CloudPlannerTask = {
  id: string
  title: string
  description: string
  done: boolean
  status: 'todo' | 'in_progress' | 'done'
  progress: number
  priority: number
  week?: number
}

export type CloudPlannerData = {
  pillars: CloudPillar[]
  goals: CloudGoal[]
  tasks: CloudPlannerTask[]
  periodWeights: {
    months: Record<string, Record<string, number>>
    quarters: Record<string, Record<string, number>>
  }
  dailyLogs?: Record<string, { earnedPoints: number; focusedMinutes?: Record<string, number> }>
  dailyHistory?: Record<string, number>
  dailyTarget?: number
  timerSessions?: { id: string; goalId: string; date: string; seconds: number; completedAt: number }[]
  activeTimer?: { id: string; goalId: string; date: string; durationMinutes: number; elapsedSeconds: number; startedAt: number | null } | null
  streakThreshold?: 80 | 100
  unlockedBadges?: number[]
  theme?: string
  plannerState?: Record<string, unknown>
}

type CloudMemory = {
  id: string
  category: 'goals' | 'projects' | 'decisions' | 'ideas' | 'preferences'
  content: string
  createdAt: string
  updatedAt: string
}

type IdMap = Record<'pillars' | 'goals' | 'tasks' | 'memories', Record<string, string>>

type CloudRecord = Record<string, unknown> & { id: string; user_id: string }

function mappingKey(userId: string) {
  return `roadmap_2027_cloud_ids_${userId}`
}

export function migrationKey(userId: string) {
  return `roadmap_2027_cloud_migrated_${userId}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readMemories(): CloudMemory[] {
  const raw = localStorage.getItem(MEMORY_STORAGE_KEY)
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  const categories = ['goals', 'projects', 'decisions', 'ideas', 'preferences']
  if (!Array.isArray(parsed) || !parsed.every((item) => isRecord(item)
    && typeof item.id === 'string'
    && categories.includes(String(item.category))
    && typeof item.content === 'string'
    && typeof item.createdAt === 'string'
    && typeof item.updatedAt === 'string')) {
    throw new Error('Yaddaş məlumatlarının quruluşu düzgün deyil; sinxronizasiya dayandırıldı.')
  }
  return parsed as CloudMemory[]
}

function readIdMap(userId: string): IdMap {
  const raw = localStorage.getItem(mappingKey(userId))
  if (raw === null) {
    return { pillars: {}, goals: {}, tasks: {}, memories: {} }
  }
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed)) throw new Error('Bulud ID xəritəsi oxunmadı.')

  const result: IdMap = { pillars: {}, goals: {}, tasks: {}, memories: {} }
  for (const kind of Object.keys(result) as (keyof IdMap)[]) {
    const entries = parsed[kind]
    if (entries === undefined) continue
    if (!isRecord(entries) || !Object.values(entries).every((id) =>
      typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
      throw new Error('Bulud ID xəritəsinin formatı düzgün deyil.')
    }
    result[kind] = entries as Record<string, string>
  }
  return result
}

export function ensureLocalTaskIdForCloudId(userId: string, cloudId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cloudId)) {
    throw new Error('Təsdiqlənmiş tapşırığın bulud ID-si yanlışdır.')
  }

  const ids = readIdMap(userId)
  const existing = Object.entries(ids.tasks).find(([, id]) => id === cloudId)
  if (existing) return existing[0]

  const localId = `agent-task-${cloudId}`
  ids.tasks[localId] = cloudId
  localStorage.setItem(mappingKey(userId), JSON.stringify(ids))
  return localId
}

function requireResult<T extends { error: { message: string } | null }>(result: T, operation: string) {
  if (result.error) throw new Error(`${operation}: ${result.error.message}`)
}

function asCloudRecords<T extends { id: string; user_id: string }>(
  rows: T[],
): CloudRecord[] {
  return rows as CloudRecord[]
}

function makeRows(
  userId: string,
  data: CloudPlannerData,
  memories: CloudMemory[],
  ids: IdMap,
): Record<'pillars' | 'tasks' | 'memories', CloudRecord[]> {
  const cloudId = (kind: keyof IdMap, localId: string) => ids[kind][localId]
  const pillars = data.pillars.map((pillar) => ({
    id: cloudId('pillars', pillar.id),
    user_id: userId,
    name: pillar.name,
    description: pillar.description,
    weight: pillar.weight,
    color: pillar.color,
    icon: pillar.icon,
  }))
  const goals = data.goals.map((goal) => ({
    id: cloudId('goals', goal.id),
    user_id: userId,
    title: goal.title,
    description: goal.description,
    pillar_id: cloudId('pillars', goal.pillarId) ?? null,
    quarter: goal.quarter,
    month: goal.month,
    week: null,
    weight: goal.bal ?? goal.weight,
    status: goal.status,
    progress: goal.progress,
    period_weights: {
      months: Object.fromEntries(Object.entries(data.periodWeights.months)
        .flatMap(([period, weights]) => weights[goal.id] === undefined ? [] : [[period, weights[goal.id]]])),
      quarters: Object.fromEntries(Object.entries(data.periodWeights.quarters)
        .flatMap(([period, weights]) => weights[goal.id] === undefined ? [] : [[period, weights[goal.id]]])),
    },
    metadata: {
      kind: 'goal',
      recurrence: goal.recurrence ?? 'once',
      bal: goal.bal ?? goal.weight,
      durationMinutes: goal.durationMinutes ?? 30,
      startDate: goal.startDate ?? null,
      endDate: goal.endDate ?? null,
      customDays: goal.customDays ?? [],
      completedDates: goal.completedDates ?? [],
      overrides: goal.overrides ?? {},
    },
  }))
  const tasks = data.tasks.map((task) => ({
    id: cloudId('tasks', task.id),
    user_id: userId,
    title: task.title,
    description: task.description,
    pillar_id: null,
    quarter: null,
    month: null,
    week: task.week ?? null,
    weight: 0,
    status: task.status,
    progress: task.progress,
    period_weights: {},
    metadata: { kind: 'daily_task', done: task.done, priority: task.priority },
  }))
  const memoryRows = memories.map((memory) => ({
    id: cloudId('memories', memory.id),
    user_id: userId,
    category: memory.category,
    content: memory.content,
    source: 'local',
    status: 'active',
    created_at: memory.createdAt,
    updated_at: memory.updatedAt,
  }))

  return {
    pillars: asCloudRecords(pillars),
    tasks: asCloudRecords([...goals, ...tasks]),
    memories: asCloudRecords(memoryRows),
  }
}

async function uploadSnapshot(
  client: SupabaseClient,
  userId: string,
  data: CloudPlannerData,
  memories: CloudMemory[],
  allowOverwrite: boolean,
): Promise<void> {
  const ids = readIdMap(userId)
  for (const goal of data.goals) {
    if (!ids.goals[goal.id] && ids.tasks[goal.id]) ids.goals[goal.id] = ids.tasks[goal.id]
    delete ids.tasks[goal.id]
  }
  const existingIds: IdMap = structuredClone(ids)
  const localIds = {
    pillars: new Set(data.pillars.map((item) => item.id)),
    goals: new Set(data.goals.map((item) => item.id)),
    tasks: new Set(data.tasks.map((item) => item.id)),
    memories: new Set(memories.map((item) => item.id)),
  }

  for (const kind of Object.keys(ids) as (keyof IdMap)[]) {
    const liveIds = localIds[kind]
    for (const localId of liveIds) {
      if (!ids[kind][localId]) ids[kind][localId] = crypto.randomUUID()
    }
  }
  localStorage.setItem(mappingKey(userId), JSON.stringify(ids))

  const settingsResult = await client.from('user_settings')
    .select('planner_state')
    .eq('user_id', userId)
    .maybeSingle()
  requireResult(settingsResult, 'Planlama vəziyyəti oxuna bilmədi')
  const savedState = settingsResult.data?.planner_state
  const hasSavedState = isRecord(savedState) && Object.keys(savedState).length > 0
  if (allowOverwrite || !hasSavedState) {
    const stateResult = await client.from('user_settings').upsert({
      user_id: userId,
      planner_state: data.plannerState ?? {},
    }, { onConflict: 'user_id' })
    requireResult(stateResult, 'Planlama vəziyyəti buluda yazıla bilmədi')
  }

  const rows = makeRows(userId, data, memories, ids)
  const taskKind = (row: CloudRecord, kind: string) =>
    isRecord(row.metadata) && row.metadata.kind === kind
  const tables: { kind: keyof IdMap; table: string; rows: CloudRecord[] }[] = [
    { kind: 'pillars', table: 'pillars', rows: rows.pillars },
    { kind: 'goals', table: 'tasks', rows: rows.tasks.filter((row) => taskKind(row, 'goal')) },
    { kind: 'tasks', table: 'tasks', rows: rows.tasks.filter((row) => taskKind(row, 'daily_task')) },
    { kind: 'memories', table: 'memories', rows: rows.memories },
  ]

  for (const { kind, table, rows: tableRows } of tables) {
    const newlyMapped = Object.entries(ids[kind])
      .filter(([localId]) => !existingIds[kind][localId])
      .map(([, id]) => id)
    if (newlyMapped.length) {
      const collisionResult = await client.from(table).select('id').eq('user_id', userId).in('id', newlyMapped)
      requireResult(collisionResult, 'Bulud qeydləri yoxlanıla bilmədi')
      if (collisionResult.data?.length) {
        throw new Error('Bulud ID-si ilə toqquşma aşkarlandı; məlumatların üzərinə yazılmaması üçün köçürmə dayandırıldı.')
      }
    }
    if (tableRows.length) {
      const result = await client.from(table).upsert(tableRows, {
        onConflict: 'id',
        ignoreDuplicates: !allowOverwrite,
      })
      requireResult(result, 'Məlumatlar buluda yazıla bilmədi')
    }
  }

  if (!allowOverwrite) return

  for (const { kind, table } of [...tables].reverse()) {
    const staleLocalIds = Object.keys(ids[kind]).filter((localId) => !localIds[kind].has(localId))
    const staleCloudIds = staleLocalIds.map((localId) => ids[kind][localId])
    if (staleCloudIds.length) {
      const result = await client.from(table).delete().eq('user_id', userId).in('id', staleCloudIds)
      requireResult(result, 'Silinmiş yerli qeydlər buluddan silinə bilmədi')
      for (const localId of staleLocalIds) delete ids[kind][localId]
    }
  }
  localStorage.setItem(mappingKey(userId), JSON.stringify(ids))
}

export async function migrateLocalData(
  client: SupabaseClient,
  userId: string,
  data: CloudPlannerData,
): Promise<{ pillars: number; tasks: number; memories: number }> {
  const memories = readMemories()
  await uploadSnapshot(client, userId, data, memories, false)
  localStorage.setItem(migrationKey(userId), 'true')
  return { pillars: data.pillars.length, tasks: data.goals.length + data.tasks.length, memories: memories.length }
}

export async function syncLocalData(
  client: SupabaseClient,
  userId: string,
  data: CloudPlannerData,
): Promise<void> {
  await uploadSnapshot(client, userId, data, readMemories(), true)
}

export async function countCloudData(client: SupabaseClient, userId: string) {
  const [pillars, tasks, memories] = await Promise.all([
    client.from('pillars').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    client.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    client.from('memories').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ])
  requireResult(pillars, 'İstiqamət məlumatları oxuna bilmədi')
  requireResult(tasks, 'Tapşırıq məlumatları oxuna bilmədi')
  requireResult(memories, 'Yaddaş məlumatları oxuna bilmədi')
  return {
    pillars: pillars.count ?? 0,
    tasks: tasks.count ?? 0,
    memories: memories.count ?? 0,
  }
}

export function hasLocalPlannerData(data: CloudPlannerData) {
  return data.pillars.length > 0 || data.goals.length > 0 || data.tasks.length > 0
}

export function plannerSyncSnapshot(data: CloudPlannerData): CloudPlannerData {
  return {
    pillars: data.pillars,
    goals: data.goals,
    tasks: data.tasks,
    periodWeights: data.periodWeights,
    plannerState: {
      version: 1,
      dailyLogs: data.dailyLogs ?? {},
      dailyHistory: data.dailyHistory ?? {},
      dailyTarget: data.dailyTarget ?? 50,
      timerSessions: data.timerSessions ?? [],
      activeTimer: data.activeTimer ?? null,
      streakThreshold: data.streakThreshold ?? 80,
      unlockedBadges: data.unlockedBadges ?? [],
      theme: data.theme ?? 'midnight',
    },
  }
}

export function getMigrationState(userId: string) {
  return localStorage.getItem(migrationKey(userId)) === 'true'
}
