// SPDX-License-Identifier: MIT
// Copyright (c) 2026 yuyukawa1

/**
 * Development-only checks for the Host half's state normalizer and merger.
 *
 * These run without DSH: index.js only defines constants and the plugin entry,
 * so importing it here has no side effects. Usage:
 *   node test/host-probe.test.mjs   (or ELECTRON_RUN_AS_NODE=1 "<exe>" ...)
 */
import { mergeUsageState, normalizeUsageState } from '../index.js';

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('  ok  ' + name);
  } else {
    failures += 1;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' -> ' + JSON.stringify(detail)));
  }
}

const usage = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 3600,
  ackedThroughSec: 1800,
  dismissed: false,
  settings: { timerEnabled: false, limitMinutes: 300, preIntervalMinutes: 30 },
});
check(
  'usage state keeps the counters',
  usage.day === '2026-11-16' &&
    usage.usedSec === 3600 &&
    usage.ackedThroughSec === 1800 &&
    usage.dismissed === false,
  usage,
);
check(
  'usage state keeps the switches and intervals',
  usage.settings.timerEnabled === false &&
    usage.settings.limitMinutes === 300 &&
    usage.settings.preIntervalMinutes === 30,
  usage.settings,
);
check(
  'the retired chip switch is dropped',
  usage.settings.chipEnabled === undefined,
  usage.settings,
);

const clamped = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 999999,
  ackedThroughSec: 999999,
  settings: { limitMinutes: 5000, preIntervalMinutes: 1 },
});
check(
  'usage state is clamped to its bounds',
  clamped.usedSec === 86400 &&
    clamped.ackedThroughSec === 86400 &&
    clamped.settings.limitMinutes === 720 &&
    clamped.settings.preIntervalMinutes === 10,
  clamped,
);

const defaults = normalizeUsageState({ day: '2026-11-16', usedSec: 0 });
const tokenAlerts = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 0,
  tokenAlerts: {
    ...JSON.parse('{"__proto__":12,"constructor":15,"prototype":20}'),
    ['x'.repeat(201)]: 80,
    tooLarge: 1e100,
    valid: 123.9,
    invalid: '12',
    negative: -2,
  },
}).tokenAlerts;
check(
  'token alert keys and counts are sanitized',
  JSON.stringify(tokenAlerts) === '{"valid":123,"tooLarge":1000000000000000}',
  tokenAlerts,
);
const fullAlerts = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 0,
  tokenAlerts: { muted: 1e15, ...Object.fromEntries(Array.from({ length: 201 }, (_, i) => ['sess-' + i, i + 1])) },
}).tokenAlerts;
check('the token alert map is bounded and prioritizes muted sessions',
  Object.keys(fullAlerts).length === 200 && fullAlerts.muted === 1e15 && fullAlerts['sess-0'] === undefined);
check('legacy state starts with no token alerts', Object.keys(defaults.tokenAlerts).length === 0);
const newerAlerts = normalizeUsageState({ day: '2026-11-17', usedSec: 0, tokenAlerts: { mute: 1e15, ack: 300 } });
const staleAlerts = normalizeUsageState({ day: '2026-11-16', usedSec: 0, tokenAlerts: { mute: 100, ack: 200, old: 500 } });
const legacyRollover = normalizeUsageState({ day: '2026-11-18', usedSec: 0 });
const mergedAlerts = mergeUsageState(mergeUsageState(newerAlerts, staleAlerts), legacyRollover).tokenAlerts;
check('stale-day and legacy flushes preserve token alerts across days',
  mergedAlerts.mute === 1e15 && mergedAlerts.ack === 300 && mergedAlerts.old === 500, mergedAlerts);
check(
  'usage state fills safe defaults',
  defaults.ackedThroughSec === 0 &&
    defaults.dismissed === false &&
    defaults.settings.timerEnabled === true &&
    defaults.settings.limitMinutes === 120 &&
    defaults.settings.preIntervalMinutes === 45,
  defaults,
);

