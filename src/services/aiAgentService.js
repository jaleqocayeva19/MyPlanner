// @ts-check

import { supabase } from '../lib/supabase.js'

/**
 * @typedef {'goals' | 'projects' | 'decisions' | 'ideas' | 'preferences'} MemoryCategory
 * @typedef {{ role: 'user' | 'assistant', content: string }} AgentMessage
 * @typedef {{
 *   activeWeek: number,
 *   currentDate: string,
 *   heavyModelsBlocked: boolean,
 *   budgetRemainingAzn: number,
 *   readiness: number,
 *   todayTasks: { title: string, priority: number, done: boolean }[],
 *   openGoals: { title: string, status: string, progress: number }[],
 *   weekTasks: { title: string, done: boolean }[]
 * }} PlannerContext
 * @typedef {{
 *   summary: string,
 *   preview: string,
 *   risk: 'low' | 'medium' | 'high',
 *   actionType?: 'weekly_tasks' | 'external',
 *   week?: number
 * }} ApprovalProposal
 * @typedef {{
 *   reply: string,
 *   mode: 'mock' | 'api',
 *   notice?: string,
 *   memoryProposal?: { category: MemoryCategory, content: string },
 *   approvalProposal?: ApprovalProposal,
 *   costAzn?: number
 * }} AgentResponse
 */

const MEMORY_CATEGORIES = ['goals', 'projects', 'decisions', 'ideas', 'preferences']
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.trim()

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {string} message
 * @returns {{ category: MemoryCategory, content: string } | undefined}
 */
function proposeMemory(message) {
  const text = message.trim()
  const lower = text.toLocaleLowerCase('az')
  const explicit = /\b(yadda saxla|xatırla|unutma)\b/.test(lower)
  const personal = /^(mən|mənim|məndə|mənə|bizim)\b/i.test(text)
  if (!explicit && !personal) return undefined

  let category = /** @type {MemoryCategory} */ ('ideas')
  if (['məqsəd', 'hədəf', 'istəyirəm'].some((term) => lower.includes(term))) category = 'goals'
  else if (['layihə', 'project'].some((term) => lower.includes(term))) category = 'projects'
  else if (['qərar', 'seçdim', 'razılaşdım'].some((term) => lower.includes(term))) category = 'decisions'
  else if (['sevirəm', 'xoşlayıram', 'üstünlük', 'prefer'].some((term) => lower.includes(term))) category = 'preferences'

  const content = text
    .replace(/^(xahiş edirəm\s+)?(bunu\s+)?(yadda saxla|xatırla|unutma)\s*[:,-]?\s*/i, '')
    .trim()
  return content.length >= 4 ? { category, content } : undefined
}

/**
 * @param {string} message
 * @param {PlannerContext} context
 * @returns {AgentResponse}
 */
function mockResponse(message, context) {
  const lower = message.toLocaleLowerCase('az')
  const dailyTasks = Array.isArray(context.todayTasks) ? context.todayTasks : []
  const openGoals = Array.isArray(context.openGoals) ? context.openGoals : []
  const weekTasks = Array.isArray(context.weekTasks) ? context.weekTasks : []
  let reply = 'Lokal demo rejimindəyəm. Məqsədini və ya bu günə ayırdığın vaxtı yaz, növbəti addımı birlikdə dəqiqləşdirək.'
  /** @type {ApprovalProposal | undefined} */
  let approvalProposal

  if (lower.includes('bu günü planla')) {
    const planned = [...dailyTasks].sort((first, second) => second.priority - first.priority).slice(0, 3)
    reply = planned.length
      ? `Bu gün üçün qısa plan:\n${planned.map((task, index) => `${index + 1}. ${task.title}`).join('\n')}\n\nƏvvəl ən yüksək prioritetli addımdan başla, sonra qalan işləri enerjinə uyğun davam etdir.`
      : 'Bu gün üçün ayrıca tapşırıq görünmür. Bir əsas prioritet seç və onu 20 dəqiqəlik ilk addıma böl.'
  } else if (lower.includes('gecikənləri bölüşdür') || lower.includes('gecikənləri böl')) {
    const titles = openGoals.slice(0, 4).map((goal) => goal.title)
    const preview = titles.length ? titles.join('\n') : 'Bu həftənin əsas prioritetini seç'
    reply = `Açıq məqsədləri Həftə ${context.activeWeek ?? 1} üçün kiçik addımlara çevirdim. Təsdiq gözləyən bölmədə siyahını yoxlayıb düzəldə bilərsən.`
    approvalProposal = {
      summary: `Həftə ${context.activeWeek ?? 1} planına ${titles.length || 1} tapşırıq əlavə et`,
      preview,
      risk: 'low',
      actionType: 'weekly_tasks',
      week: Number(context.activeWeek) || 1,
    }
  } else if (lower.includes('həftənin xülasəsi') || lower.includes('həftəlik xülasə')) {
    const taskSummary = weekTasks.length
      ? `${weekTasks.filter((task) => task.done).length}/${weekTasks.length} həftəlik tapşırıq tamamlanıb.`
      : 'Bu həftə üçün ayrıca tapşırıq yoxdur.'
    const goalSummary = openGoals.length
      ? `${openGoals.length} açıq məqsəd arasından birini bu həftənin əsas nəticəsi seç.`
      : 'Məqsədlərin hamısı hazırda tamamlanıb.'
    reply = `${taskSummary} ${goalSummary}\n\nƏvvəl bir vacib nəticəni seç, sonra qalan vaxtı ona uyğun böl.`
  }

  return {
    reply,
    mode: 'mock',
    notice: API_BASE_URL
      ? 'Backend-ə qoşulmaq mümkün olmadı; lokal mock rejimi aktivdir.'
      : 'VITE_API_BASE_URL təyin edilməyib; lokal mock rejimi aktivdir.',
    memoryProposal: proposeMemory(message),
    approvalProposal,
  }
}

