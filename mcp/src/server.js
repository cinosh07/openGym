/* The tools as one MCP server, for either transport: stdio (index.js) and Streamable HTTP
   (http.js). With a scoped token's `scopes`, only the tools it can use are listed: a token that
   may only see workouts gets no plan tools and no write tools. The api checks every read and
   write again on its side (api/tokens.js); this list is so a client does not offer what would
   only be refused. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TOOLS } from './tools.js'
import { WRITE_TOOLS } from './write-tools.js'
import { ROUTINE_TOOLS } from './routine-tools.js'
import { EXERCISE_TOOLS } from './exercise-tools.js'
import { NOTE_TOOLS } from './note-tools.js'
import { RUN_TOOLS } from './run-tools.js'
import { SESSION_TOOLS } from './session-tools.js'
import { BODYWEIGHT_TOOLS } from './bodyweight-tools.js'
import { MEASUREMENT_TOOLS } from './measurement-tools.js'

export const VERSION = '0.2.0'
export const ALL_TOOLS = [...TOOLS, ...WRITE_TOOLS, ...ROUTINE_TOOLS, ...EXERCISE_TOOLS, ...NOTE_TOOLS, ...RUN_TOOLS, ...SESSION_TOOLS, ...BODYWEIGHT_TOOLS, ...MEASUREMENT_TOOLS]

// What each tool needs of a scoped token: [category, level] (api/tokens.js TOKEN_CATEGORIES).
export const TOOL_NEEDS = {
  list_routines: ['plans', 'view'], get_routine: ['plans', 'view'], preview_session: ['plans', 'view'],
  get_week_plan: ['plans', 'view'], get_programme: ['plans', 'view'],
  list_workouts: ['workouts', 'view'], get_workout: ['workouts', 'view'], estimate_1rm: ['workouts', 'view'],
  muscle_balance: ['workouts', 'view'], get_bodyweight: ['bodyweight', 'view'],
  // The library is not the user's data: any token that may see workouts or plans gets it.
  search_exercises: [['workouts', 'view'], ['plans', 'view']],
  log_workout: ['workouts', 'apply'],
  create_routine: ['plans', 'apply'], update_routine: ['plans', 'apply'], delete_routine: ['plans', 'apply'],
  // The profile's own exercises (customEx) belong to both Workouts and Plans (api/tokens.js KEY_CATEGORY).
  create_exercise: [['plans', 'apply'], ['workouts', 'apply']],
  get_notes: ['notes', 'view'], set_exercise_note: ['notes', 'apply'], set_day_note: ['notes', 'apply'],
  // Runs are activities, which a token holds under Workouts; a planned run is part of the plan.
  list_activities: ['workouts', 'view'], get_run_summary: ['workouts', 'view'],
  log_activity: ['workouts', 'apply'], import_garmin_activities: ['workouts', 'apply'], set_run_plan: ['plans', 'apply'],
  // Structured sessions (the steps a watch runs) are plan; linking a run to one changes the run.
  get_run_session: ['plans', 'view'], set_run_session: ['plans', 'apply'], link_activity_to_session: ['workouts', 'apply'],
  set_activity_review: ['workouts', 'apply'],
  set_bodyweight: ['bodyweight', 'apply'],
  get_measurements: ['measurements', 'view'], set_measurements: ['measurements', 'apply'],
}
const RANK = { off: 0, view: 1, apply: 2 }
const WRITES = new Set(['log_workout', 'create_routine', 'update_routine', 'delete_routine', 'create_exercise', 'set_exercise_note', 'set_day_note', 'log_activity', 'import_garmin_activities', 'set_run_plan', 'set_run_session', 'link_activity_to_session', 'set_activity_review', 'set_bodyweight', 'set_measurements'])

/** Whether a token holding `scopes` can use tool `name`. No scopes (the data folder, a paired
 *  session): every tool. A tool not in TOOL_NEEDS is never offered to a scoped token. */
export function toolAllowed(name, scopes) {
  if (!scopes) return true
  const need = TOOL_NEEDS[name]
  if (!need) return false
  const alternatives = Array.isArray(need[0]) ? need : [need]
  return alternatives.some(([cat, lv]) => (RANK[scopes[cat]] || 0) >= RANK[lv])
}

/* What the assistant reads once when it connects (MCP `instructions`): how the tools fit together,
   so Claude, ChatGPT or Gemini plan with the library's ids and ask before they write. */
export const INSTRUCTIONS = [
  'openGym is the user\'s own gym tracker: their routines, weekly plan, logged workouts and body weight.',
  'Read before you advise: list_routines and get_week_plan for the plan, list_workouts and estimate_1rm for how training went, muscle_balance for what is under- or over-trained.',
  'To build or change a plan, find each exercise with search_exercises and pass its id, then call create_routine or update_routine with dry_run: true, show the user the preview and save only after they agree.',
  'To log a session the user describes, use log_workout (dry_run first if you had to guess anything).',
  'If an exercise they need is not in the library, search under two or three names first, and only then offer create_exercise.',
  'Notes: get_notes reads the standing notes on exercises and the notes on days; set_exercise_note and set_day_note write them (read first, so you do not overwrite what the user wrote). A routine\'s own tip on an exercise goes in the routine\'s `note` instead.',
  'Running: set_activity_review writes the spoken review of a run (its own field, never the user note). list_activities and get_run_summary read runs, trail runs and other sport (km, climb in metres, heart rate and zones; they are not gym workouts); get_week_plan shows the planned runs in `runs`. set_run_plan plans a simple one for a date, get_run_session and set_run_session read and write a structured one (named steps with heart-rate targets and repeated blocks, which the Trail Coach app sends to the watch), log_activity files one the user describes, import_garmin_activities brings in the Garmin collector\'s records (safe to repeat).',
  'Body weight: get_bodyweight reads the weigh-ins (each reading with its id), set_bodyweight adds one, corrects one or removes one (dry_run first if you had to guess anything). get_measurements and set_measurements read and write body measurements (tape measures, body fat, blood pressure, and the user\'s own fields such as a smart scale\'s skeletal muscle or visceral fat, created on the way when the user agrees).',
  'Weights are in the profile\'s unit (kg or lb) unless you say otherwise. Deleting needs the user\'s explicit yes.',
  'A tool that is missing was not granted: the user picks what you may see and change when they connect openGym.',
].join(' ')

/** A McpServer with the tools `scopes` allow. `around(fn)` runs each call (the HTTP server puts
 *  the request's profile around it). */
export function buildServer({ scopes = null, around = fn => fn() } = {}) {
  // `name` is the id clients key tools by (mcp__opengym__…); `title` is what a client shows.
  const server = new McpServer({ name: 'opengym', title: 'openGym', version: VERSION, websiteUrl: 'https://opengym.ch' }, { instructions: INSTRUCTIONS })
  for (const t of ALL_TOOLS) {
    if (!toolAllowed(t.name, scopes)) continue
    const annotations = WRITES.has(t.name)
      ? { readOnlyHint: false, destructiveHint: t.name === 'delete_routine', idempotentHint: t.name === 'log_workout', openWorldHint: false }
      : { readOnlyHint: true, openWorldHint: false }
    server.tool(t.name, t.description, t.schema, annotations, async params => {
      try {
        const result = await around(() => t.handler(params || {}))
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
      }
    })
  }
  return server
}
