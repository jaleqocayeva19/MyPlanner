import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Expand,
  Lightbulb,
  LockKeyhole,
  Minimize,
  Pencil,
  Plus,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { fetchAgentBudget, sendAgentMessage } from '../services/aiAgentService.js'

const MEMORY_KEY = 'roadmap_2027_ai_memory_v1'
const SETTINGS_KEY = 'roadmap_2027_ai_settings_v1'
const MONTHLY_BUDGET_AZN = 10

type MemoryCategory = 'goals' | 'projects' | 'decisions' | 'ideas' | 'preferences'
type AgentTab = 'chat' | 'memory' | 'approvals' | 'settings'
type MemoryNote = {
  id: string
  category: MemoryCategory
  content: string
  createdAt: string
  updatedAt: string
}
type AgentMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  proposal?: { category: MemoryCategory; content: string; state: 'pending' | 'saved' | 'dismissed' }
}
type Approval = {
  id: string
  summary: string
  preview: string
  risk: 'low' | 'medium' | 'high'
  actionType?: 'weekly_tasks' | 'external'
  actionKind?: 'create_task' | 'update_task'
  actionId?: string
  week: number
}
type BudgetUsage = {
  monthlySpendAzn: number
  monthlyLimitAzn: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
}
type AgentSettings = {
  monthKey: string
  monthlySpend: number
  morningTime: string
  eveningTime: string
  browserNotifications: boolean
}
type PlannerGoal = {
  title: string
  status: 'todo' | 'in_progress' | 'done'
  progress: number
}
type PlannerTask = {
  title: string
  priority: number
  done: boolean
  week?: number
}

const MEMORY_CATEGORIES: { id: MemoryCategory; label: string }[] = [
  { id: 'goals', label: 'Məqsədlər' },
  { id: 'projects', label: 'Layihələr' },
  { id: 'decisions', label: 'Qərarlar' },
  { id: 'ideas', label: 'İdeyalar' },
  { id: 'preferences', label: 'Üstünlüklər' },
]

const AGENT_TABS: { id: AgentTab; label: string; icon: typeof Sparkles }[] = [
  { id: 'chat', label: 'Söhbət', icon: Sparkles },
  { id: 'memory', label: 'Yaddaş', icon: Lightbulb },
  { id: 'approvals', label: 'Təsdiq gözləyir', icon: CheckCircle2 },
  { id: 'settings', label: 'Ayarlar & Büdcə', icon: Settings2 },
]

const QUICK_ACTIONS = ['Bu günü planla', 'Gecikənləri bölüşdür', 'Bu həftənin xülasəsi']

function currentMonthKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function makeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isMemoryCategory(value: unknown): value is MemoryCategory {
  return MEMORY_CATEGORIES.some((category) => category.id === value)
}

function parseMemory(value: unknown): MemoryNote[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((note) => isRecord(note)
    && typeof note.id === 'string'
    && isMemoryCategory(note.category)
    && typeof note.content === 'string'
    && typeof note.createdAt === 'string'
    && typeof note.updatedAt === 'string')) return null
  return value as MemoryNote[]
}

function parseSettings(value: unknown): AgentSettings | null {
  if (!isRecord(value)
    || typeof value.monthKey !== 'string'
    || typeof value.monthlySpend !== 'number'
    || !Number.isFinite(value.monthlySpend)
    || value.monthlySpend < 0
    || typeof value.morningTime !== 'string'
    || !/^\d{2}:\d{2}$/.test(value.morningTime)
    || typeof value.eveningTime !== 'string'
    || !/^\d{2}:\d{2}$/.test(value.eveningTime)
    || typeof value.browserNotifications !== 'boolean') return null

  return {
    monthKey: value.monthKey,
    monthlySpend: value.monthKey === currentMonthKey() ? value.monthlySpend : 0,
    morningTime: value.morningTime,
    eveningTime: value.eveningTime,
    browserNotifications: value.browserNotifications,
  }
}

