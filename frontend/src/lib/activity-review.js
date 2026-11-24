// Writing the review of a session (S.activities[id].review), for the MCP server's
// set_activity_review tool and the Pi script that asks Claude for a review after a run. Pure and
// beside its test. The review is its own field: writing or clearing it never touches the user's note.
import { readActivity, withActivity, readReview, REVIEW_TEXT_MAX, REVIEW_MODEL_MAX } from './activities.js'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const clean = v => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '')

/**
 * Sets the review of activity `id` (mutates S). An empty text clears it. →
 * { activity_id, review, previous } or { problems: [{ field, problem }] }.
 */
export function setActivityReview(S, id, { text, model, session_date = null } = {}, now = Date.now()) {
  const problems = []
  const cur = readActivity(S?.activities?.[id])
  if (!cur) problems.push({ field: 'activity_id', problem: 'no such activity (list_activities has the ids)' })
  if (typeof text !== 'string') problems.push({ field: 'text', problem: 'the review, as text (empty clears it)' })
  const body = clean(text)
  if (body.length > REVIEW_TEXT_MAX) problems.push({ field: 'text', problem: `${body.length} characters, at most ${REVIEW_TEXT_MAX}` })
  const m = clean(model)
  if (body && !m) problems.push({ field: 'model', problem: 'the model that wrote it (a short name)' })
  if (m.length > REVIEW_MODEL_MAX) problems.push({ field: 'model', problem: `at most ${REVIEW_MODEL_MAX} characters` })
  if (session_date != null && !ISO.test(String(session_date))) problems.push({ field: 'session_date', problem: 'YYYY-MM-DD or null' })
  if (problems.length) return { problems }
  const previous = cur.review || null
  const { review: _old, ...rest } = cur
  const review = body ? readReview({ text: body, model: m, generated_at: new Date(now).toISOString(), session_date }) : null
  S.activities = withActivity(S.activities, id, review ? { ...rest, review } : rest, now)
  return { activity_id: id, review, previous }
}
