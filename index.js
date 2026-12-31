// SPDX-License-Identifier: MIT
// Copyright (c) 2026 yuyukawa1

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
/* Match the browser's v1 cache so existing acknowledgements migrate as-is. */
const TOKEN_ALERT_MUTED_AT = 1e15
const TOKEN_ALERTS_MAX_SESSIONS = 200
/* One turn that keeps running gets a reminder, then is stopped. The stop is
   always at least five minutes after the reminder so the banner has a window. */
const TASK_WATCH_WARN_MIN_MINUTES = 5
const TASK_WATCH_WARN_MAX_MINUTES = 180
const TASK_WATCH_STOP_MIN_MINUTES = 10
const TASK_WATCH_STOP_MAX_MINUTES = 240
const TASK_WATCH_DEFAULT_WARN_MINUTES = 30
const TASK_WATCH_DEFAULT_STOP_MINUTES = 60
const TASK_WATCH_TICK_MS = 15 * 1000
/* Upper bound for in-memory turn tracking; a lost turn/end must not leak. */
const MAX_TRACKED_TURNS = 200
const MAX_USAGE_SECONDS = 24 * 60 * 60
const MAX_STATE_BYTES = 256 * 1024
/* Per-day history behind the 7-day hover chart; keep a month and stay small. */
const HISTORY_KEEP_DAYS = 30
/* The route is a local desktop UI detail; only a loopback Host may reach it.
   A DNS-rebinding page resolves to 127.0.0.1 but sends its own Host header. */
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i

/* Strict switch parsing: "false"/"0"/"off" must switch off, while a missing or
   unknown value keeps the default. */
function toBool(value, fallback = true) {
  if (typeof value === 'boolean') return value
  if (value === 1) return true
  if (value === 0) return false
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1' || normalized === 'on') return true
    if (normalized === 'false' || normalized === '0' || normalized === 'off') return false
  }
  return fallback
}

function profileDir() {
  return (
    process.env.DSH_PROFILE_DIR ??
    join(homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE ?? 'desktop')
  )
}

function usageStatePath() {
  return join(profileDir(), 'data', 'dsh-health-usage', 'state.json')
}

/* A corrupt file is preserved once, then reset; warn only on the first hit so a
   broken profile does not flood the log on every poll. */
let corruptStateWarned = false

function readUsageState(logger) {
  let raw
  try {
    raw = readFileSync(usageStatePath(), 'utf8')
  } catch (error) {
    /* A missing file is the normal first run, not corruption. Other read
       errors must not look like an empty state: a POST merge would then
       overwrite the host's counters. */
    if (error?.code === 'ENOENT') return null
    throw error
  }
  try {
    return normalizeUsageState(JSON.parse(raw))
  } catch (error) {
    const path = usageStatePath()
    try {
      renameSync(path, path + '.corrupt-' + Date.now())
    } catch {
      /* A read-only profile or a vanished file must not break the page. */
    }
    if (!corruptStateWarned) {
      corruptStateWarned = true
      logger?.warn?.('[health-usage] 状态文件无法解析，已备份为 .corrupt-* 并重置当日计数', error)
    }
    return null
  }
}

function writeUsageState(next, logger) {
  try {
    const path = usageStatePath()
    mkdirSync(dirname(path), { recursive: true })
    const temporary = path + '.tmp'
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(temporary, path)
    return true
  } catch (error) {
    /* Keep the page working on a read-only profile, but leave a trace. */
    logger?.warn?.('[health-usage] 状态文件写入失败，客户端可在后续同步时重试', error)
    return false
  }
}

function clampInteger(value, minimum, maximum) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(maximum, Math.max(minimum, Math.round(number)))
}

/* Only a real calendar date is a usable state day: a corrupt or hostile
   "2026-02-31"/"9999-99-99" must not become a lexical maximum that blocks every
   later day in mergeUsageState. */
function isCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function shiftDayKey(day, delta) {
  const [year, month, date] = day.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, date + delta))
  return (
    shifted.getUTCFullYear() +
    '-' +
    String(shifted.getUTCMonth() + 1).padStart(2, '0') +
    '-' +
    String(shifted.getUTCDate()).padStart(2, '0')
  )
}

/* Only past days belong here: today's live counter stays in usedSec. */
function sanitizeHistory(raw, currentDay) {
  const history = {}
  if (!raw || typeof raw !== 'object') return history
  const cutoff = shiftDayKey(currentDay, -HISTORY_KEEP_DAYS)
  for (const key of Object.keys(raw)) {
    if (!isCalendarDay(key) || key >= currentDay || key < cutoff) continue
    const seconds = clampInteger(raw[key], 0, MAX_USAGE_SECONDS)
    if (seconds === null || seconds <= 0) continue
    history[key] = seconds
  }
  return history
}

