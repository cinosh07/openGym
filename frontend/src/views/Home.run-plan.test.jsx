// @vitest-environment happy-dom
// Planned runs (lib/run-plan.js) on Home: a dot under their day in the week strip, beside a planned
// gym session's when both fall on one day, and today's run named on the today row.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { todayISO, isoOf } from '../lib/format.js'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const routines = [{ id: 'A', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }]
const mountWith = patch => {
  useStore.setState(s => ({ S: { ...s.S, routines, workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, queue: null, rotation: null, scheduleMode: null, weekStart: 1, activities: {}, runPlan: {}, ...patch }, user: null }))
  act(() => root.render(<Home />))
}
const todayCell = () => [...host.querySelectorAll('.wday')].find(d => d.classList.contains('today'))
const dotsOf = el => [...el.querySelectorAll('.dot')].map(d => d.className)

describe('planned runs on Home', () => {
  it('a run planned today has its dot and is named on the today row', () => {
    mountWith({ runPlan: { [todayISO()]: { kind: 'trail', name: 'Longue Z2', min: 100, _ts: 1 } } })
    expect(dotsOf(todayCell())).toEqual(['dot sport-plan'])
    const row = host.querySelector('.today-row')
    expect(row.textContent).toContain('Longue Z2')
    expect(row.textContent).toContain('Planned run')
    expect(row.textContent).not.toContain('Rest day')
  })
  it('a gym session and a run on the same day: both dots, the gym session on the row', () => {
    const wd = new Date(todayISO() + 'T12:00:00').getDay()
    mountWith({ week: { [wd]: ['A'] }, runPlan: { [todayISO()]: { kind: 'run', _ts: 1 } } })
    expect(dotsOf(todayCell())).toEqual(['dot plan', 'dot sport-plan'])
    expect(host.querySelector('.today-row').textContent).toContain('Push')
  })
  it('once a run is logged that day, the dot is the run\'s and the row is back to rest', () => {
    mountWith({ runPlan: { [todayISO()]: { kind: 'run', _ts: 1 } }, activities: { a: { d: todayISO(), sport: 'run', min: 30, _ts: 1 } } })
    expect(dotsOf(todayCell())).toEqual(['dot sport'])
    expect(host.querySelector('.today-row').textContent).toContain('Rest day')
  })
  it('no run planned: no run dot', () => {
    mountWith({})
    expect(dotsOf(todayCell())).toEqual(['dot'])
  })
})
void isoOf
