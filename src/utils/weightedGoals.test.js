// @ts-nocheck

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getEarnedPointsForDate,
  getWeekStart,
  isGoalScheduled,
  scoreDateRange,
} from './weightedGoals.js'

const daily = {
  id: 'daily',
  title: 'Daily',
  bal: 8,
  startDate: '2027-01-01',
  recurrence: 'daily',
  customDays: [],
  completedDates: ['2027-01-02'],
  overrides: { '2027-01-02': { bal: 3 } },
}

test('recurring and custom-day schedules honor active dates', () => {
  const weekdays = { ...daily, recurrence: 'custom_days', customDays: [1, 3, 5] }
  const weekdayGoal = { ...daily, recurrence: 'weekdays' }
  assert.equal(isGoalScheduled(daily, '2027-01-03'), true)
  assert.equal(isGoalScheduled(weekdayGoal, '2027-01-04'), true)
  assert.equal(isGoalScheduled(weekdayGoal, '2027-01-03'), false)
  assert.equal(isGoalScheduled(weekdays, '2027-01-04'), true)
  assert.equal(isGoalScheduled(weekdays, '2027-01-03'), false)
})

test('once goals remain overdue until completed and stop afterward', () => {
  const once = { ...daily, recurrence: 'once', startDate: '2027-01-01', completedDates: ['2027-01-03'] }
  assert.equal(isGoalScheduled(once, '2027-01-02'), true)
  assert.equal(isGoalScheduled(once, '2027-01-03'), true)
  assert.equal(isGoalScheduled(once, '2027-01-04'), false)
})

test('goal end dates stop future occurrences but preserve recorded completions', () => {
  const archived = { ...daily, endDate: '2027-01-02', completedDates: [] }
  assert.equal(isGoalScheduled(archived, '2027-01-02'), true)
  assert.equal(isGoalScheduled(archived, '2027-01-03'), false)
  assert.equal(isGoalScheduled({ ...archived, completedDates: ['2027-01-03'] }, '2027-01-03'), true)
})

test('date overrides and daily logs preserve historical points', () => {
  const log = { '2027-01-02': { earnedPoints: 3 } }
  assert.equal(getEarnedPointsForDate([daily], '2027-01-02', log, {}, 50), 3)
  assert.equal(getEarnedPointsForDate([daily], '2027-01-01', {}, {}, 50), 0)
  assert.equal(scoreDateRange('2027-01-02', 1, [daily], log, {}, 50).completion, 6)
})

test('fixed score targets and bonus are calculated across periods', () => {
  const dailyLogs = Object.fromEntries(
    Array.from({ length: 7 }, (_, index) => [`2027-01-${String(index + 4).padStart(2, '0')}`, { earnedPoints: 60 }]),
  )
  const score = scoreDateRange(
    '2027-01-04',
    7,
    [{ ...daily, bal: 60 }],
    dailyLogs,
    {},
    50,
  )
  assert.equal(score.targetPoints, 350)
  assert.equal(score.earnedPoints, 420)
  assert.equal(score.completion, 100)
  assert.equal(score.bonusPoints, 70)
})

test('week ranges start on Monday', () => {
  assert.equal(getWeekStart('2027-01-02'), '2026-12-28')
})