function mergeHistory(a, b) {
  const history = {}
  for (const source of [a, b]) {
    if (!source || typeof source !== 'object') continue
    for (const key of Object.keys(source)) {
      const seconds = clampInteger(source[key], 0, MAX_USAGE_SECONDS)
      if (seconds === null || seconds <= 0) continue
      history[key] = Math.max(history[key] ?? 0, seconds)
    }
  }
  return history
}

function mergeTokenAlerts(...sources) {
  const alerts = new Map()
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    for (const [key, value] of Object.entries(source)) {
      if (!key || key.length > 200 || ['__proto__', 'constructor', 'prototype'].includes(key)) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) continue
      const count = Math.min(TOKEN_ALERT_MUTED_AT, Math.floor(value))
      if (count <= (alerts.get(key) ?? 0)) continue
      alerts.delete(key)
      alerts.set(key, count)
    }
  }
  // When full, keep muted sessions ahead of acknowledgements.
  const entries = [...alerts].sort((a, b) =>
    Number(a[1] === TOKEN_ALERT_MUTED_AT) - Number(b[1] === TOKEN_ALERT_MUTED_AT),
  )
  return Object.fromEntries(entries.slice(-TOKEN_ALERTS_MAX_SESSIONS))
}

export function normalizeUsageState(payload) {
  if (!payload || typeof payload !== 'object') return null
  const day = isCalendarDay(payload.day) ? payload.day : null
  const usedSec = clampInteger(payload.usedSec, 0, MAX_USAGE_SECONDS)
  if (day === null || usedSec === null) return null
  const settings = payload.settings && typeof payload.settings === 'object' ? payload.settings : {}
  const taskWarnMinutes =
    clampInteger(settings.taskWarnMinutes, TASK_WATCH_WARN_MIN_MINUTES, TASK_WATCH_WARN_MAX_MINUTES) ??
    TASK_WATCH_DEFAULT_WARN_MINUTES
  const taskStopRequested =
    clampInteger(settings.taskStopMinutes, TASK_WATCH_STOP_MIN_MINUTES, TASK_WATCH_STOP_MAX_MINUTES) ??
    TASK_WATCH_DEFAULT_STOP_MINUTES
  const taskStopMinutes = Math.min(
    TASK_WATCH_STOP_MAX_MINUTES,
    Math.max(taskStopRequested, taskWarnMinutes + 5),
  )
  return {
    day,
    usedSec,
    ackedThroughSec: clampInteger(payload.ackedThroughSec, 0, MAX_USAGE_SECONDS) ?? 0,
    dismissed: payload.dismissed === true,
    settings: {
      timerEnabled: toBool(settings.timerEnabled),
      limitMinutes: clampInteger(settings.limitMinutes, LIMIT_MIN_MINUTES, LIMIT_MAX_MINUTES) ?? 120,
      preIntervalMinutes: clampInteger(settings.preIntervalMinutes, 10, 180) ?? 45,
      /* One session-token nudge per configured step; 150 means 150M tokens. */
      tokenAlertEnabled: toBool(settings.tokenAlertEnabled),
      tokenAlertMillion: clampInteger(
        settings.tokenAlertMillion,
        TOKEN_ALERT_MIN_MILLION,
        TOKEN_ALERT_MAX_MILLION,
      ) ?? 150,
      /* A single turn that runs too long is reminded; stopping it is opt-in. */
      taskWatchEnabled: toBool(settings.taskWatchEnabled),
      taskAutoStopEnabled: toBool(settings.taskAutoStopEnabled, false),
      taskWarnMinutes,
      taskStopMinutes,
    },
    /* Set by the client only when the user changes a setting. Periodic state
       flushes leave it out, so a tab cannot revert a deliberate change. */
    settingsChangedAt: clampInteger(payload.settingsChangedAt, 0, 4102444800000) ?? 0,
    /* Past days behind the hover chart; a legacy file without it starts empty. */
    history: sanitizeHistory(payload.history, day),
    tokenAlerts: mergeTokenAlerts(payload.tokenAlerts),
    updatedAt: Date.now(),
  }
}

/* Two tabs post the same Host file; keep the same day's counters monotonic so a
   tab that counted fewer seconds cannot lower the shared total. Settings follow
   the newest deliberate change: a plain state flush carries no timestamp and is
   ignored unless neither side has one (older clients). */
