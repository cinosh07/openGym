import { describe, it, expect } from 'vitest'
import { setActivityReview } from './activity-review.js'
import { readActivity, readReview, withActivity, REVIEW_TEXT_MAX } from './activities.js'
import { mergeGarminActivities } from './activities-garmin.js'
import { runReview } from '../../../api/run-today.js'

const NOW = Date.parse('2026-11-24T21:00:00Z')
const S = () => ({ activities: {
  a: { d: '2026-11-24', sport: 'trail', min: 70, km: 10, at: Date.parse('2026-11-24T12:00:00Z'), note: 'jambes lourdes', src: 'garmin', gid: '9', _ts: 1 },
  b: { d: '2026-11-24', sport: 'ride', min: 60, _ts: 1 },
} })

describe('the review of a run', () => {
  it('is written in its own field and never touches the note', () => {
    const s = S()
    const r = setActivityReview(s, 'a', { text: '  Belle sortie, Z2 tenue.  ', model: 'claude-opus-5-5', session_date: '2026-11-24' }, NOW)
    expect(r).toEqual({ activity_id: 'a', review: { text: 'Belle sortie, Z2 tenue.', generated_at: '2026-11-24T21:00:00.000Z', model: 'claude-opus-5-5', session_date: '2026-11-24' }, previous: null })
    expect(s.activities.a).toMatchObject({ note: 'jambes lourdes', gid: '9', km: 10, _ts: NOW, review: r.review })
  })
  it('replaces the old one and says what it was; an empty text clears it, note kept', () => {
    const s = S()
    setActivityReview(s, 'a', { text: 'v1', model: 'm' }, NOW)
    const r2 = setActivityReview(s, 'a', { text: 'v2', model: 'm' }, NOW + 1)
    expect(r2.previous.text).toBe('v1')
    expect(readActivity(s.activities.a).review.text).toBe('v2')
    const cleared = setActivityReview(s, 'a', { text: '' }, NOW + 2)
    expect(cleared.review).toBe(null)
    expect(s.activities.a.review).toBeUndefined()
    expect(s.activities.a.note).toBe('jambes lourdes')
  })
  it('says what is wrong instead of guessing', () => {
    const s = S()
    expect(setActivityReview(s, 'nope', { text: 'x', model: 'm' }).problems[0].field).toBe('activity_id')
    expect(setActivityReview(s, 'a', { text: 'x' }).problems[0].field).toBe('model')
    expect(setActivityReview(s, 'a', { text: 'x'.repeat(REVIEW_TEXT_MAX + 1), model: 'm' }).problems[0].field).toBe('text')
    expect(setActivityReview(s, 'a', { text: 'x', model: 'm', session_date: 'demain' }).problems[0].field).toBe('session_date')
    expect(setActivityReview(s, 'a', { model: 'm' }).problems[0].field).toBe('text')
    expect(s.activities.a.review).toBeUndefined()
  })
  it('a removed activity takes no review', () => {
    const s = S()
    s.activities = withActivity(s.activities, 'a', null, 5)
    expect(setActivityReview(s, 'a', { text: 'x', model: 'm' }).problems[0].field).toBe('activity_id')
  })
  it('survives a Garmin re-import and an edit that keeps the entry', () => {
    const s = S()
    setActivityReview(s, 'a', { text: 'gardé', model: 'm' }, NOW)
    mergeGarminActivities(s, [{ id: 9, date: '2026-11-24', start: '2026-11-24 07:00:00', type: 'trail_running', km: 10, hours: 1.2, avg_hr: 150 }], { now: NOW + 5 })
    expect(readActivity(s.activities.a).review.text).toBe('gardé')
    const edited = withActivity(s.activities, 'a', { ...readActivity(s.activities.a), min: 75 }, NOW + 6)
    expect(readActivity(edited.a).review.text).toBe('gardé')
  })
  it('reads back only a usable review', () => {
    expect(readReview({ text: '  ' })).toBe(null)
    expect(readReview('hello')).toBe(null)
    expect(readReview({ text: 'ok', generated_at: 'pas une date', model: 5, session_date: 'x' })).toEqual({ text: 'ok', generated_at: null, model: null, session_date: null })
  })
})

describe('the token endpoint\'s review', () => {
  it('the most recent run or trail run of the day that has one', () => {
    const s = S()
    s.activities.c = { d: '2026-11-24', sport: 'run', min: 20, at: Date.parse('2026-11-24T22:00:00Z'), _ts: 1 }
    setActivityReview(s, 'a', { text: 'Bilan du trail', model: 'm', session_date: '2026-11-24' }, NOW)
    expect(runReview(s, '2026-11-24')).toEqual({ date: '2026-11-24', review: { activity_id: 'a', title: null, sport: 'trail', text: 'Bilan du trail', generated_at: '2026-11-24T21:00:00.000Z', session_date: '2026-11-24' } })
    setActivityReview(s, 'c', { text: 'Bilan du soir', model: 'm' }, NOW + 1)
    expect(runReview(s, '2026-11-24').review).toMatchObject({ activity_id: 'c', text: 'Bilan du soir', session_date: null })
  })
  it('null on a day with no reviewed run; a ride does not count', () => {
    const s = S()
    s.activities.b.review = { text: 'vélo', generated_at: '2026-11-24T21:00:00Z', model: 'm' }
    expect(runReview(s, '2026-11-24')).toEqual({ date: '2026-11-24', review: null })
    expect(runReview({}, '2026-11-25')).toEqual({ date: '2026-11-25', review: null })
  })
})
