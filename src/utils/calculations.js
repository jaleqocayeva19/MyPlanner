// @ts-check

/**
 * @typedef {{
 *   id: string,
 *   pillarId: string,
 *   quarter: number,
 *   month: number,
 *   weight: number,
 *   progress: number
 * }} WeightedGoal
 * @typedef {{ id: string, name: string, weight: number }} WeightedPillar
 * @typedef {{
 *   completion: number,
 *   targetPoints: number,
 *   completedPoints: number
 * }} CompletionMetrics
 */

const EXPECTED_PILLAR_WEIGHT = 100

/** @param {number} progress */
function clampProgress(progress) {
  return Math.min(100, Math.max(0, Number.isFinite(progress) ? progress : 0))
}

/** @param {number} value */
function round(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/**
 * @param {WeightedGoal[]} goals
 * @returns {CompletionMetrics}
 */
function getCompletionMetrics(goals) {
  /** @param {WeightedGoal} goal */
  const pointsFor = (goal) => Number.isFinite(goal.weight) ? Math.max(0, goal.weight) : 0
  const targetPoints = goals.reduce((total, goal) => total + pointsFor(goal), 0)
  const completedPoints = goals.reduce(
    (total, goal) => total + pointsFor(goal) * clampProgress(goal.progress) / 100,
    0,
  )

  return {
    completion: targetPoints ? round(completedPoints / targetPoints * 100) : 0,
    targetPoints: round(targetPoints),
    completedPoints: round(completedPoints),
  }
}

/**
 * @param {WeightedPillar[]} pillars
 * @returns {boolean}
 */
export function validatePillarWeights(pillars) {
  const total = pillars.reduce((sum, pillar) => sum + pillar.weight, 0)
  return Math.abs(total - EXPECTED_PILLAR_WEIGHT) < 0.000001
}

/**
 * @param {WeightedGoal[]} goals
 * @param {string} pillarId
 * @returns {CompletionMetrics}
 */
export function calculatePillarCompletion(goals, pillarId) {
  return getCompletionMetrics(goals.filter((goal) => goal.pillarId === pillarId))
}

/**
 * @param {WeightedPillar[]} pillars
 * @param {WeightedGoal[]} goals
 */
export function calculatePillarMetrics(pillars, goals) {
  return pillars.map((pillar) => {
    const metrics = calculatePillarCompletion(goals, pillar.id)
    return {
      ...pillar,
      ...metrics,
      weightedContribution: round(pillar.weight * metrics.completion / 100),
    }
  })
}

/**
 * @param {WeightedPillar[]} pillars
 * @param {WeightedGoal[]} goals
 * @returns {number}
 */
export function calculateOverallReadiness(pillars, goals) {
  const metrics = calculatePillarMetrics(pillars, goals)
  const totalWeight = metrics.reduce((total, pillar) => total + pillar.weight, 0)
  if (!totalWeight) return 0
  return round(metrics.reduce((total, pillar) => total + pillar.weight * pillar.completion, 0) / totalWeight)
}

/**
 * @param {WeightedGoal[]} goals
 * @param {'quarter' | 'month'} field
 * @param {number} period
 * @returns {CompletionMetrics}
 */
function calculatePeriodCompletion(goals, field, period) {
  return getCompletionMetrics(goals.filter((goal) => goal[field] === period))
}

/**
 * @param {WeightedGoal[]} goals
 * @returns {(CompletionMetrics & { quarter: number })[]}
 */
export function calculateQuarterlyMetrics(goals) {
  return Array.from({ length: 4 }, (_, index) => {
    const quarter = index + 1
    return { quarter, ...calculatePeriodCompletion(goals, 'quarter', quarter) }
  })
}

/**
 * @param {WeightedGoal[]} goals
 * @returns {(CompletionMetrics & { month: number })[]}
 */
export function calculateMonthlyMetrics(goals) {
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1
    return { month, ...calculatePeriodCompletion(goals, 'month', month) }
  })
}

/** @param {number} year */
function getIsoWeeksInYear(year) {
  const decemberTwentyEight = new Date(Date.UTC(year, 11, 28))
  return getIsoWeekNumber(decemberTwentyEight)
}

/** @param {Date} date */
function getIsoWeekNumber(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7))
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1))
  return Math.ceil(((day.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

/**
 * @param {number} year
 * @param {number} week
 */
function getMondayOfIsoWeek(year, week) {
  const januaryFourth = new Date(Date.UTC(year, 0, 4))
  const mondayOffset = (januaryFourth.getUTCDay() + 6) % 7
  januaryFourth.setUTCDate(januaryFourth.getUTCDate() - mondayOffset + (week - 1) * 7)
  return januaryFourth
}

/**
 * Each goal's monthly target points are distributed evenly across the ISO weeks
 * that overlap its assigned month, so weekly targets add up to monthly targets.
 * @param {WeightedGoal[]} goals
 * @param {number} [year]
 */
export function calculateWeeklyMetrics(goals, year = 2027) {
  const weekCount = getIsoWeeksInYear(year)
  const weeksByMonth = Array(12).fill(0)
  const weeks = Array.from({ length: weekCount }, (_, index) => {
    const week = index + 1
    const start = getMondayOfIsoWeek(year, week)
    const months = new Set()
    for (let day = 0; day < 7; day += 1) {
      const date = new Date(start)
      date.setUTCDate(start.getUTCDate() + day)
      months.add(date.getUTCMonth() + 1)
    }
    for (const month of months) weeksByMonth[month - 1] += 1

    const end = new Date(start)
    end.setUTCDate(start.getUTCDate() + 6)
    return { week, start, end, months }
  })

  return weeks.map(({ week, start, end, months }) => {
    const weeklyGoals = goals
      .filter((goal) => months.has(goal.month) && goal.month >= 1 && goal.month <= 12)
      .map((goal) => ({
        ...goal,
        weight: weeksByMonth[goal.month - 1] ? goal.weight / weeksByMonth[goal.month - 1] : 0,
      }))
    return {
      week,
      year,
      startDate: start.toISOString().slice(0, 10),
      endDate: end.toISOString().slice(0, 10),
      goalIds: weeklyGoals.map((goal) => goal.id),
      goalWeights: weeklyGoals.map((goal) => ({ id: goal.id, weight: goal.weight })),
      ...getCompletionMetrics(weeklyGoals),
    }
  })
}

/**
 * @param {WeightedPillar[]} pillars
 * @param {WeightedGoal[]} goals
 * @param {number} [year]
 */
export function calculatePlannerMetrics(pillars, goals, year = 2027) {
  return {
    overallReadiness: calculateOverallReadiness(pillars, goals),
    pillars: calculatePillarMetrics(pillars, goals),
    quarterly: calculateQuarterlyMetrics(goals),
    monthly: calculateMonthlyMetrics(goals),
    weekly: calculateWeeklyMetrics(goals, year),
    pillarWeightsValid: validatePillarWeights(pillars),
  }
}
