// @ts-check

/**
 * @typedef {{
 *   id: string,
 *   title: string,
 *   bal: number,
 *   startDate: string,
 *   endDate?: string,
 *   recurrence: 'daily' | 'weekdays' | 'custom_days' | 'once',
 *   customDays: number[],
 *   completedDates: string[],
 *   overrides: Record<string, { bal?: number, durationMinutes?: number, notes?: string }>
 * }} WeightedGoal
 * @typedef {{ earnedPoints: number }} DailyLog
 */

/** @param {Date} [date] */
export function toDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** @param {string} key */
export function fromDateKey(key) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}

/** @param {string} key @param {number} amount */
export function addDays(key, amount) {
  const date = fromDateKey(key)
  date.setDate(date.getDate() + amount)
  return toDateKey(date)
}

/** @param {string} key */
export function getWeekStart(key) {
  const day = fromDateKey(key).getDay()
  return addDays(key, -((day + 6) % 7))
}

/** @param {string} key */
export function getMonthStart(key) {
  return `${key.slice(0, 7)}-01`
}

/** @param {number} year */
export function getDaysInYear(year) {
  return (new Date(year + 1, 0, 1).getTime() - new Date(year, 0, 1).getTime()) / 86400000
}

/** @param {number} year @param {number} month 1-based */
export function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate()
}

/**
 * @param {WeightedGoal} goal
 * @param {string} date
 */
export function isGoalScheduled(goal, date) {
  if (goal.completedDates.includes(date)) return true
  if (date < goal.startDate || (goal.endDate && date > goal.endDate)) return false

  if (goal.recurrence === 'once') {
    return !goal.completedDates.some((completedDate) => completedDate < date)
  }
  if (goal.recurrence === 'daily') return true
  if (goal.recurrence === 'weekdays') {
    const day = fromDateKey(date).getDay()
    return day >= 1 && day <= 5
  }
  return goal.customDays.includes(fromDateKey(date).getDay())
}

/**
 * @param {WeightedGoal} goal
 * @param {string} date
 */
export function getGoalBalForDate(goal, date) {
  const override = goal.overrides[date]?.bal
  return override ?? goal.bal
}

/**
 * @param {WeightedGoal[]} goals
 * @param {string} date
 * @param {Record<string, DailyLog>} dailyLogs
 * @param {Record<string, number>} legacyHistory
 * @param {number} dailyTarget
 */
export function getEarnedPointsForDate(goals, date, dailyLogs, legacyHistory, dailyTarget) {
  const log = dailyLogs[date]
  if (log) return Math.max(0, log.earnedPoints)
  if (legacyHistory[date] !== undefined) {
    return Math.max(0, legacyHistory[date]) * dailyTarget / 100
  }
  return goals.reduce((total, goal) => (
    goal.completedDates.includes(date) && isGoalScheduled(goal, date)
      ? total + getGoalBalForDate(goal, date)
      : total
  ), 0)
}

/**
 * @param {string} startDate
 * @param {number} days
 * @param {WeightedGoal[]} goals
 * @param {Record<string, DailyLog>} dailyLogs
 * @param {Record<string, number>} legacyHistory
 * @param {number} dailyTarget
 */
export function scoreDateRange(startDate, days, goals, dailyLogs, legacyHistory, dailyTarget) {
  let earnedPoints = 0
  for (let offset = 0; offset < days; offset += 1) {
    earnedPoints += getEarnedPointsForDate(
      goals,
      addDays(startDate, offset),
      dailyLogs,
      legacyHistory,
      dailyTarget,
    )
  }
  const targetPoints = days * dailyTarget
  return {
    earnedPoints,
    targetPoints,
    completion: targetPoints > 0 ? Math.min(100, earnedPoints / targetPoints * 100) : 0,
    bonusPoints: Math.max(0, earnedPoints - targetPoints),
  }
}

/**
 * @param {string} date
 * @param {WeightedGoal[]} goals
 * @param {Record<string, DailyLog>} dailyLogs
 * @param {Record<string, number>} legacyHistory
 * @param {number} dailyTarget
 */
export function scoreDay(date, goals, dailyLogs, legacyHistory, dailyTarget) {
  return scoreDateRange(date, 1, goals, dailyLogs, legacyHistory, dailyTarget)
}

