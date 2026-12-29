/* Body measurements: get_measurements reads the check-ins, set_measurements writes one day's.
   One entry per day in S.measurements (frontend/src/lib/measurements.js): the built-in fields
   (lengths stored in cm, body fat in %, blood pressure in mmHg, pulse in bpm) and the profile's own
   fields (S.customMeasurements: { id, name, unit }), whose readings ride in the entry's `other`.
   Values go in and out in the units the profile shows them in, never the stored ones. Writing
   saves through the openGym api like the plan's tools (routine-tools.js writePlan). */
import crypto from 'node:crypto'
import { z } from 'zod'
import { isoDate, noState, todayIso } from './tools.js'
import { getState } from './state.js'
import { writePlan } from './routine-tools.js'
import {
  MEASUREMENT_FIELDS, MEASUREMENT_NOTE_MAX, CUSTOM_MEASUREMENT_UNITS, DEFAULT_MEASUREMENT_KEYS,
  lengthUnitOf, measurementUnit, toMeasurementDisplay, fromMeasurementDisplay, normalizeMeasurementEntry,
  emptyMeasurement, measurementValue, measurementEntryHasValues, inMeasurementRange,
} from '../../frontend/src/lib/measurements.js'

const MAX_VALUES = 40
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim()

// Every field the profile has, built-in and its own, with the unit a value is given in.
function fieldsOf(S) {
  const lu = lengthUnitOf(S)
  const enabled = new Set(Array.isArray(S.measurementEnabled) ? S.measurementEnabled : DEFAULT_MEASUREMENT_KEYS)
  const builtins = MEASUREMENT_FIELDS.map(f => ({ key: f.key, name: f.label, unit: measurementUnit(lu, f), custom: false, shown: enabled.has(f.key), def: f }))
  const custom = (Array.isArray(S.customMeasurements) ? S.customMeasurements : []).filter(c => c && c.id)
    .map(c => ({ key: 'other:' + c.id, name: c.name, unit: measurementUnit(lu, c), custom: true, shown: c.enabled !== false, def: c }))
  return [...builtins, ...custom]
}

const findField = (fields, name) => {
  const n = norm(name)
  return fields.find(f => f.key === name || norm(f.key) === n || norm(f.name) === n) || null
}

const entryView = (S, e, fields) => {
  const values = {}
  for (const f of fields) {
    const raw = measurementValue(e, f.key)
    if (raw != null) values[f.name] = { value: toMeasurementDisplay(raw, lengthUnitOf(S), f.def), unit: f.unit === 'none' ? null : f.unit }
  }
  return { date: e.d, values, ...(e.note ? { note: e.note } : {}) }
}

export const getMeasurements = {
  name: 'get_measurements',
  description: 'Get the body-measurement log: one check-in per day, each with its values (built-in fields such as waist, hips, arms, body fat %, blood pressure, and the profile\'s own fields such as "Skeletal muscle" or "Visceral fat"), in the units the profile shows them in (lengths in cm or in, masses in kg or lb as the field says, % as %, plain numbers without a unit). `fields` lists every field the profile has, with its key, unit and whether it is shown in the logging form.',
  schema: {
    from: isoDate().optional().describe('Inclusive start date YYYY-MM-DD.'),
    to: isoDate().optional().describe('Inclusive end date YYYY-MM-DD. Defaults to today.'),
  },
  handler: ({ from, to }) => {
    const S = getState()
    if (!S) return noState()
    const fields = fieldsOf(S)
    const hi = to || todayIso()
    const entries = (Array.isArray(S.measurements) ? S.measurements : [])
      .filter(e => e && e.d && (!from || e.d >= from) && e.d <= hi)
      .map(e => normalizeMeasurementEntry(e, S.customMeasurements || []))
      .sort((a, b) => a.d.localeCompare(b.d))
    return {
      length_unit: lengthUnitOf(S),
      fields: fields.map(f => ({ key: f.key, name: f.name, unit: f.unit === 'none' ? null : f.unit, custom: f.custom, shown: f.shown })),
      count: entries.length,
      entries: entries.map(e => entryView(S, e, fields)),
    }
  },
}