/**
 * @param {AgentMessage[]} messages
 * @param {PlannerContext} plannerContext
 * @returns {Promise<AgentResponse>}
 */
export async function sendAgentMessage(messages, plannerContext) {
  const lastMessage = messages.at(-1)?.content ?? ''
  if (!API_BASE_URL) return mockResponse(lastMessage, plannerContext)

  /** @type {Record<string, string>} */
  const headers = { 'Content-Type': 'application/json' }
  if (supabase) {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw new Error(`Supabase session could not be read: ${error.message}`)
    if (data.session?.access_token) {
      headers.Authorization = `Bearer ${data.session.access_token}`
    }
  }

  let response
  try {
    response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/ai/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messages: messages.slice(-20),
        plannerContext,
        allowHeavyModels: plannerContext.heavyModelsBlocked !== true,
      }),
    })
  } catch (error) {
    if (error instanceof TypeError) return mockResponse(lastMessage, plannerContext)
    throw error
  }

  if (!response.ok) {
    throw new Error(`AI xidməti cavab vermədi (${response.status}).`)
  }

  const payload = await response.json()
  if (!isObject(payload) || typeof payload.reply !== 'string' || !payload.reply.trim()) {
    throw new Error('AI xidməti gözlənilən cavab formatını qaytarmadı.')
  }

  /** @type {AgentResponse} */
  const result = { reply: payload.reply.trim(), mode: 'api' }
  if (typeof payload.costAzn === 'number' && Number.isFinite(payload.costAzn) && payload.costAzn >= 0) {
    result.costAzn = payload.costAzn
  }
  if (
    isObject(payload.memoryProposal)
    && typeof payload.memoryProposal.content === 'string'
    && payload.memoryProposal.content.trim()
    && MEMORY_CATEGORIES.includes(String(payload.memoryProposal.category))
  ) {
    result.memoryProposal = {
      category: /** @type {MemoryCategory} */ (payload.memoryProposal.category),
      content: payload.memoryProposal.content.trim(),
    }
  }
  if (
    isObject(payload.approvalProposal)
    && typeof payload.approvalProposal.summary === 'string'
    && typeof payload.approvalProposal.preview === 'string'
    && ['low', 'medium', 'high'].includes(String(payload.approvalProposal.risk))
  ) {
    result.approvalProposal = {
      summary: payload.approvalProposal.summary,
      preview: payload.approvalProposal.preview,
      risk: /** @type {'low' | 'medium' | 'high'} */ (payload.approvalProposal.risk),
      actionType: payload.approvalProposal.actionType === 'weekly_tasks' ? 'weekly_tasks' : 'external',
      week: typeof payload.approvalProposal.week === 'number'
        && Number.isInteger(payload.approvalProposal.week)
        && payload.approvalProposal.week >= 1
        && payload.approvalProposal.week <= 52
        ? payload.approvalProposal.week
        : plannerContext.activeWeek,
    }
  }
  return result
}
