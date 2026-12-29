// set_bodyweight against a stand-in for the api (as run-tools.test.js does). The day rules are in
// frontend/src/lib/weigh-ins.test.js.
import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import { setBodyweight } from '../src/bodyweight-tools.js'
import { toolAllowed, ALL_TOOLS, TOOL_NEEDS } from '../src/server.js'
import { _resetWriteWindow } from '../src/write-tools.js'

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

const DOC = () => ({ unit: 'lb', targetW: 180, bodyweight: [
  { d: day(-2), w: 185.4, t: 1, ins: [{ id: 'aa1', at: '07:10', w: 185.4, t: 1 }] },
], workouts: [], routines: [], customEx: [], dayPlan: {}, week: {}, _wid: 'w-abc', _ts: 1 })
const run = params => setBodyweight.handler(params, { env: api.env })

describe('set_bodyweight', () => {
  beforeEach(async () => { api = await stubApi(DOC()) })

  test('adds today\'s weigh-in at the current time, in the profile unit', async () => {
    const r = await run({ weight: 184.26 })
    expect(r).toMatchObject({ saved: true, action: 'added', unit: 'lb', day: { date: day(0), weight: 184.3, delta_vs_goal: 4.3 } })
    expect(r.day.readings).toHaveLength(1)
    expect(r.day.readings[0].time).toMatch(/^\d{2}:\d{2}$/)
    expect(api.doc.bodyweight.map(b => b.d)).toEqual([day(-2), day(0)])
  })

  test('dry run saves nothing', async () => {
    const r = await run({ weight: 183, dry_run: true })
    expect(r).toMatchObject({ saved: false, dry_run: true, would_save: { action: 'added' } })
    expect(api.puts).toHaveLength(0)
  })

  test('a second weigh-in on a past day sits beside the first', async () => {
    const r = await run({ weight: 186, date: day(-2), time: '21:30' })
    expect(r.saved).toBe(true)
    expect(r.day.readings.map(x => x.time)).toEqual(['07:10', '21:30'])
    expect(r.day.weight).toBe(185.4)
  })

  test('corrects a reading by id, and removes one', async () => {
    const c = await run({ reading_id: 'aa1', date: day(-2), weight: 184.8 })
    expect(c).toMatchObject({ saved: true, action: 'corrected', day: { weight: 184.8, readings: [{ id: 'aa1', time: '07:10', weight: 184.8 }] } })
    const g = await run({ reading_id: 'aa1', date: day(-2), remove: true })
    expect(g).toMatchObject({ saved: true, action: 'removed', day: { weight: null, readings: [] } })
    expect(api.doc.bodyweight).toHaveLength(0)
  })

  test('refuses what it cannot do, saving nothing', async () => {
    expect(await run({})).toMatchObject({ saved: false, problems: [{ field: 'weight' }] })
    expect(await run({ remove: true, date: day(-2) })).toMatchObject({ saved: false, problems: [{ field: 'reading_id' }] })
    expect(await run({ weight: 180, date: day(3) })).toMatchObject({ saved: false, problems: [{ field: 'date' }] })
    expect(await run({ reading_id: 'zz9', date: day(-2), weight: 180 })).toMatchObject({ saved: false, problems: [{ field: 'reading_id' }] })
    expect(await run({ reading_id: 'aa1', date: day(-2) })).toMatchObject({ saved: false, problems: [{ field: 'weight/time' }] })
    expect(api.puts).toHaveLength(0)
  })
})

describe('set_bodyweight scope', () => {
  test('is registered and needs Body weight at apply', () => {
    expect(ALL_TOOLS.map(t => t.name)).toContain('set_bodyweight')
    expect(TOOL_NEEDS.set_bodyweight).toEqual(['bodyweight', 'apply'])
    expect(toolAllowed('set_bodyweight', { bodyweight: 'view' })).toBe(false)
    expect(toolAllowed('set_bodyweight', { bodyweight: 'apply' })).toBe(true)
  })
})
