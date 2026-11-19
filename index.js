import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/* Host half: today's focused-usage counter and the settings behind it.
   The Web port changes between launches, and localStorage is scoped to one
   origin, so the daily total would reset with every new port. Keeping the
   record on disk (and merging concurrent tabs by the larger counter) makes the
   day survive port changes, restarts and browser-profile switches.

   The peak/off-peak price surface now lives in @yuyukawa1/dsh-peak-scheduler;
   this half no longer probes the pricing page or the holiday calendar. */

export const name = 'dsh-health-usage'
export const inject = ['webServer']

export const STATE_ROUTE = '/dsh-health-usage/state'

const LIMIT_MIN_MINUTES = 30
const LIMIT_MAX_MINUTES = 720
const TOKEN_ALERT_MIN_MILLION = 1
const TOKEN_ALERT_MAX_MILLION = 10000
const MAX_USAGE_SECONDS = 24 * 60 * 60
const MAX_STATE_BYTES = 8 * 1024

function profileDir() {
  return (
    process.env.DSH_PROFILE_DIR ??
    join(homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE ?? 'desktop')
  )
}

function usageStatePath() {
  return join(profileDir(), 'data', 'dsh-health-usage', 'state.json')
}

function readUsageState() {
  try {
    const parsed = JSON.parse(readFileSync(usageStatePath(), 'utf8'))
    return normalizeUsageState(parsed)
  } catch {
    return null
  }
}

function writeUsageState(next) {
  try {
    const path = usageStatePath()
    mkdirSync(dirname(path), { recursive: true })
    const temporary = path + '.tmp'
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(temporary, path)
  } catch {
    /* Keep the page working on a read-only profile. */
  }
}

function clampInteger(value, minimum, maximum) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(maximum, Math.max(minimum, Math.round(number)))
}

export function normalizeUsageState(payload) {
  if (!payload || typeof payload !== 'object') return null
  const day =
    typeof payload.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.day)
      ? payload.day
      : null
  const usedSec = clampInteger(payload.usedSec, 0, MAX_USAGE_SECONDS)
  if (day === null || usedSec === null) return null
  const settings = payload.settings && typeof payload.settings === 'object' ? payload.settings : {}
  return {
    day,
    usedSec,
    ackedThroughSec: clampInteger(payload.ackedThroughSec, 0, MAX_USAGE_SECONDS) ?? 0,
    dismissed: payload.dismissed === true,
    settings: {
      timerEnabled: settings.timerEnabled !== false,
      limitMinutes: clampInteger(settings.limitMinutes, LIMIT_MIN_MINUTES, LIMIT_MAX_MINUTES) ?? 180,
      preIntervalMinutes: clampInteger(settings.preIntervalMinutes, 10, 180) ?? 60,
      /* One session-token nudge per configured step; 100 means 100M tokens. */
      tokenAlertEnabled: settings.tokenAlertEnabled !== false,
      tokenAlertMillion: clampInteger(
        settings.tokenAlertMillion,
        TOKEN_ALERT_MIN_MILLION,
        TOKEN_ALERT_MAX_MILLION,
      ) ?? 100,
    },
    /* Set by the client only when the user changes a setting. Periodic state
       flushes leave it out, so a tab cannot revert a deliberate change. */
    settingsChangedAt: clampInteger(payload.settingsChangedAt, 0, 4102444800000) ?? 0,
    updatedAt: Date.now(),
  }
}

/* Two tabs post the same Host file; keep the same day's counters monotonic so a
   tab that counted fewer seconds cannot lower the shared total. Settings follow
   the newest deliberate change: a plain state flush carries no timestamp and is
   ignored unless neither side has one (older clients). */
export function mergeUsageState(existing, incoming) {
  if (!existing || existing.day !== incoming.day) return incoming
  const existingStamp = Number(existing.settingsChangedAt) || 0
  const incomingStamp = Number(incoming.settingsChangedAt) || 0
  const takeIncoming =
    incomingStamp > existingStamp || (incomingStamp === 0 && existingStamp === 0)
  return {
    day: incoming.day,
    usedSec: Math.max(existing.usedSec, incoming.usedSec),
    ackedThroughSec: Math.max(existing.ackedThroughSec, incoming.ackedThroughSec),
    dismissed: existing.dismissed === true || incoming.dismissed === true,
    settings: takeIncoming ? incoming.settings : existing.settings ?? incoming.settings,
    settingsChangedAt: Math.max(existingStamp, incomingStamp),
    updatedAt: Date.now(),
  }
}

export function apply(ctx) {
  ctx.effect(() =>
    /* A resource route answers only GET/HEAD — the web server rejects other
       methods before matching — so this route owns the Node request to accept
       the client's POST. */
    ctx.webServer.register({
      kind: 'exact',
      path: STATE_ROUTE,
      handler(request, response) {
        const sendJson = (status, body) => {
          response.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          if (request.method === 'HEAD') {
            response.end()
            return
          }
          response.end(JSON.stringify(body))
        }
        if (request.method === 'GET' || request.method === 'HEAD') {
          sendJson(200, readUsageState() ?? {})
          return
        }
        if (request.method !== 'POST') {
          response.writeHead(405, { allow: 'GET, HEAD, POST' })
          response.end()
          return
        }
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          if (tooLarge) return
          size += chunk.length
          if (size > MAX_STATE_BYTES) {
            tooLarge = true
            return
          }
          chunks.push(Buffer.from(chunk))
        })
        request.on('end', () => {
          if (tooLarge) {
            response.writeHead(413)
            response.end()
            return
          }
          let normalized = null
          try {
            normalized = normalizeUsageState(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            normalized = null
          }
          if (normalized === null) {
            response.writeHead(400)
            response.end()
            return
          }
          const merged = mergeUsageState(readUsageState(), normalized)
          writeUsageState(merged)
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          response.end(JSON.stringify(merged))
        })
      },
    }),
  )
}