check(
  'session token reminders default to on at 150M',
  defaults.settings.tokenAlertEnabled === true && defaults.settings.tokenAlertMillion === 150,
  defaults.settings,
);
check(
  'the token threshold is clamped to its bounds',
  normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertMillion: 99999 } }).settings
    .tokenAlertMillion === 10000 &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertMillion: 0 } }).settings
      .tokenAlertMillion === 1,
  normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertMillion: 99999 } }).settings,
);
check(
  'a malformed token threshold falls back to 150M',
  normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertMillion: 'wide' } }).settings
    .tokenAlertMillion === 150,
);
check(
  'string false/0/off and boolean false switch token reminders off',
  normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertEnabled: 'no' } }).settings
    .tokenAlertEnabled === true &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertEnabled: false } }).settings
      .tokenAlertEnabled === false &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertEnabled: 'false' } }).settings
      .tokenAlertEnabled === false &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertEnabled: 'off' } }).settings
      .tokenAlertEnabled === false &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { tokenAlertEnabled: '0' } }).settings
      .tokenAlertEnabled === false,
);
check(
  'long-turn reminders default to on at 30 minutes with auto-stop off at 60',
  defaults.settings.taskWatchEnabled === true &&
    defaults.settings.taskAutoStopEnabled === false &&
    defaults.settings.taskWarnMinutes === 30 &&
    defaults.settings.taskStopMinutes === 60,
  defaults.settings,
);
check(
  'automatic stopping is an explicit opt-in',
  normalizeUsageState({
    day: '2026-11-16',
    usedSec: 0,
    settings: { taskAutoStopEnabled: true },
  }).settings.taskAutoStopEnabled === true &&
    normalizeUsageState({
      day: '2026-11-16',
      usedSec: 0,
      settings: { taskAutoStopEnabled: 'true' },
    }).settings.taskAutoStopEnabled === true &&
    normalizeUsageState({
      day: '2026-11-16',
      usedSec: 0,
      settings: { taskAutoStopEnabled: 'no' },
    }).settings.taskAutoStopEnabled === false,
);
const taskClamped = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 0,
  settings: { taskWarnMinutes: 9999, taskStopMinutes: 9999 },
});
check(
  'the long-turn bounds are clamped',
  taskClamped.settings.taskWarnMinutes === 180 && taskClamped.settings.taskStopMinutes === 240,
  taskClamped.settings,
);
const taskStopFloor = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 0,
  settings: { taskWarnMinutes: 120, taskStopMinutes: 30 },
});
check(
  'the stop time is always five minutes after the reminder',
  taskStopFloor.settings.taskStopMinutes === 125,
  taskStopFloor.settings,
);
check(
  'string false/0/off and boolean false switch long-turn protection off',
  normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { taskWatchEnabled: 'no' } }).settings
    .taskWatchEnabled === true &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { taskWatchEnabled: false } }).settings
      .taskWatchEnabled === false &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { taskWatchEnabled: 'false' } }).settings
      .taskWatchEnabled === false &&
    normalizeUsageState({ day: '2026-11-16', usedSec: 0, settings: { taskWatchEnabled: '0' } }).settings
      .taskWatchEnabled === false,
);
check(
  'merge keeps the newest long-turn settings',
  mergeUsageState(
    {
      day: '2026-11-16',
      usedSec: 1,
      ackedThroughSec: 0,
      dismissed: false,
      settings: {
        timerEnabled: true,
        limitMinutes: 180,
        preIntervalMinutes: 60,
        tokenAlertEnabled: true,
        tokenAlertMillion: 100,
        taskWatchEnabled: true,
        taskAutoStopEnabled: false,
        taskWarnMinutes: 30,
        taskStopMinutes: 45,
      },
      settingsChangedAt: 2000,
    },
    {
      day: '2026-11-16',
      usedSec: 2,
      ackedThroughSec: 0,
      dismissed: false,
      settings: {
        timerEnabled: true,
        limitMinutes: 90,
        preIntervalMinutes: 20,
        tokenAlertEnabled: true,
        tokenAlertMillion: 100,
        taskWatchEnabled: false,
        taskAutoStopEnabled: true,
        taskWarnMinutes: 60,
        taskStopMinutes: 90,
      },
      settingsChangedAt: 3000,
    },
  ).settings.taskWarnMinutes === 60 &&
    mergeUsageState(
      {
        day: '2026-11-16',
        usedSec: 1,
        settings: { taskAutoStopEnabled: false },
        settingsChangedAt: 2000,
      },
      {
        day: '2026-11-16',
        usedSec: 2,
        settings: { taskAutoStopEnabled: true },
        settingsChangedAt: 3000,
      },
    ).settings.taskAutoStopEnabled === true,
);
check(
  'merge keeps the newest token settings',
  mergeUsageState(
    {
      day: '2026-11-16',
      usedSec: 1,
      ackedThroughSec: 0,
      dismissed: false,
      settings: {
        timerEnabled: true,
        limitMinutes: 180,
        preIntervalMinutes: 60,
        tokenAlertEnabled: true,
        tokenAlertMillion: 100,
      },
      settingsChangedAt: 2000,
    },
    {
      day: '2026-11-16',
      usedSec: 2,
      ackedThroughSec: 0,
      dismissed: false,
      settings: {
        timerEnabled: true,
        limitMinutes: 90,
        preIntervalMinutes: 20,
        tokenAlertEnabled: false,
        tokenAlertMillion: 250,
      },
      settingsChangedAt: 3000,
    },
  ).settings.tokenAlertMillion === 250,
);