export function mergeUsageState(existing, incoming) {
  if (!existing) return incoming
  const tokenAlerts = mergeTokenAlerts(existing.tokenAlerts, incoming.tokenAlerts)
  if (existing.day !== incoming.day) {
    /* A tab left open across midnight can flush yesterday's record after the
       new day has already been written. Days are ISO dates, so the later string
       is the newer day; never let an older day roll the counter back. The day's
       counters come from the newer day, but a settings change is dated by
       settingsChangedAt and must survive the rollover whichever day carried it. */
    const newer = incoming.day > existing.day ? incoming : existing
    const older = newer === incoming ? existing : incoming
    const newerStamp = Number(newer.settingsChangedAt) || 0
    const olderStamp = Number(older.settingsChangedAt) || 0
    /* The day that just ended is archived here too, so a crash before the page
       rolls over does not lose yesterday's total. */
    const history = mergeHistory(newer.history, older.history)
    if (older.usedSec > 0) history[older.day] = Math.max(history[older.day] ?? 0, older.usedSec)
    const merged = { ...newer, history: sanitizeHistory(history, newer.day), tokenAlerts, updatedAt: Date.now() }
    if (olderStamp > newerStamp && older.settings) {
      merged.settings = older.settings
      merged.settingsChangedAt = olderStamp
    }
    return merged
  }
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
    history: sanitizeHistory(mergeHistory(existing.history, incoming.history), incoming.day),
    tokenAlerts,
    updatedAt: Date.now(),
  }
}

