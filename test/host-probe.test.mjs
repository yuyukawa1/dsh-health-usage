/**
 * Development-only checks for the Host half's page/holiday parsers.
 *
 * These run without DSH: index.js only defines constants and the plugin entry,
 * so importing it here has no side effects. Usage:
 *   node test/host-probe.test.mjs   (or ELECTRON_RUN_AS_NODE=1 "<exe>" ...)
 */
import {
  EXPECTED_WINDOWS,
  mergeUsageState,
  normalizeUsageState,
  parseHolidayYear,
  parsePeakRule,
} from '../index.js';

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('  ok  ' + name);
  } else {
    failures += 1;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' -> ' + JSON.stringify(detail)));
  }
}

const OFFICIAL_SENTENCE =
  '<p>(2) 空闲时段价格为高峰时段价格的一半。北京时间周一至周五（不含中国法定节假日）' +
  '9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段，包括周末及中国法定节假日全天均为空闲时段。</p>';

const rule = parsePeakRule(OFFICIAL_SENTENCE);
check('official sentence is recognized', rule.found === true, rule);
check(
  'official windows are 09:00–12:00 and 14:00–18:00',
  JSON.stringify(rule.windows) === JSON.stringify(EXPECTED_WINDOWS),
  rule.windows,
);
check('weekday claim is captured', rule.weekday === true);
check('holiday claim is captured', rule.holiday === true);

const changed = parsePeakRule(
  '<p>北京时间周一至周五 9:00 - 11:30、13:00 - 18:00 为高峰时段。</p>',
);
check(
  'an edited window is reported as parsed, not as the expected one',
  changed.found === true &&
    JSON.stringify(changed.windows) === JSON.stringify([[540, 690], [780, 1080]]) &&
    JSON.stringify(changed.windows) !== JSON.stringify(EXPECTED_WINDOWS),
  changed.windows,
);

check(
  'a page without the anchor is not guessed at',
  parsePeakRule('<p>价格页面改版了</p>').found === false,
);
check(
  'an empty page is not guessed at',
  parsePeakRule('').found === false,
);

const holidays = parseHolidayYear({
  code: 0,
  holiday: {
    '01-01': { holiday: true, name: '元旦', date: '2027-01-01' },
    '01-02': { holiday: true, name: '元旦', date: '2027-01-02' },
    '01-31': { holiday: false, name: '补班', date: '2027-01-31' },
    '02-05': { holiday: true, name: '春节', date: '2027-02-05' },
  },
});
check(
  'only statutory off-days are kept',
  Object.keys(holidays).length === 3 &&
    holidays['2027-01-01'] === '元旦' &&
    holidays['2027-01-31'] === undefined,
  holidays,
);

check(
  'a not-yet-published year yields no days',
  Object.keys(parseHolidayYear({ code: 0, holiday: {} })).length === 0,
);
check('a failed payload yields no days', Object.keys(parseHolidayYear(null)).length === 0);
check(
  'a malformed entry is ignored',
  Object.keys(
    parseHolidayYear({ code: 0, holiday: { x: { holiday: true, date: '2027/1/1' } } }),
  ).length === 0,
);

const usage = normalizeUsageState({
  day: '2026-11-16',
  usedSec: 3600,
  ackedThroughSec: 1800,
  dismissed: false,
  settings: { timerEnabled: false, chipEnabled: true, limitMinutes: 300 },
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
  'usage state keeps the toggles and limit',
  usage.settings.timerEnabled === false &&
    usage.settings.chipEnabled === true &&
    usage.settings.limitMinutes === 300,
  usage.settings,
);
const clamped = normalizeUsageState({ day: '2026-11-16', usedSec: 999999, settings: { limitMinutes: 5000 } });
check(
  'usage state is clamped to its bounds',
  clamped.usedSec === 86400 && clamped.settings.limitMinutes === 720,
  clamped,
);
const defaults = normalizeUsageState({ day: '2026-11-16', usedSec: 0 });
check(
  'usage state fills safe defaults',
  defaults.ackedThroughSec === 0 &&
    defaults.settings.timerEnabled === true &&
    defaults.settings.chipEnabled === true &&
    defaults.settings.limitMinutes === 180,
  defaults,
);
check('usage state rejects a missing day', normalizeUsageState({ usedSec: 10 }) === null);
check('usage state rejects a malformed day', normalizeUsageState({ day: '16/11/2026', usedSec: 10 }) === null);

/* Two tabs post their own totals; the Host keeps the larger same-day value. */
const earlier = normalizeUsageState({ day: '2026-11-16', usedSec: 600, ackedThroughSec: 3600 });
const later = normalizeUsageState({ day: '2026-11-16', usedSec: 420, ackedThroughSec: 7200, dismissed: true });
const merged = mergeUsageState(earlier, later);
check('merge keeps the larger used seconds', merged.usedSec === 600, merged);
check('merge keeps the larger acknowledged mark', merged.ackedThroughSec === 7200, merged);
check('merge keeps a dismissal from either tab', merged.dismissed === true, merged);
check(
  'merge lets the latest settings win',
  mergeUsageState(earlier, { ...later, settings: { timerEnabled: false, chipEnabled: false, limitMinutes: 90 } }).settings.limitMinutes === 90,
);
check(
  'merge resets on a new day',
  mergeUsageState(earlier, normalizeUsageState({ day: '2026-11-17', usedSec: 10 })).usedSec === 10,
);
check('merge without an existing state takes the incoming one', mergeUsageState(null, later) === later);

console.log('\n' + (failures === 0 ? 'all checks passed' : failures + ' check(s) failed'));
process.exitCode = failures === 0 ? 0 : 1;
