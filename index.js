import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/* Host half: a quarterly watchdog for DeepSeek's peak/off-peak billing rules
   and for the Chinese statutory-holiday calendar.

   The Client chip decides "peak now?" from constants compiled into client.js.
   Those constants can silently go stale when DeepSeek edits its pricing page or
   when the State Council publishes next year's holiday schedule, so this half
   refreshes both at most once per quarter:

   - peak window: https://api-docs.deepseek.com/zh-cn/quick_start/pricing
   - holiday days: https://timor.tech/api/holiday/year/<year> (one GET per year)

   and serves the verdict to the browser over a same-origin route. Constraints:
   no credentials, no query parameters, no telemetry; a page-structure change is
   reported as "unknown", never as "changed"; probe state lives in
   <profile>/data/dsh-health-usage/peak-probe.json. */

export const name = 'dsh-health-usage'
export const inject = ['webServer']

export const PROBE_ROUTE = '/dsh-health-usage/peak'
export const STATE_ROUTE = '/dsh-health-usage/state'
export const PRICING_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing'
export const HOLIDAY_URL = 'https://timor.tech/api/holiday/year/'

/* Must stay equal to PEAK_WINDOWS in client.js. */
export const EXPECTED_WINDOWS = [
  [9 * 60, 12 * 60],
  [14 * 60, 18 * 60],
]

const BEIJING_OFFSET_MS = 8 * 3600 * 1000
const QUARTER_MS = 90 * 24 * 60 * 60 * 1000
const RETRY_MS = 24 * 60 * 60 * 1000
const CHECK_MS = 6 * 60 * 60 * 1000
const FORCE_COOLDOWN_MS = 60 * 1000
const FETCH_TIMEOUT_MS = 20 * 1000
const USER_AGENT = 'dsh-health-usage/0.3 (peak window and holiday probe)'

function profileDir() {
  return (
    process.env.DSH_PROFILE_DIR ??
    join(homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE ?? 'desktop')
  )
}

function statePath() {
  return join(profileDir(), 'data', 'dsh-health-usage', 'peak-probe.json')
}

function readState() {
  try {
    const parsed = JSON.parse(readFileSync(statePath(), 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeState(next) {
  try {
    const path = statePath()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(next, null, 2) + '\n', 'utf8')
  } catch (error) {
    /* A read-only profile must not break the probe or the page. */
  }
}

/* Today's counter lives on the Host so that a different Web port (a new
   origin, and therefore a new localStorage) does not reset it. The browser
   keeps a copy as a cache and falls back to it when this route is missing. */
const LIMIT_MIN_MINUTES = 30
const LIMIT_MAX_MINUTES = 720
const MAX_USAGE_SECONDS = 24 * 60 * 60
const MAX_STATE_BYTES = 8 * 1024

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
      chipEnabled: settings.chipEnabled !== false,
      limitMinutes: clampInteger(settings.limitMinutes, LIMIT_MIN_MINUTES, LIMIT_MAX_MINUTES) ?? 180,
    },
    updatedAt: Date.now(),
  }
}

/* Two tabs post the same Host file; keep the same day's counters monotonic so a
   tab that counted fewer seconds cannot lower the shared total. Settings still
   take the latest write (changing them is deliberate). */
export function mergeUsageState(existing, incoming) {
  if (!existing || existing.day !== incoming.day) return incoming
  return {
    day: incoming.day,
    usedSec: Math.max(existing.usedSec, incoming.usedSec),
    ackedThroughSec: Math.max(existing.ackedThroughSec, incoming.ackedThroughSec),
    dismissed: existing.dismissed === true || incoming.dismissed === true,
    settings: incoming.settings,
    updatedAt: Date.now(),
  }
}

/* Strip the Docusaurus markup down to readable text before matching. */
function normalize(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
}

/* Extract the peak window sentence and its claims from the pricing page. The
   marker also appears inside "价格为高峰时段价格的一半", so only an occurrence
   whose preceding text actually carries clock ranges counts. */
export function parsePeakRule(html) {
  const text = normalize(html)
  const marker = '为高峰时段'
  const fallback = { found: false, windows: [], weekday: false, holiday: false }
  let index = text.indexOf(marker)
  while (index >= 0) {
    const windowText = text.slice(Math.max(0, index - 320), index + 40)
    const windows = extractWindows(windowText)
    if (windows.length > 0) {
      return {
        found: true,
        windows,
        weekday: windowText.includes('周一至周五'),
        holiday: windowText.includes('法定节假日'),
      }
    }
    index = text.indexOf(marker, index + marker.length)
  }
  return fallback
}

function extractWindows(text) {
  const ranges = []
  const pattern = /(\d{1,2}):(\d{2})\s*[-–—~至]\s*(\d{1,2}):(\d{2})/g
  let match
  while ((match = pattern.exec(text)) !== null) {
    ranges.push([
      Number(match[1]) * 60 + Number(match[2]),
      Number(match[3]) * 60 + Number(match[4]),
    ])
  }
  const seen = new Set()
  const windows = []
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    const key = range.join('-')
    if (seen.has(key)) continue
    seen.add(key)
    windows.push(range)
  }
  return windows
}

/* Pick statutory off-days out of the timor.tech yearly payload. Makeup
   workdays (holiday: false) are ignored: weekends already bill off-peak. */
export function parseHolidayYear(payload) {
  const days = {}
  if (!payload || payload.code !== 0 || !payload.holiday || typeof payload.holiday !== 'object') {
    return days
  }
  for (const entry of Object.values(payload.holiday)) {
    if (!entry || entry.holiday !== true) continue
    if (typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) continue
    days[entry.date] = typeof entry.name === 'string' ? entry.name : ''
  }
  return days
}