check('usage state rejects a missing day', normalizeUsageState({ usedSec: 10 }) === null);
check('usage state rejects a malformed day', normalizeUsageState({ day: '16/11/2026', usedSec: 10 }) === null);
check(
  'usage state rejects an impossible calendar day',
  normalizeUsageState({ day: '2026-02-31', usedSec: 10 }) === null,
);
check(
  'usage state rejects an out-of-range month',
  normalizeUsageState({ day: '2026-13-01', usedSec: 10 }) === null,
);
check('usage state rejects a non-object', normalizeUsageState('nope') === null);

/* Two tabs post their own totals; the Host keeps the larger same-day value. */
const earlier = normalizeUsageState({ day: '2026-11-16', usedSec: 600, ackedThroughSec: 3600 });
const later = normalizeUsageState({ day: '2026-11-16', usedSec: 420, ackedThroughSec: 7200, dismissed: true });
const merged = mergeUsageState(earlier, later);
check('merge keeps the larger used seconds', merged.usedSec === 600, merged);
check('merge keeps the larger acknowledged mark', merged.ackedThroughSec === 7200, merged);
check('merge keeps a dismissal from either tab', merged.dismissed === true, merged);
check(
  'merge lets the latest settings win',
  mergeUsageState(earlier, { ...later, settings: { timerEnabled: false, limitMinutes: 90, preIntervalMinutes: 20 } })
    .settings.limitMinutes === 90,
);
check(
  'merge resets on a new day',
  mergeUsageState(earlier, normalizeUsageState({ day: '2026-11-17', usedSec: 10 })).usedSec === 10,
);
/* A settings change is deliberate and carries a timestamp; a plain state flush
   does not, so a tab with an old cached setting cannot revert it. */
const stamped = { ...earlier, settings: { timerEnabled: true, limitMinutes: 180, preIntervalMinutes: 60 }, settingsChangedAt: 2000 };
check(
  'merge takes a newer settings change',
  mergeUsageState(stamped, { ...later, settings: { timerEnabled: true, limitMinutes: 90, preIntervalMinutes: 30 }, settingsChangedAt: 3000 })
    .settings.limitMinutes === 90,
);
check(
  'merge ignores an untimestamped flush when settings were changed deliberately',
  mergeUsageState(stamped, {
    ...later,
    settings: { timerEnabled: true, limitMinutes: 90, preIntervalMinutes: 45 },
  }).settings.preIntervalMinutes === 60,
);
check(
  'usage state keeps the settings timestamp',
  normalizeUsageState({ day: '2026-11-16', usedSec: 1, settingsChangedAt: 1234 }).settingsChangedAt === 1234,
);
check('merge without an existing state takes the incoming one', mergeUsageState(null, later) === later);

