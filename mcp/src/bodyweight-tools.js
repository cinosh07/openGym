/* The body-weight log, written: set_bodyweight adds a weigh-in, corrects one or removes one.
   It saves through the openGym api like the plan's tools (routine-tools.js writePlan) and changes
   S.bodyweight with the app's own rules (frontend/src/lib/weigh-ins.js): one entry per day, its
   readings under `ins`, the day's `w` the one the profile's daily-value setting picks. */
import { z } from 'zod'
import { isoDate, todayIso } from './tools.js'
import { writePlan } from './routine-tools.js'
import { addWeighIn, editWeighIn, removeWeighIn, readingsOf, dailyModeOf, timeOf, cleanTime } from '../../frontend/src/lib/weigh-ins.js'

// A weight no one weighs, in either unit (kg 9 to 318, lb 20 to 700): a typo, not a weigh-in.
const W_MIN = 20
const W_MAX = 700
const hhmm = () => z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour')

const dayView = (S, d) => {
  const b = (S.bodyweight || []).find(x => x && x.d === d)
  if (!b) return { date: d, weight: null, readings: [] }
  const goal = S.targetW || null
  return {
    date: d,
    weight: b.w,
    delta_vs_goal: goal != null ? Math.round((b.w - goal) * 10) / 10 : null,
    readings: readingsOf(b).map(r => ({ id: r.id, time: r.at || null, weight: r.w, ...(r.src ? { source: r.src } : {}) })),
  }
}

export const setBodyweight = {
  name: 'set_bodyweight',
  description: 'Change the body-weight log. Three uses: (1) add a weigh-in: `weight`, and `date` / `time` when it is not now (a weigh-in at the same time of the same day is corrected instead of doubled); (2) correct one: `reading_id` (from get_bodyweight entries[].readings[].id) with the `date` it is on and the new `weight` and/or `time`; (3) remove one: `reading_id`, `date` and `remove: true`. The weight is in the profile\'s unit (get_bodyweight `unit`: kg or lb), rounded to 0.1. A day keeps several weigh-ins; its weight is the one the profile\'s daily-value setting picks (first, average or last). Call get_bodyweight first to see the day, and use dry_run: true when you had to interpret anything.',
  schema: {
    weight: z.number().min(W_MIN).max(W_MAX).optional().describe('The weight, in the profile\'s unit (kg or lb). Required to add one.'),
    date: isoDate().optional().describe('The day YYYY-MM-DD. Defaults to today. For a correction or a removal: the day the reading is on.'),
    time: hhmm().optional().describe('Local time of the weigh-in, HH:MM. Defaults to now for today; a past day without a time gets none.'),
    reading_id: z.string().min(1).max(40).optional().describe('The reading to correct or remove (get_bodyweight readings[].id).'),
    remove: z.boolean().optional().describe('With reading_id: remove that reading. The last reading of a day removes the day.'),
    dry_run: z.boolean().optional().describe('Build and return the preview without saving anything.'),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const today = todayIso()
    const d = p.date || today
    if (p.remove && !p.reading_id) return { saved: false, problems: [{ field: 'reading_id', problem: 'removing needs the reading\'s id (get_bodyweight readings[].id)' }] }
    if (!p.reading_id && p.weight == null) return { saved: false, problems: [{ field: 'weight', problem: 'adding a weigh-in needs a weight' }] }
    if (!p.reading_id && d > today) return { saved: false, problems: [{ field: 'date', problem: 'a weigh-in cannot be on a day still to come' }] }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      change: S => {
        const mode = dailyModeOf(S)
        const now = Date.now()
        if (p.reading_id) {
          const day = (S.bodyweight || []).find(b => b && b.d === d)
          const has = day && readingsOf(day).some(r => r.id === String(p.reading_id))
          if (!has) return { problems: [{ field: 'reading_id', problem: `no reading ${p.reading_id} on ${d}`, readings: day ? dayView(S, d).readings : [] }] }
          if (p.remove) {
            removeWeighIn(S, d, p.reading_id, now, mode)
            return { action: 'removed', d, what: `weigh-in ${d} removed` }
          }
          if (p.weight == null && p.time == null) return { problems: [{ field: 'weight/time', problem: 'say what to correct: a new weight, a new time, or both' }] }
          editWeighIn(S, d, p.reading_id, { ...(p.weight != null ? { w: p.weight } : {}), ...(p.time != null ? { at: cleanTime(p.time) } : {}) }, now, mode)
          return { action: 'corrected', d, id: String(p.reading_id), what: `weigh-in ${d} corrected` }
        }
        const at = p.time || (d === today ? timeOf(now) : null)
        const r = addWeighIn(S, { d, at, w: p.weight, t: now }, mode)
        if (!r) return { problems: [{ field: 'weight', problem: 'not a weight' }] }
        return { action: 'added', d, id: r.id, what: `weigh-in ${d} added` }
      },
      view: (S, out) => ({ action: out.action, unit: S.unit || 'kg', ...(out.id ? { reading_id: out.id } : {}), day: dayView(S, out.d) }),
    })
  },
}

export const BODYWEIGHT_TOOLS = [setBodyweight]
