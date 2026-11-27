// @vitest-environment happy-dom
// Planned runs (lib/run-plan.js) in the calendar (a hollow blue dot on the days to come, a legend
// line) and on the day's sheet (the run, its numbers, a check once a run is logged that day).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { todayISO } from './lib/format.js'
import { addDaysISO } from './lib/run-plan.js'
import { calendarSheet, dayOverrideSheet } from './sheets.jsx'

const mounted = []
function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const dayCell = (host, iso) => [...host.querySelectorAll('button.cal-d')].find(b => b.querySelector('span')?.textContent === String(Number(iso.slice(8))))

describe('planned runs in the calendar', () => {
  let original
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    original = useStore.getState().S
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })
  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
    useStore.setState({ S: original })
  })

  it('marks a run to come with its own dot and a legend line', () => {
    const today = todayISO()
    // a day later this month if there is one, else today
    const later = addDaysISO(today, 1).slice(0, 7) === today.slice(0, 7) ? addDaysISO(today, 1) : today
    useStore.setState({ S: { ...original, workouts: [], week: {}, dayPlan: {}, routines: [], activities: {},
      runPlan: { [later]: { kind: 'trail', name: 'VO2 6x3', min: 55, _ts: 1 } } } })
    calendarSheet(today)
    const host = renderTop()
    expect(dayCell(host, later).querySelector('i').className).toBe('sport-plan')
    expect(host.querySelector('.cal-legend').textContent).toContain('Planned run')
  })

  it('a day with a gym session and a run planned shows both dots', () => {
    const today = todayISO()
    const wd = new Date(today + 'T12:00:00').getDay()
    useStore.setState({ S: { ...original, workouts: [], dayPlan: {}, activities: {},
      routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }], week: { [wd]: ['r1'] },
      runPlan: { [today]: { kind: 'run', km: 6, _ts: 1 } } } })
    calendarSheet(today)
    const dots = [...dayCell(renderTop(), today).querySelectorAll('i')].map(i => i.className)
    expect(dots).toEqual(['plan', 'sport-plan'])
  })

  it('a planned run that is done shows the run, not the plan', () => {
    const today = todayISO()
    useStore.setState({ S: { ...original, workouts: [], week: {}, dayPlan: {}, routines: [],
      runPlan: { [today]: { kind: 'run', km: 8, _ts: 1 } },
      activities: { a: { d: today, sport: 'run', min: 40, km: 8, src: 'garmin', _ts: 1 } } } })
    calendarSheet(today)
    const host = renderTop()
    expect(dayCell(host, today).querySelector('i').className).toBe('sport')
    expect(host.querySelector('.cal-legend').textContent).not.toContain('Planned run')
  })

  it('the day sheet shows the planned run and its numbers, with a check once done', () => {
    const day = addDaysISO(todayISO(), 2)
    useStore.setState({ S: { ...original, workouts: [], week: {}, dayPlan: {}, routines: [], activities: {},
      speedUnit: 'kmh', runPlan: { [day]: { kind: 'trail', name: 'Sortie longue', min: 120, km: 18, asc: 900, note: 'Z2', _ts: 1 } } } })
    dayOverrideSheet(day)
    let host = renderTop()
    const row = host.querySelector('[data-run-plan]')
    expect(row.textContent).toContain('Sortie longue')
    expect(row.textContent).toContain('Planned run')
    expect(row.textContent).toContain('18 km')
    expect(row.textContent).toContain('↑ 900 m')
    expect(row.textContent).toContain('Z2')
    expect(row.querySelector('.accent')).toBe(null)

    const today = todayISO()
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
    useUI.setState({ sheets: [] })
    useStore.setState({ S: { ...useStore.getState().S, runPlan: { [today]: { kind: 'run', _ts: 1 } }, activities: { a: { d: today, sport: 'run', min: 30, _ts: 1 } } } })
    dayOverrideSheet(today)
    host = renderTop()
    expect(host.querySelector('[data-run-plan]').textContent).toContain('Run')
    expect(host.querySelector('[data-run-plan] .accent')).toBeTruthy()
  })

  it('a day with no planned run has no such row', () => {
    useStore.setState({ S: { ...original, workouts: [], week: {}, dayPlan: {}, routines: [], activities: {}, runPlan: {} } })
    dayOverrideSheet(addDaysISO(todayISO(), 3))
    expect(renderTop().querySelector('[data-run-plan]')).toBe(null)
  })
})