function readStored<T>(key: string, fallback: T, parse: (value: unknown) => T | null): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    const parsed: unknown = JSON.parse(raw)
    const value = parse(parsed)
    if (value !== null) return value
    console.error(`AI köməkçisi üçün "${key}" məlumatının quruluşu düzgün deyil.`)
  } catch (error) {
    console.error(`AI köməkçisi üçün "${key}" məlumatı oxuna bilmədi.`, error)
  }
  return fallback
}

function initialSettings(): AgentSettings {
  const fallback: AgentSettings = {
    monthKey: currentMonthKey(),
    monthlySpend: 0,
    morningTime: '05:30',
    eveningTime: '20:30',
    browserNotifications: false,
  }
  return readStored(SETTINGS_KEY, fallback, parseSettings)
}

function categoryLabel(category: MemoryCategory) {
  return MEMORY_CATEGORIES.find((item) => item.id === category)?.label ?? 'İdeyalar'
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat('az', { day: 'numeric', month: 'short' }).format(new Date(value))
}

export function AiAgentDrawer({
  open,
  onClose,
  onMemoryChange,
  goals,
  tasks,
  activeWeek,
  readiness,
  onAddWeeklyTasks,
  onApproveAgentTask,
}: {
  open: boolean
  onClose: () => void
  onMemoryChange?: () => void
  goals: PlannerGoal[]
  tasks: PlannerTask[]
  activeWeek: number
  readiness: number
  onAddWeeklyTasks: (week: number, titles: string[]) => void
  onApproveAgentTask: (actionId: string) => Promise<void>
}) {
  const [expanded, setExpanded] = useState(false)
  const [activeTab, setActiveTab] = useState<AgentTab>('chat')
  const [messages, setMessages] = useState<AgentMessage[]>([{
    id: 'welcome',
    role: 'assistant',
    content: 'Salam! 2027 planına uyğun növbəti addımı tapmaqda kömək edə bilərəm. İstəsən, qısa əmrlərdən biri ilə başlayaq.',
  }])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [serviceMode, setServiceMode] = useState<'mock' | 'api'>('mock')
  const [serviceNotice, setServiceNotice] = useState('Lokal demo rejimi · məlumatlar bu brauzerdə qalır.')
  const [error, setError] = useState('')
  const [memory, setMemory] = useState(() => readStored(MEMORY_KEY, [], parseMemory))
  const [settings, setSettings] = useState(initialSettings)
  const [memoryFilter, setMemoryFilter] = useState<'all' | MemoryCategory>('all')
  const [noteEditor, setNoteEditor] = useState<{ id: string | null; category: MemoryCategory; content: string }>({
    id: null,
    category: 'ideas',
    content: '',
  })
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [approvingActionId, setApprovingActionId] = useState<string | null>(null)
  const [budgetUsage, setBudgetUsage] = useState<BudgetUsage | null>(null)
  const [budgetLoading, setBudgetLoading] = useState(false)
  const [budgetError, setBudgetError] = useState('')
  const [notificationNotice, setNotificationNotice] = useState('')
  const messageEndRef = useRef<HTMLDivElement>(null)

  const monthlyLimit = budgetUsage?.monthlyLimitAzn ?? MONTHLY_BUDGET_AZN
  const budgetProgress = Math.min(100, settings.monthlySpend / monthlyLimit * 100)
  const budgetBlocked = settings.monthlySpend >= monthlyLimit
  const budgetWarning = settings.monthlySpend >= monthlyLimit * 0.8 && !budgetBlocked
  const filteredMemory = useMemo(
    () => memory.filter((note) => memoryFilter === 'all' || note.category === memoryFilter),
    [memory, memoryFilter],
  )

  const refreshBudget = useCallback(async () => {
    setBudgetLoading(true)
    setBudgetError('')
    try {
      const nextBudget = await fetchAgentBudget()
      setBudgetUsage(nextBudget)
      setSettings((current) => ({
        ...current,
        monthKey: currentMonthKey(),
        monthlySpend: nextBudget.monthlySpendAzn,
      }))
    } catch (refreshError) {
      const message = refreshError instanceof Error
        ? refreshError.message
        : 'Token istifadəsini oxumaq mümkün olmadı.'
      console.error('AI büdcə məlumatları yüklənmədi.', refreshError)
      setBudgetError(message)
    } finally {
      setBudgetLoading(false)
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(MEMORY_KEY, JSON.stringify(memory))
      onMemoryChange?.()
    } catch (writeError) {
      console.error('AI yaddaşı bu cihazda saxlanıla bilmədi.', writeError)
    }
  }, [memory, onMemoryChange])

  useEffect(() => {
    try {
      const nextSettings = { ...settings, monthKey: currentMonthKey() }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(nextSettings))
    } catch (writeError) {
      console.error('AI köməkçisi ayarları bu cihazda saxlanıla bilmədi.', writeError)
    }
  }, [settings])

  const closeAgent = useCallback(() => {
    setExpanded(false)
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!open) return
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') closeAgent()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, closeAgent])

  useEffect(() => {
    if (!open || activeTab !== 'settings') return
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return null
      setBudgetLoading(true)
      setBudgetError('')
      return fetchAgentBudget()
    }).then((nextBudget) => {
      if (!active || !nextBudget) return
      setBudgetUsage(nextBudget)
      setSettings((current) => ({
        ...current,
        monthKey: currentMonthKey(),
        monthlySpend: nextBudget.monthlySpendAzn,
      }))
      setBudgetError('')
    }).catch((refreshError: unknown) => {
      if (!active) return
      const message = refreshError instanceof Error
        ? refreshError.message
        : 'Token istifadəsini oxumaq mümkün olmadı.'
      console.error('AI büdcə məlumatları yüklənmədi.', refreshError)
      setBudgetError(message)
    }).finally(() => {
      if (active) setBudgetLoading(false)
    })
    return () => {
      active = false
    }
  }, [open, activeTab])

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, sending, activeTab])

  function addMemoryNote(category: MemoryCategory, content: string) {
    const now = new Date().toISOString()
    setMemory((current) => [{
      id: makeId('memory'),
      category,
      content,
      createdAt: now,
      updatedAt: now,
    }, ...current])
  }

  function handleMemoryProposal(messageId: string, save: boolean) {
    const message = messages.find((item) => item.id === messageId)
    if (!message?.proposal) return
    if (save) addMemoryNote(message.proposal.category, message.proposal.content)
    setMessages((current) => current.map((item) => item.id === messageId && item.proposal
      ? { ...item, proposal: { ...item.proposal, state: save ? 'saved' : 'dismissed' } }
      : item))
  }

  function saveMemoryNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = noteEditor.content.trim()
    if (!content) return
    const now = new Date().toISOString()
    if (noteEditor.id) {
      setMemory((current) => current.map((note) => note.id === noteEditor.id
        ? { ...note, category: noteEditor.category, content, updatedAt: now }
        : note))
    } else {
      addMemoryNote(noteEditor.category, content)
    }
    setNoteEditor({ id: null, category: 'ideas', content: '' })
  }

  function editMemoryNote(note: MemoryNote) {
    setNoteEditor({ id: note.id, category: note.category, content: note.content })
  }

  async function setBrowserNotifications(enabled: boolean) {
    setNotificationNotice('')
    if (!enabled) {
      setSettings((current) => ({ ...current, browserNotifications: false }))
      return
    }
    if (!('Notification' in window)) {
      setNotificationNotice('Bu brauzer bildirişləri dəstəkləmir.')
      return
    }
    try {
      const permission = Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission
      if (permission === 'granted') {
        setSettings((current) => ({ ...current, browserNotifications: true }))
        setNotificationNotice('Brauzer bildirişləri aktivdir.')
      } else {
        setSettings((current) => ({ ...current, browserNotifications: false }))
        setNotificationNotice('Bildiriş icazəsi verilmədi.')
      }
    } catch (permissionError) {
      console.error('Brauzer bildirişləri üçün icazə alınmadı.', permissionError)
      setSettings((current) => ({ ...current, browserNotifications: false }))
      setNotificationNotice('Bildiriş icazəsi alınarkən xəta baş verdi.')
    }
  }

  async function sendMessage(rawMessage: string) {
    const content = rawMessage.trim()
    if (!content || sending) return
    const userMessage: AgentMessage = { id: makeId('message'), role: 'user', content }
    const nextMessages = [...messages, userMessage]
    setMessages(nextMessages)
    setInput('')
    setSending(true)
    setError('')

    try {
      const activeTasks = tasks.filter((task) => task.week === undefined)
      const response = await sendAgentMessage(
        nextMessages.map(({ role, content: messageContent }) => ({ role, content: messageContent })),
        {
          activeWeek,
          currentDate: new Intl.DateTimeFormat('az', { dateStyle: 'full' }).format(new Date()),
          heavyModelsBlocked: budgetBlocked,
          budgetRemainingAzn: Math.max(0, MONTHLY_BUDGET_AZN - settings.monthlySpend),
          readiness,
          todayTasks: activeTasks.map(({ title, priority, done }) => ({ title, priority, done })),
          openGoals: goals
            .filter((goal) => goal.status !== 'done')
            .map(({ title, status, progress }) => ({ title, status, progress })),
          weekTasks: tasks
            .filter((task) => task.week === activeWeek)
            .map(({ title, done }) => ({ title, done })),
        },
      )
      if (response.mode === 'api') void refreshBudget()
      setServiceMode(response.mode)
      setServiceNotice(response.notice ?? (response.mode === 'api'
        ? 'Backend bağlantısı aktivdir.'
        : 'Lokal mock rejimi aktivdir.'))
      const responseCost = response.costAzn
      if (responseCost !== undefined && responseCost > 0) {
        const monthKey = currentMonthKey()
        setSettings((current) => ({
          ...current,
          monthKey,
          monthlySpend: current.monthKey === monthKey
            ? current.monthlySpend + responseCost
            : responseCost,
        }))
      }
      const assistantMessage: AgentMessage = {
        id: makeId('message'),
        role: 'assistant',
        content: response.reply,
        ...(response.memoryProposal
          ? { proposal: { ...response.memoryProposal, state: 'pending' as const } }
          : {}),
      }
      setMessages((current) => [...current, assistantMessage])
      const approvalProposal = response.approvalProposal
      if (approvalProposal) {
        setApprovals((current) => [{
          ...approvalProposal,
          id: makeId('approval'),
          week: approvalProposal.week ?? activeWeek,
        }, ...current])
      }
    } catch (sendError) {
      const message = sendError instanceof Error ? sendError.message : 'AI cavabı alınarkən xəta baş verdi.'
      console.error('AI köməkçisinə mesaj göndərilə bilmədi.', sendError)
      setError(message)
    } finally {
      setSending(false)
    }
  }

  async function approveAction(approval: Approval, preview: string) {
    if (approval.actionType === 'weekly_tasks') {
      const titles = preview
        .split('\n')
        .map((line) => line.replace(/^\s*(?:[-*]\s*|\d+[.)]\s*)/, '').trim())
        .filter(Boolean)
        .slice(0, 8)
      if (!titles.length) {
        setError('Təsdiq üçün ən azı bir tapşırıq yaz.')
        return
      }
      onAddWeeklyTasks(approval.week, titles)
      setServiceNotice(`${titles.length} tapşırıq Həftə ${approval.week} planına əlavə edildi.`)
    } else if (approval.actionKind === 'create_task' || approval.actionKind === 'update_task') {
      if (!approval.actionId) {
        setError('Təsdiq təklifinin əməliyyat ID-si yoxdur; yenidən AI sorğusu yaradın.')
        return
      }
      setApprovingActionId(approval.id)
      try {
        await onApproveAgentTask(approval.actionId)
        setServiceNotice(approval.actionKind === 'create_task'
          ? 'Tapşırıq təsdiqləndi və plana əlavə edildi.'
          : 'Tapşırıq təsdiqləndi və plan yeniləndi.')
        setApprovals((current) => current.filter((item) => item.id !== approval.id))
        setError('')
      } catch (approvalError) {
        const message = approvalError instanceof Error
          ? approvalError.message
          : 'Təsdiq edilmiş tapşırığı icra etmək mümkün olmadı.'
        console.error('Təsdiqlənmiş AI tapşırığı icra edilmədi.', approvalError)
        setError(message)
      } finally {
        setApprovingActionId(null)
      }
      return
    } else {
      setServiceNotice('Təsdiq qeydə alındı. Xarici inteqrasiya qoşulduqda əməliyyat icra ediləcək.')
    }
    setApprovals((current) => current.filter((item) => item.id !== approval.id))
    setError('')
  }

  if (!open) return null

  return (
    <div
      className={`ai-agent-overlay${expanded ? ' expanded' : ''}`}
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeAgent() }}
    >
      <aside
        className={`ai-agent-panel${expanded ? ' ai-agent-expanded' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-agent-title"
      >
        <header className="ai-agent-header">
          <div className="ai-agent-brand">
            <span className="ai-agent-mark"><Bot size={19} /></span>
            <div>
              <h2 id="ai-agent-title">AI Köməkçi</h2>
              <span className={`ai-agent-mode ${serviceMode}`}>{serviceMode === 'api' ? 'Backend bağlantısı' : 'Lokal demo rejimi'}</span>
            </div>
          </div>
          <div className="ai-agent-header-actions">
            <button className="ai-icon-button ai-expand-button" type="button" onClick={() => setExpanded((value) => !value)}>
              {expanded ? <Minimize size={16} /> : <Expand size={16} />}
              <span>{expanded ? 'Kiçilt' : 'Genişləndir'}</span>
            </button>
            <button className="ai-icon-button" type="button" onClick={closeAgent} aria-label="AI köməkçisini bağla">
              <X size={17} />
            </button>
          </div>
        </header>

        <nav className="ai-agent-tabs" role="tablist" aria-label="AI köməkçisi bölmələri">
          {AGENT_TABS.map(({ id, label, icon: Icon }) => (
            <button
              className={`ai-agent-tab${activeTab === id ? ' active' : ''}`}
              id={`ai-tab-${id}`}
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              onClick={() => setActiveTab(id)}
            >
              <Icon size={15} />
              <span>{label}</span>
              {id === 'approvals' && approvals.length > 0 && <small>{approvals.length}</small>}
            </button>
          ))}
        </nav>

        <div className="ai-agent-main">
          {activeTab === 'chat' && (
            <section className="ai-chat-view" id="ai-panel-chat" role="tabpanel" aria-labelledby="ai-tab-chat">
              <div className="ai-chat-toolbar">
                <span><Sparkles size={13} /> Şəxsi planına əsaslanan kömək</span>
                <span className="ai-privacy-note"><LockKeyhole size={12} /> Yaddaş lokal saxlanılır</span>
              </div>
              <div className="ai-quick-actions" aria-label="Sürətli əmrlər">
                {QUICK_ACTIONS.map((action) => (
                  <button type="button" key={action} onClick={() => void sendMessage(action)} disabled={sending}>{action}</button>
                ))}
              </div>
              <div className="ai-messages" aria-live="polite">
                {messages.map((message) => (
                  <article className={`ai-message ${message.role}`} key={message.id}>
                    <div className="ai-message-label">{message.role === 'assistant' ? 'AI Köməkçi' : 'Sən'}</div>
                    <p>{message.content}</p>
                    {message.proposal?.state === 'pending' && (
                      <MemoryProposalCard
                        category={message.proposal.category}
                        content={message.proposal.content}
                        onSave={() => handleMemoryProposal(message.id, true)}
                        onDismiss={() => handleMemoryProposal(message.id, false)}
                      />
                    )}
                    {message.proposal?.state === 'saved' && <span className="ai-proposal-result"><Check size={13} /> Yaddaşa əlavə edildi</span>}
                    {message.proposal?.state === 'dismissed' && <span className="ai-proposal-result">Təklif ləğv edildi</span>}
                  </article>
                ))}
                {sending && <div className="ai-thinking"><span /><span /><span /> Cavab hazırlanır</div>}
                <div ref={messageEndRef} />
              </div>
              {error && <p className="ai-error" role="alert"><AlertCircle size={14} /> {error}</p>}
              <form className="ai-composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(input) }}>
                <textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void sendMessage(input)
                    }
                  }}
                  placeholder="Məqsədin və ya sualın..."
                  aria-label="AI köməkçisinə mesaj"
                  rows={2}
                />
                <button type="submit" aria-label="Mesajı göndər" disabled={sending || !input.trim()}><Send size={16} /></button>
                <small>{serviceNotice}</small>
              </form>
            </section>
          )}

          {activeTab === 'memory' && (
            <section className="ai-memory-view" id="ai-panel-memory" role="tabpanel" aria-labelledby="ai-tab-memory">
              <div className="ai-section-heading">
                <div><h3>Şəxsi yaddaş</h3><p>Seçdiyin qeydlər sonrakı söhbətlərə kömək edə bilər.</p></div>
                <label className="ai-filter">
                  <span>Filtr</span>
                  <select value={memoryFilter} onChange={(event) => setMemoryFilter(event.target.value as 'all' | MemoryCategory)}>
                    <option value="all">Bütün qeydlər</option>
                    {MEMORY_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
                  </select>
                  <ChevronDown size={13} />
                </label>
              </div>
              <form className="ai-memory-form" onSubmit={saveMemoryNote}>
                <div className="ai-memory-form-top">
                  <label>
                    <span>Kateqoriya</span>
                    <select
                      value={noteEditor.category}
                      onChange={(event) => setNoteEditor((current) => ({ ...current, category: event.target.value as MemoryCategory }))}
                    >
                      {MEMORY_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
                    </select>
                  </label>
                  <button className="ai-primary-button" type="submit" disabled={!noteEditor.content.trim()}>
                    {noteEditor.id ? <Check size={14} /> : <Plus size={14} />}
                    {noteEditor.id ? 'Dəyişikliyi saxla' : 'Yadda saxla'}
                  </button>
                </div>
                <textarea
                  value={noteEditor.content}
                  onChange={(event) => setNoteEditor((current) => ({ ...current, content: event.target.value }))}
                  rows={2}
                  placeholder="Məqsəd, layihə, qərar və ya üstünlük..."
                  aria-label="Yaddaş qeydi"
                />
                {noteEditor.id && <button className="ai-text-button" type="button" onClick={() => setNoteEditor({ id: null, category: 'ideas', content: '' })}>Redaktəni ləğv et</button>}
              </form>
              {filteredMemory.length ? (
                <div className="ai-memory-list">
                  {filteredMemory.map((note) => (
                    <article className="ai-memory-note" key={note.id}>
                      <div className="ai-memory-note-top">
                        <span className="ai-category-tag">{categoryLabel(note.category)}</span>
                        <time dateTime={note.updatedAt}>{displayDate(note.updatedAt)}</time>
                      </div>
                      <p>{note.content}</p>
                      <div className="ai-note-actions">
                        <button type="button" onClick={() => editMemoryNote(note)}><Pencil size={13} /> Redaktə et</button>
                        <button type="button" onClick={() => setMemory((current) => current.filter((item) => item.id !== note.id))}><Trash2 size={13} /> Sil</button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="ai-empty-state"><Lightbulb size={20} /><strong>Yaddaş hələ boşdur</strong><span>Söhbətdə yaranan təklifləri təsdiqlə və ya yuxarıdan qeyd əlavə et.</span></div>
              )}
            </section>
          )}

          {activeTab === 'approvals' && (
            <section className="ai-approvals-view" id="ai-panel-approvals" role="tabpanel" aria-labelledby="ai-tab-approvals">
              <div className="ai-section-heading">
                <div><h3>İnsan təsdiqi</h3><p>Heç bir dəyişiklik təsdiqin olmadan plana tətbiq edilmir.</p></div>
                <span className="ai-pending-count">{approvals.length} gözləyir</span>
              </div>
              {error && <p className="ai-error" role="alert"><AlertCircle size={14} /> {error}</p>}
              {approvals.length ? (
                <div className="ai-approval-list">
                  {approvals.map((approval) => (
                    <ApprovalCard
                      key={approval.id}
                      approval={approval}
                      approving={approvingActionId === approval.id}
                      onApprove={(preview) => { void approveAction(approval, preview) }}
                      onCancel={() => setApprovals((current) => current.filter((item) => item.id !== approval.id))}
                    />
                  ))}
                </div>
              ) : (
                <div className="ai-empty-state"><ShieldAlert size={20} /><strong>Təsdiq gözləyən əməl yoxdur</strong><span>Həftəlik plan dəyişikliyi və gələcək inteqrasiya əməliyyatları burada təsdiqə gələcək.</span></div>
              )}
            </section>
          )}

          {activeTab === 'settings' && (
            <section className="ai-settings-view" id="ai-panel-settings" role="tabpanel" aria-labelledby="ai-tab-settings">
              <div className="ai-section-heading"><div><h3>Ayarlar & Büdcə</h3><p>AI xərcləri və gündəlik bildiriş seçimləri.</p></div></div>
              <article className={`ai-budget-card${budgetWarning ? ' warning' : ''}${budgetBlocked ? ' blocked' : ''}`}>
                <div className="ai-budget-top">
                  <div><span>API Büdcə İzləyicisi</span><strong>{settings.monthlySpend.toFixed(2)} <small>/ {monthlyLimit.toFixed(2)} AZN</small></strong></div>
                  <span className="ai-budget-icon"><CircleHelp size={17} /></span>
                </div>
                <div className="ai-budget-track" role="progressbar" aria-label="Aylıq AI büdcəsi" aria-valuemin={0} aria-valuemax={monthlyLimit} aria-valuenow={Math.min(settings.monthlySpend, monthlyLimit)}>
                  <span style={{ width: `${budgetProgress}%` }} />
                </div>
                {budgetBlocked
                  ? <p className="ai-budget-message"><LockKeyhole size={14} /> {monthlyLimit.toFixed(2)} AZN limiti dolub. Ağır modellər bloklanıb; yüngül modelə icazə qalır.</p>
                  : budgetWarning
                    ? <p className="ai-budget-message"><AlertCircle size={14} /> Büdcənin 80%-i istifadə olunub. Xərcləri izləməyə davam et.</p>
                    : <p className="ai-budget-message">{(monthlyLimit * 0.8).toFixed(2)} AZN-də xəbərdarlıq, {monthlyLimit.toFixed(2)} AZN-də ağır model məhdudiyyəti aktivləşir.</p>}
              </article>

              <article className="ai-settings-card ai-token-usage">
                <div className="ai-settings-card-title">
                  <Sparkles size={16} />
                  <div><strong>Aylıq token istifadəsi</strong><span>Bu ayın faktiki istifadə göstəriciləri</span></div>
                </div>
                <dl className="ai-token-usage-grid">
                  <div><dt>Daxil olan</dt><dd>{budgetUsage ? new Intl.NumberFormat('az').format(budgetUsage.inputTokens) : '—'}</dd></div>
                  <div><dt>Çıxış</dt><dd>{budgetUsage ? new Intl.NumberFormat('az').format(budgetUsage.outputTokens) : '—'}</dd></div>
                  <div><dt>Cəmi</dt><dd>{budgetUsage ? new Intl.NumberFormat('az').format(budgetUsage.totalTokens) : '—'}</dd></div>
                </dl>
                {budgetError && <p className="ai-budget-message" role="alert">{budgetError}</p>}
                <div className="ai-token-usage-footer">
                  <span>{budgetLoading ? 'Yüklənir…' : 'Mənbə: /api/budget'}</span>
                  <button type="button" className="ai-secondary-button" onClick={() => void refreshBudget()} disabled={budgetLoading}>
                    {budgetLoading ? 'Yüklənir' : 'Yenilə'}
                  </button>
                </div>
              </article>

              <article className="ai-settings-card">
                <div className="ai-settings-card-title"><Clock3 size={16} /><div><strong>Gündəlik xülasələr</strong><span>Səhər və axşam üçün istədiyin vaxtı seç.</span></div></div>
                <div className="ai-time-fields">
                  <label><span>Səhər xülasəsi</span><input type="time" value={settings.morningTime} onChange={(event) => setSettings((current) => ({ ...current, morningTime: event.target.value }))} /></label>
                  <label><span>Axşam xülasəsi</span><input type="time" value={settings.eveningTime} onChange={(event) => setSettings((current) => ({ ...current, eveningTime: event.target.value }))} /></label>
                </div>
                <label className="ai-toggle-row">
                  <span><strong>Brauzer bildirişləri</strong><small>Vaxtı gələndə bildiriş göstərmək üçün icazə tələb olunur.</small></span>
                  <input type="checkbox" checked={settings.browserNotifications} onChange={(event) => void setBrowserNotifications(event.target.checked)} />
                </label>
                {notificationNotice && <p className="ai-settings-note" role="status">{notificationNotice}</p>}
                <label className="ai-telegram-field">
                  <span>Telegram Bot sinxronu <small>Gələcək inteqrasiya</small></span>
                  <input type="text" placeholder="Gələcəkdə aktiv olacaq" disabled />
                </label>
              </article>
              <div className="ai-local-mode-note"><LockKeyhole size={14} /> Yaddaş və bildiriş ayarları bu cihazda saxlanılır.</div>
            </section>
          )}
        </div>

        {activeTab !== 'chat' && serviceNotice && <div className="ai-footer-note"><ArrowUpRight size={13} /> {serviceNotice}</div>}
      </aside>
    </div>
  )
}

function MemoryProposalCard({
  category,
  content,
  onSave,
  onDismiss,
}: {
  category: MemoryCategory
  content: string
  onSave: () => void
  onDismiss: () => void
}) {
  return (
    <div className="ai-memory-proposal">
      <div className="ai-memory-proposal-title"><Lightbulb size={14} /><strong>Bunu yaddaşa əlavə edim?</strong></div>
      <span className="ai-category-tag">{categoryLabel(category)}</span>
      <p>{content}</p>
      <div className="ai-proposal-actions">
        <button type="button" className="ai-primary-button" onClick={onSave}><Check size={13} /> Yadda saxla</button>
        <button type="button" className="ai-secondary-button" onClick={onDismiss}>Ləğv et</button>
      </div>
    </div>
  )
}

function ApprovalCard({
  approval,
  approving,
  onApprove,
  onCancel,
}: {
  approval: Approval
  approving: boolean
  onApprove: (preview: string) => void
  onCancel: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [preview, setPreview] = useState(approval.preview)
  const canEditPreview = approval.actionKind === undefined
  const riskLabel = approval.risk === 'high' ? 'Yüksək risk' : approval.risk === 'medium' ? 'Orta risk' : 'Aşağı risk'
  return (
    <article className={`ai-approval-card risk-${approval.risk}`}>
      <div className="ai-approval-top">
        <span className="ai-category-tag"><ShieldAlert size={12} /> Təsdiq tələb olunur</span>
        <span className={`ai-risk-badge ${approval.risk}`}>{riskLabel}</span>
      </div>
      <h4>{approval.summary}</h4>
      <p className="ai-approval-description">Önizləmə mətni</p>
      {editing && canEditPreview
        ? <textarea className="ai-approval-editor" value={preview} onChange={(event) => setPreview(event.target.value)} rows={4} aria-label="Əməl önizləməsini redaktə et" />
        : <pre className="ai-approval-preview">{preview}</pre>}
      {approval.actionType === 'external' && !approval.actionKind && <small className="ai-approval-future-note">Xarici əməl yalnız uyğun inteqrasiya qoşulduqda icra ediləcək.</small>}
      <div className="ai-approval-actions">
        <button className="ai-primary-button" type="button" onClick={() => onApprove(preview)} disabled={approving}><Check size={13} /> {approving ? 'İcra olunur' : 'Təsdiqlə'}</button>
        {canEditPreview && <button className="ai-secondary-button" type="button" onClick={() => setEditing((value) => !value)} disabled={approving}><Pencil size={13} /> Düzəliş et</button>}
        <button className="ai-danger-button" type="button" onClick={onCancel} disabled={approving}><X size={13} /> Ləğv et</button>
      </div>
    </article>
  )
}