const historyState = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 100,
  history: {
    '2026-11-15': 3600,
    '2026-11-14': 1800,
    '2026-11-16': 999,
    '2026-11-17': 10,
    '2026-02-30': 5,
    bad: 10,
    '2026-11-13': -5,
  },
});
check(
  'history keeps only valid past days',
  Object.keys(historyState.history).length === 2 &&
    historyState.history['2026-11-15'] === 3600 &&
    historyState.history['2026-11-14'] === 1800,
  historyState.history,
);
check(
  'history keeps a full 30-day window so every day in the 21-day pager survives',
  (() => {
    const historyWindow = {};
    for (let daysAgo = 1; daysAgo <= 40; daysAgo += 1) {
      const date = new Date(Date.UTC(2026, 10, 16 - daysAgo));
      historyWindow[date.toISOString().slice(0, 10)] = daysAgo * 60;
    }
    const kept = normalizeUsageState({ day: '2026-11-16', usedSec: 60, history: historyWindow }).history;
    return (
      Object.keys(kept).length === 30 &&
      kept['2026-11-15'] === 60 &&
      kept['2026-10-28'] === 19 * 60 &&
      kept['2026-10-17'] === 30 * 60 &&
      kept['2026-10-16'] === undefined &&
      kept['2026-11-16'] === undefined
    );
  })(),
);
const mergedHistory = mergeUsageState(
  historyState,
  normalizeUsageState({
    day: '2026-11-16',
    usedSec: 50,
    history: { '2026-11-15': 4000, '2026-11-12': 600 },
  }),
);
check(
  'merge unions per-day history and keeps the larger value',
  mergedHistory.history['2026-11-15'] === 4000 &&
    mergedHistory.history['2026-11-14'] === 1800 &&
    mergedHistory.history['2026-11-12'] === 600,
  mergedHistory.history,
);
const rolledHistory = mergeUsageState(
  historyState,
  normalizeUsageState({ day: '2026-11-17', usedSec: 10, history: { '2026-11-15': 5000 } }),
);
check(
  'a day rollover archives the ended day',
  rolledHistory.day === '2026-11-17' &&
    rolledHistory.history['2026-11-16'] === 100 &&
    rolledHistory.history['2026-11-15'] === 5000 &&
    rolledHistory.history['2026-11-14'] === 1800,
  rolledHistory.history,
);

/* A tab left open across midnight keeps reporting yesterday. Its late flush
   must not overwrite the newer day with the stale counter. */
const newerDay = normalizeUsageState({ day: '2026-11-17', usedSec: 100 });
const staleDay = normalizeUsageState({ day: '2026-11-16', usedSec: 9000, dismissed: true });
check(
  'merge keeps the newer day when a stale tab flushes yesterday',
  mergeUsageState(newerDay, staleDay).day === '2026-11-17' &&
    mergeUsageState(newerDay, staleDay).usedSec === 100 &&
    mergeUsageState(newerDay, staleDay).history['2026-11-16'] === 9000,
  mergeUsageState(newerDay, staleDay),
);
check(
  'merge accepts the newer day from either side',
  mergeUsageState(staleDay, newerDay).day === '2026-11-17',
  mergeUsageState(staleDay, newerDay),
);

/* A deliberate settings change must also survive the midnight rollover: the
   fresh day carries the new counters, the older day carries the newer stamp. */
const settingsOnOldDay = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 9000,
  settings: { limitMinutes: 90 },
  settingsChangedAt: 5000,
});
const freshNewDay = normalizeUsageState({ day: '2026-11-17', usedSec: 10 });
check(
  'merge keeps a deliberate settings change across the day rollover',
  mergeUsageState(settingsOnOldDay, freshNewDay).settings.limitMinutes === 90 &&
    mergeUsageState(settingsOnOldDay, freshNewDay).day === '2026-11-17',
  mergeUsageState(settingsOnOldDay, freshNewDay),
);
check(
  'merge keeps a deliberate settings change when the new day arrives first',
  mergeUsageState(freshNewDay, settingsOnOldDay).settings.limitMinutes === 90,
  mergeUsageState(freshNewDay, settingsOnOldDay),
);

console.log('\n' + (failures === 0 ? 'all checks passed' : failures + ' check(s) failed'));
process.exitCode = failures === 0 ? 0 : 1;