function sameWindows(left, right) {
  if (left.length !== right.length) return false
  return left.every(
    (range, index) => range[0] === right[index][0] && range[1] === right[index][1],
  )
}

function beijingYear(now) {
  return new Date(now + BEIJING_OFFSET_MS).getUTCFullYear()
}

function due(state, now) {
  if (!state || typeof state !== 'object') return true
  if (!state.lastProbeAt) {
    return !state.lastAttemptAt || now - state.lastAttemptAt >= RETRY_MS
  }
  return now - state.lastProbeAt >= QUARTER_MS
}

function holidaysDue(state, now) {
  if (!state || typeof state !== 'object') return true
  if (!state.holidaysSyncedAt) {
    return !state.holidayAttemptAt || now - state.holidayAttemptAt >= RETRY_MS
  }
  return now - state.holidaysSyncedAt >= QUARTER_MS
}

function nextDueAt(state) {
  if (!state) return 0
  const probeAt = state.lastProbeAt
    ? state.lastProbeAt + QUARTER_MS
    : (state.lastAttemptAt ?? 0) + RETRY_MS
  const holidaysAt = state.holidaysSyncedAt
    ? state.holidaysSyncedAt + QUARTER_MS
    : (state.holidayAttemptAt ?? 0) + RETRY_MS
  return Math.min(probeAt, holidaysAt)
}

export function apply(ctx) {
  let state = readState()
  let inFlight = null
  let lastForceAt = 0

  async function probe() {
    const at = Date.now()
    const previous = state
    let next = { ...(previous ?? {}), lastAttemptAt: at, error: null }
    try {
      const response = await fetch(PRICING_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'user-agent': USER_AGENT },
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const rule = parsePeakRule(await response.text())
      if (!rule.found) throw new Error('页面中未找到峰谷时段说明')
      next = {
        ...next,
        lastProbeAt: at,
        matched:
          sameWindows(rule.windows, EXPECTED_WINDOWS) && rule.weekday && rule.holiday,
        observedWindows: rule.windows,
        weekdayRule: rule.weekday,
        holidayRule: rule.holiday,
      }
    } catch (error) {
      next = {
        ...next,
        lastProbeAt: previous?.lastProbeAt ?? null,
        matched: previous?.matched ?? null,
        observedWindows: previous?.observedWindows ?? [],
        weekdayRule: previous?.weekdayRule ?? null,
        holidayRule: previous?.holidayRule ?? null,
        error: String(error?.message ?? error),
      }
      writeState(next)
      state = next
      return state
    }
    writeState(next)
    state = next
    return state
  }

  async function syncHolidays(now) {
    const year = beijingYear(now)
    const years = [year, year + 1]
    const merged = { ...(state?.holidays ?? {}) }
    let success = 0
    let lastError = null

    for (const target of years) {
      try {
        const response = await fetch(HOLIDAY_URL + target, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { 'user-agent': USER_AGENT },
        })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const days = parseHolidayYear(await response.json())
        if (Object.keys(days).length === 0) {
          /* Next year's schedule may not be published yet: not a failure. */
          if (target === year) throw new Error(target + ' 年节假日为空')
          continue
        }
        for (const [date, name] of Object.entries(days)) merged[date] = name
        success += 1
      } catch (error) {
        lastError = String(error?.message ?? error)
      }
    }

    const next = {
      ...(state ?? {}),
      holidays: merged,
      holidaysSyncedAt: success > 0 ? now : (state?.holidaysSyncedAt ?? null),
      holidayAttemptAt: now,
      holidayError: lastError,
    }
    writeState(next)
    state = next
    return state
  }

  async function maintain(force) {
    if (inFlight) return inFlight
    inFlight = (async () => {
      const now = Date.now()
      if (force || due(state, now)) await probe()
      const after = Date.now()
      if (force || holidaysDue(state, after)) await syncHolidays(after)
      return state
    })().finally(() => {
      inFlight = null
    })
    return inFlight
  }

  function publicState() {
    const current = state ?? {}
    return {
      checkedAt: current.lastProbeAt ?? null,
      lastAttemptAt: current.lastAttemptAt ?? null,
      nextDueAt: nextDueAt(current),
      matched: current.matched ?? null,
      observedWindows: current.observedWindows ?? [],
      expectedWindows: EXPECTED_WINDOWS,
      weekdayRule: current.weekdayRule ?? null,
      holidayRule: current.holidayRule ?? null,
      error: current.error ?? null,
      holidays: current.holidays ?? {},
      holidaysSyncedAt: current.holidaysSyncedAt ?? null,
      holidayError: current.holidayError ?? null,
      source: PRICING_URL,
    }
  }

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

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: PROBE_ROUTE,
      async resource(request) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return new Response('Method Not Allowed', {
            status: 405,
            headers: { allow: 'GET, HEAD' },
          })
        }
        const now = Date.now()
        let force = false
        try {
          force = new URL(request.url).searchParams.get('force') === '1'
        } catch {
          /* A malformed URL simply skips the forced probe. */
        }
        if (force && now - lastForceAt >= FORCE_COOLDOWN_MS) {
          lastForceAt = now
          await maintain(true).catch(() => {})
        } else if (!force) {
          maintain(false).catch(() => {})
        }
        const body = request.method === 'HEAD' ? null : JSON.stringify(publicState())
        return new Response(body, {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          },
        })
      },
    }),
  )

  ctx.effect(() => {
    const timer = setInterval(() => {
      maintain(false).catch(() => {})
    }, CHECK_MS)
    return () => clearInterval(timer)
  })

  /* First activation and every later start: refresh whatever is due. */
  maintain(false).catch(() => {})
}