export const setMeasurements = {
  name: 'set_measurements',
  description: `Record body measurements for one day, e.g. a smart-scale report. Each value names a field (its key or name from get_measurements \`fields\`; "Body fat" is the built-in percent) and is given in that field's unit. A field the profile does not have yet is created as one of its own when the value says its \`unit\` (${CUSTOM_MEASUREMENT_UNITS.join(', ')}; "none" for a score or a count such as visceral fat or metabolic age); without a unit it is refused, so nothing gets a wrong unit. The day's other values stay as they are; \`value: null\` clears one. Body weight is not a measurement: use set_bodyweight. Call get_measurements first, and dry_run: true to show the user what will be saved (and which fields will be created).`,
  schema: {
    date: isoDate().optional().describe('The day YYYY-MM-DD. Defaults to today.'),
    values: z.array(z.object({
      field: z.string().min(1).max(60).describe('A field key or name (get_measurements fields), or the name of a new field.'),
      value: z.number().nullable().describe('In the field\'s unit. null clears the field for that day.'),
      unit: z.enum(CUSTOM_MEASUREMENT_UNITS).optional().describe('Only to create a field the profile does not have: its unit.'),
    })).min(1).max(MAX_VALUES),
    note: z.string().max(MEASUREMENT_NOTE_MAX).optional().describe('The check-in\'s note ("Arboleaf scale, morning"). Replaces the day\'s note.'),
    dry_run: z.boolean().optional().describe('Build and return the preview without saving anything.'),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const d = p.date || todayIso()
    if (d > todayIso()) return { saved: false, problems: [{ field: 'date', problem: 'a measurement cannot be on a day still to come' }] }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      change: S => {
        if (!Array.isArray(S.customMeasurements)) S.customMeasurements = []
        if (!Array.isArray(S.measurements)) S.measurements = []
        const lu = lengthUnitOf(S)
        let fields = fieldsOf(S)
        const problems = [], created = [], set = []
        // Fields first, so a value for a new field finds it.
        for (const v of p.values) {
          if (findField(fields, v.field)) continue
          if (!v.unit) { problems.push({ field: v.field, problem: 'no such field: give its `unit` to create it, or use one of the names in `known`' }); continue }
          const name = v.field.trim().slice(0, 60)
          S.customMeasurements.push({ id: crypto.randomBytes(5).toString('hex'), name, enabled: true, unit: v.unit })
          created.push({ name, unit: v.unit })
          fields = fieldsOf(S)
        }
        const old = S.measurements.find(e => e && e.d === d)
        const entry = old ? normalizeMeasurementEntry(old, S.customMeasurements) : emptyMeasurement(d, S.customMeasurements)
        for (const v of p.values) {
          const f = findField(fields, v.field)
          if (!f) continue
          let stored = null
          if (v.value != null) {
            stored = fromMeasurementDisplay(v.value, lu, f.def)
            if (stored == null || !inMeasurementRange(f.key, stored)) { problems.push({ field: f.name, problem: `${v.value} is not a ${f.unit === 'none' ? 'value' : f.unit + ' value'} this field takes` }); continue }
          }
          if (f.custom) {
            const id = f.key.slice(6)
            const row = entry.other.find(o => o.id === id)
            if (row) { row.value = stored; if (f.def.unit) row.unit = f.def.unit }
            else entry.other.push({ id, name: f.name, value: stored, ...(f.def.unit ? { unit: f.def.unit } : {}) })
          } else {
            entry[f.key] = stored
            if (stored != null && !(S.measurementEnabled || DEFAULT_MEASUREMENT_KEYS).includes(f.key)) {
              S.measurementEnabled = [...(Array.isArray(S.measurementEnabled) ? S.measurementEnabled : DEFAULT_MEASUREMENT_KEYS), f.key]
            }
          }
          set.push(f.name)
        }
        if (problems.length) return { problems: problems.map(x => ({ ...x, known: fields.map(f => f.name) })) }
        if (p.note !== undefined) { const n = p.note.trim(); if (n) entry.note = n; else delete entry.note }
        entry.d = d
        // When the check-in was last saved: the newer copy of a day wins a sync merge.
        entry.t = Date.now()
        S.measurements = S.measurements.filter(e => !(e && e.d === d))
        if (measurementEntryHasValues(entry) || entry.note) S.measurements.push(entry)
        S.measurements.sort((a, b) => String(a.d).localeCompare(String(b.d)))
        return { d, created, set, fields, what: `measurements ${d}` }
      },
      view: (S, out) => {
        const e = S.measurements.find(x => x && x.d === out.d)
        return { date: out.d, created_fields: out.created, set: out.set, day: e ? entryView(S, e, out.fields) : { date: out.d, values: {} } }
      },
    })
  },
}

export const MEASUREMENT_TOOLS = [getMeasurements, setMeasurements]
