// get_measurements and set_measurements against a stand-in for the api (as run-tools.test.js does).
// The storage rules are in frontend/src/lib/measurements.test.js.
import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import { getMeasurements, setMeasurements } from '../src/measurement-tools.js'
import { toolAllowed, ALL_TOOLS, TOOL_NEEDS } from '../src/server.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests } from '../src/state.js'

const TOKEN = 'tok.secret-value'
const UID = 'test-uid'
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const day = n => iso(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + n, 12))

let api
function stubApi(doc) {
  const s = { doc: structuredClone(doc), rev: 7, puts: [] }
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(401, { error: 'not signed in' })
    if (req.url === '/api/me') return send(200, { user: { id: UID, name: 'Carl' }, token: 'renewed.secret' })
    if (req.url === '/api/data' && req.method === 'GET') return send(200, { state: s.doc, rev: s.rev })
    if (req.url === '/api/data' && req.method === 'PUT') {
      let raw = ''
      for await (const c of req) raw += c
      const body = JSON.parse(raw)
      s.puts.push(body)
      if (body.baseRev !== s.rev) return send(409, { error: 'conflict', rev: s.rev, state: s.doc })
      s.doc = body.state
      s.rev++
      return send(200, { ok: true, rev: s.rev })
    }
    send(404, { error: 'not found' })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    s.server = server
    s.env = { OPENGYM_URL: `http://127.0.0.1:${server.address().port}`, OPENGYM_TOKEN: TOKEN }
    resolve(s)
  }))
}
afterEach(() => api?.server.close())
beforeEach(() => _resetWriteWindow())

const DOC = () => ({ unit: 'lb', bodyweight: [], workouts: [], routines: [], customEx: [], dayPlan: {}, week: {}, _wid: 'w-abc', _ts: 1,
  customMeasurements: [{ id: 'sk1', name: 'Skeletal muscle', enabled: true, unit: 'lb' }],
  measurements: [{ d: day(-3), t: 1, waist: 86.36, bodyFat: 16, other: [{ id: 'sk1', name: 'Skeletal muscle', value: 41.7, unit: 'lb' }] }] })
const run = params => setMeasurements.handler(params, { env: api.env })

describe('get_measurements', () => {
  beforeEach(async () => { api = await stubApi(DOC()) })
  test('reads values in the profile\'s units, and lists the fields', () => {
    _seedStateForTests(structuredClone(api.doc))
    const r = getMeasurements.handler({})
    expect(r.length_unit).toBe('in')
    expect(r.entries).toEqual([{ date: day(-3), values: { Waist: { value: 34, unit: 'in' }, 'Body fat': { value: 16, unit: '%' }, 'Skeletal muscle': { value: 91.9, unit: 'lb' } } }])
    expect(r.fields).toContainEqual({ key: 'other:sk1', name: 'Skeletal muscle', unit: 'lb', custom: true, shown: true })
  })
})

describe('set_measurements', () => {
  beforeEach(async () => { api = await stubApi(DOC()) })

  test('a scale report: built-in, own and new fields, the day\'s other values kept', async () => {
    const r = await run({ date: day(-3), note: 'Arboleaf', values: [
      { field: 'body fat', value: 15.2 },
      { field: 'Skeletal muscle', value: 92.2 },
      { field: 'Visceral fat', value: 8, unit: 'none' },
      { field: 'Protein', value: 19.2, unit: '%' },
    ] })
    expect(r).toMatchObject({ saved: true, created_fields: [{ name: 'Visceral fat', unit: 'none' }, { name: 'Protein', unit: '%' }] })
    expect(r.day.values).toMatchObject({ Waist: { value: 34 }, 'Body fat': { value: 15.2 }, 'Skeletal muscle': { value: 92.2, unit: 'lb' }, 'Visceral fat': { value: 8, unit: null }, Protein: { value: 19.2, unit: '%' } })
    expect(r.day.note).toBe('Arboleaf')
    expect(api.doc.measurements).toHaveLength(1)
    expect(api.doc.customMeasurements.map(c => c.name)).toEqual(['Skeletal muscle', 'Visceral fat', 'Protein'])
    expect(api.doc.measurementEnabled).toContain('bodyFat')
    const sk = api.doc.measurements[0].other.find(o => o.id === 'sk1')
    expect(sk.value).toBeCloseTo(92.2 / 2.2046226218, 3)
  })

  test('dry run saves nothing, and a new day is its own entry', async () => {
    const r = await run({ values: [{ field: 'Waist', value: 33.5 }], dry_run: true })
    expect(r).toMatchObject({ saved: false, dry_run: true, would_save: { day: { values: { Waist: { value: 33.5, unit: 'in' } } } } })
    expect(api.puts).toHaveLength(0)
    const s = await run({ values: [{ field: 'Waist', value: 33.5 }] })
    expect(s.saved).toBe(true)
    expect(api.doc.measurements.map(e => e.d)).toEqual([day(-3), day(0)])
  })

  test('null clears a value; clearing the last one removes the day', async () => {
    await run({ date: day(-3), values: [{ field: 'Waist', value: null }, { field: 'Body fat', value: null }] })
    expect(api.doc.measurements).toHaveLength(1)
    await run({ date: day(-3), values: [{ field: 'Skeletal muscle', value: null }] })
    expect(api.doc.measurements).toHaveLength(0)
  })

  test('refuses an unknown field without a unit, a bad value or a future day, saving nothing', async () => {
    const a = await run({ values: [{ field: 'Metabolic age', value: 57 }] })
    expect(a).toMatchObject({ saved: false, problems: [{ field: 'Metabolic age' }] })
    expect(a.problems[0].known).toContain('Skeletal muscle')
    expect(await run({ values: [{ field: 'Body fat', value: 140 }] })).toMatchObject({ saved: false, problems: [{ field: 'Body fat' }] })
    expect(await run({ date: day(2), values: [{ field: 'Waist', value: 34 }] })).toMatchObject({ saved: false, problems: [{ field: 'date' }] })
    expect(api.puts).toHaveLength(0)
  })

  test('scopes', () => {
    expect(ALL_TOOLS.map(t => t.name)).toEqual(expect.arrayContaining(['get_measurements', 'set_measurements']))
    expect(TOOL_NEEDS.set_measurements).toEqual(['measurements', 'apply'])
    expect(toolAllowed('get_measurements', { measurements: 'view' })).toBe(true)
    expect(toolAllowed('set_measurements', { measurements: 'view' })).toBe(false)
  })
})