export function apply(ctx) {
  /* Started turns, per session: { startedAt }. Live-only, kept in memory — the
     client shows the countdown from this, and the ticker stops a turn that
     outlives the configured window when the user opted in. */
  const startedTurns = new Map()

  function taskSettings() {
    try {
      return readUsageState(ctx.logger)?.settings ?? null
    } catch {
      return null
    }
  }

  function activeTasksPayload() {
    const settings = taskSettings()
    const tasks = {}
    for (const [sessionId, entry] of startedTurns) {
      tasks[sessionId] = {
        startedAt: entry.startedAt,
        warnMinutes: settings?.taskWarnMinutes ?? TASK_WATCH_DEFAULT_WARN_MINUTES,
        stopMinutes: settings?.taskStopMinutes ?? TASK_WATCH_DEFAULT_STOP_MINUTES,
      }
    }
    return tasks
  }

  function onSessionEvent(session, event) {
    const type = event?.type ?? event?.event?.type
    const sessionId = session?.header?.id ?? session?.id
    if (!sessionId) return
    /* Subagent turns are folded into the parent turn's elapsed time; stopping
       one mid-flight would only silently break delegated work. */
    if (session?.header?.origin === 'subagent') return
    if (type === 'turn/start') {
      if (!startedTurns.has(sessionId) && startedTurns.size >= MAX_TRACKED_TURNS) {
        /* Drop the oldest entry: a turn whose end event was lost (Host reload,
           crashed renderer) must not make this map grow without bound. */
        const oldest = startedTurns.keys().next().value
        if (oldest !== undefined) startedTurns.delete(oldest)
      }
      if (!startedTurns.has(sessionId)) {
        startedTurns.set(sessionId, { startedAt: Date.now() })
      }
      return
    }
    if (type === 'turn/end') startedTurns.delete(sessionId)
  }

  /* The same cancel the session controller uses for its own Stop button:
     keepInbox keeps the user's queued messages for the next turn.
     Returns 'stopped' | 'finished' | 'missing' | 'failed'; 'failed' must keep
     the entry so the next tick retries instead of losing the turn. */
  function stopLongTurn(sessionId) {
    let agent = null
    try {
      agent = ctx.get?.('agents')?.get?.(sessionId) ?? null
    } catch {
      agent = null
    }
    if (!agent) return 'missing'
    if (agent.status !== 'running') return 'finished'
    try {
      agent.cancel({ kind: 'user' }, { keepInbox: true })
      return 'stopped'
    } catch {
      return 'failed'
    }
  }

  function watchTurns() {
    if (startedTurns.size === 0) return
    const settings = taskSettings()
    if (settings === null) return
    if (settings.taskWatchEnabled === false) {
      /* Nothing is watched while the switch is off, so drop the entries instead
         of accumulating one per turn forever. */
      startedTurns.clear()
      return
    }
    if (settings.taskAutoStopEnabled !== true) return
    const stopMinutes = settings.taskStopMinutes ?? TASK_WATCH_DEFAULT_STOP_MINUTES
    const now = Date.now()
    for (const [sessionId, entry] of Array.from(startedTurns)) {
      if (now - entry.startedAt < stopMinutes * 60 * 1000) continue
      const outcome = stopLongTurn(sessionId)
      /* 'missing' may just mean the agent has not registered yet (or the
         host is mid-restart). Dropping the entry here would make a long turn
         escape the stop silently; MAX_TRACKED_TURNS bounds abandoned entries. */
      if (outcome === 'failed' || outcome === 'missing') continue
      startedTurns.delete(sessionId)
      if (outcome === 'stopped') {
        ctx.logger?.info?.(
          `[health-usage] 单轮任务超过 ${stopMinutes} 分钟，已自动停止会话 ${sessionId}`,
        )
      }
    }
  }

  ctx.effect(() => {
    const dispose = ctx.on('session/event', onSessionEvent)
    return typeof dispose === 'function' ? dispose : undefined
  }, name + ': turn watchdog')

  ctx.effect(() => {
    const timer = setInterval(watchTurns, TASK_WATCH_TICK_MS)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  }, name + ': turn watchdog timer')

  ctx.effect(() =>
    /* A resource route answers only GET/HEAD — the web server rejects other
       methods before matching — so this route owns the Node request to accept
       the client's POST. */
    ctx.webServer.register({
      kind: 'exact',
      path: STATE_ROUTE,
      handler(request, response) {
        /* The client can navigate away mid-POST; a write to the closed response
           would throw inside the route. `settled` makes every answer a no-op
           once the request is aborted or the response is already gone. */
        let settled = false
        const finish = (status, body, headers = {}) => {
          if (settled || response.writableEnded || response.destroyed || response.headersSent) {
            return
          }
          settled = true
          response.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            ...headers,
          })
          if (request.method === 'HEAD' || body === undefined) {
            response.end()
            return
          }
          response.end(JSON.stringify(body))
        }
        /* DNS rebinding reaches 127.0.0.1 with an attacker-controlled Host; the
           page is only ever served from loopback, so require that here too. */
        const host = request.headers?.host
        if (typeof host !== 'string' || !LOOPBACK_HOST.test(host)) {
          request.resume()
          finish(403, { error: 'loopback host required' })
          return
        }
        if (request.method === 'GET' || request.method === 'HEAD') {
          let state
          try {
            state = readUsageState(ctx.logger)
          } catch (error) {
            ctx.logger?.warn?.('[health-usage] 读取状态文件失败，拒绝用空状态覆盖', error)
            finish(500, { error: 'state read failed' })
            return
          }
          /* activeTasks is live-only; the normalizer ignores it on POST, so a
             client flush can never persist the watchdog's memory. */
          finish(200, {
            ...(state ?? {}),
            activeTasks: activeTasksPayload(),
          })
          return
        }
        if (request.method !== 'POST') {
          finish(405, undefined, { allow: 'GET, HEAD, POST' })
          return
        }
        /* The route listens on loopback, so any page in the browser can reach
           it. Browsers always send Origin on a cross-site POST; refuse a
           mismatch with the Host we were asked on. */
        const origin = request.headers?.origin
        if (origin) {
          let originHost = null
          try {
            originHost = new URL(origin).host
          } catch {
            originHost = null
          }
          if (originHost === null || originHost !== request.headers?.host) {
            request.resume()
            finish(403, { error: 'cross-origin request refused' })
            return
          }
        }
        /* Reject an oversized body before buffering it. */
        const declaredLength = Number(request.headers?.['content-length'])
        if (Number.isFinite(declaredLength) && declaredLength > MAX_STATE_BYTES) {
          request.resume()
          finish(413)
          return
        }
        request.on('aborted', () => {
          settled = true
        })
        request.on('error', () => {
          settled = true
        })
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
          if (settled) return
          if (tooLarge) {
            finish(413)
            return
          }
          let normalized = null
          try {
            normalized = normalizeUsageState(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            normalized = null
          }
          if (normalized === null) {
            finish(400)
            return
          }
          let existing
          try {
            existing = readUsageState(ctx.logger)
          } catch (error) {
            ctx.logger?.warn?.('[health-usage] 读取状态文件失败，本次写入已拒绝', error)
            finish(500, { error: 'state read failed' })
            return
          }
          const merged = mergeUsageState(existing, normalized)
          if (!writeUsageState(merged, ctx.logger)) {
            finish(500, { error: 'state write failed' })
            return
          }
          finish(200, merged)
        })
      },
    }),
  )
}
