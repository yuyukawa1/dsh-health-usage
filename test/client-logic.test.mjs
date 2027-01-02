// SPDX-License-Identifier: MIT
// Copyright (c) 2026 yuyukawa1

/**
 * Development-only smoke test for client.js outside the browser.
 *
 * Runs the real Client module in a vm context with a fake window/document/React
 * so the tracking rules, the reminder state machine, and the rendered structure
 * can be checked without a browser. Not shipped: package.json "files" omits test/.
 *
 * Usage: node test/client-logic.test.mjs   (or ELECTRON_RUN_AS_NODE=1 "<exe>" ...)
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { mergeUsageState, normalizeUsageState } from '../index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');
const STORAGE_KEY = '@local/dsh-health-usage/state/v1';
const SETTINGS_KEY = '@local/dsh-health-usage/settings/v2';
const TOKEN_ALERTS_KEY = '@local/dsh-health-usage/token-alerts/v1';

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('  ok  ' + name);
  } else {
    failures += 1;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' -> ' + JSON.stringify(detail)));
  }
}

function todayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '-' + month + '-' + day;
}

function shiftKey(day, delta) {
  const [year, month, date] = day.split('-').map(Number);
  const shifted = new Date(year, month - 1, date + delta);
  return todayKey(shifted);
}

/* Epoch milliseconds for a Beijing wall-clock time. */
function bj(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 8 * 3600 * 1000;
}

function makeHarness(initialState, initialSettings, hostState, { alerts, fetch, blockedStorage = false } = {}) {
  const storage = new Map();
  if (initialState) storage.set(STORAGE_KEY, JSON.stringify(initialState));
  if (initialSettings) storage.set(SETTINGS_KEY, JSON.stringify(initialSettings));
  if (alerts) storage.set(TOKEN_ALERTS_KEY, JSON.stringify(alerts));
  const requireStorage = (fn) => (...args) => {
    if (blockedStorage) throw new Error('storage is unavailable');
    return fn(...args);
  };

  const clock = { now: Date.now(), intervals: [], timeouts: [], inputListeners: [] };
  const listeners = new Map();

  const windowEvents = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length > 0) super(...args);
      else super(clock.now);
    }
    static now() {
      return clock.now;
    }
  }

  const styleTags = [];
  const document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    head: {
      appendChild(tag) {
        tag.connected = true;
        styleTags.push(tag);
      },
    },
    createElement: () => ({
      dataset: {},
      textContent: '',
      connected: false,
      remove() {
        this.connected = false;
      },
    }),
    querySelectorAll: (selector) =>
      styleTags.filter(
        (tag) => tag.connected && selector === 'style[data-plugin="' + tag.dataset.plugin + '"]',
      ),
    addEventListener() {},
    removeEventListener() {},
  };

  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    open() {},
    localStorage: {
      getItem: requireStorage((key) => (storage.has(key) ? storage.get(key) : null)),
      setItem: requireStorage((key, value) => storage.set(key, String(value))),
      removeItem: requireStorage((key) => storage.delete(key)),
    },
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
    setInterval(fn) {
      clock.intervals.push(fn);
      return clock.intervals.length;
    },
    clearInterval(id) {
      clock.intervals[id - 1] = null;
    },
    setTimeout(fn) {
      clock.timeouts.push(fn);
      return clock.timeouts.length;
    },
    clearTimeout(id) {
      clock.timeouts[id - 1] = null;
    },
    focus() {},
    fetch: fetch ?? (
      hostState === undefined
        ? undefined
        : async (_url, options) => {
            if (options && options.method === 'POST') return { ok: true, json: async () => ({}) };
            return { ok: true, json: async () => hostState };
          }),
  };

  let loaded = null;
  window.__ModuleLoader__ = {
    load(definition) {
      loaded = definition;
    },
  };

  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children };
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}];
    },
    useEffect(fn) {
      fn();
    },
  };

  const context = vm.createContext({
    window,
    document,
    Date: FakeDate,
    console,
    JSON,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    require(name) {
      if (name === 'react') return React;
      throw new Error('unexpected require: ' + name);
    },
  });

  vm.runInContext(source, context, { filename: 'client.js' });
  if (loaded === null) throw new Error('client module did not call __ModuleLoader__.load');

  const registrations = new Map();
  const dictionaries = new Map();
  const effects = [];
  const effectFns = [];
  const locale = {
    revisions: 0,
    register(namespace, dicts) {
      dictionaries.set(namespace, dicts);
      return () => {};
    },
    bind() {
      return (key, params) => (params ? key + '|' + JSON.stringify(params) : key);
    },
    getLocale() {
      return { active: 'zh', locales: ['zh', 'en'], revision: this.revisions };
    },
    subscribe() {
      return () => {};
    },
  };
  const ctx = {
    locale,
    slots: {
      inject(_name, callback) {
        callback();
        return () => {};
      },
      register(meta, component) {
        const wrapped = (props = {}) =>
          component({ ...(meta.inject ? meta.inject(props.sessionId) : {}), ...props });
        registrations.set(meta.name + '::' + meta.id, wrapped);
        return () => {};
      },
    },
    effect(fn) {
      effectFns.push(fn);
      effects.push(fn());
    },
  };

  loaded.factory(context.require).apply(ctx);

  const component = (name, id) => {
    const found = registrations.get(name + '::' + id);
    if (!found) throw new Error('missing registration for ' + name + '::' + id);
    return found;
  };

  function buttons(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (node.type === 'button') out.push(node);
    for (const child of node.children ?? []) buttons(child, out);
    return out;
  }

  function texts(node, out = []) {
    if (node === null || node === undefined) return out;
    if (typeof node === 'string' || typeof node === 'number') {
      out.push(String(node));
      return out;
    }
    for (const child of node.children ?? []) texts(child, out);
    return out;
  }

  function read() {
    const raw = storage.get(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  function fire(type) {
    for (const fn of listeners.get(type) ?? []) fn();
  }

  function tick(times = 1) {
    for (let i = 0; i < times; i += 1) {
      clock.now += 5000;
      for (const interval of clock.intervals) {
        if (interval) interval();
      }
    }
  }

  return {
    clock,
    document,
    storage,
    read,
    fire,
    tick,
    component,
    buttons,
    texts,
    effects,
    effectFns,
    styleTags,
    dictionaries,
  };
}
/* Advance `times` ticks while simulating steady input, so the 3-minute idle
   cutoff does not pause the timer in scenarios that model a user who is typing. */
function busy(h, times) {
  for (let i = 0; i < times; i += 1) {
    h.fire('focus');
    h.tick();
  }
}

function scenario(title, run) {
  console.log('\n# ' + title);
  run();
}

scenario('counting only while visible, focused, and recently active', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');

  h.tick(3);
  check('3 active ticks add 15s', h.read().usedSec === 15, h.read());

  h.document.hasFocus = () => false;
  h.tick();
  check('unfocused tick does not count', h.read().usedSec === 15, h.read());

  h.document.hasFocus = () => true;
  h.document.visibilityState = 'hidden';
  h.tick();
  check('hidden tick does not count', h.read().usedSec === 15, h.read());

  h.document.visibilityState = 'visible';
  h.clock.now += 31 * 60 * 1000;
  h.tick();
  check('idle tick does not count', h.read().usedSec === 15, h.read());

  const tree = pill();
  check('pill renders today label', h.texts(tree).some((text) => text.startsWith('pill.today')), h.texts(tree));
});

scenario('returning from a hidden tab does not charge hidden time', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  h.component('conversation.session.header.utilities', 'health-usage');

  h.tick(3);
  check('3 active ticks add 15s', h.read().usedSec === 15, h.read());

  h.document.visibilityState = 'hidden';
  h.fire('visibilitychange');
  h.clock.now += 31 * 60 * 1000; // hidden for a long time; interval callbacks suspended
  h.document.visibilityState = 'visible';
  h.fire('visibilitychange');
  check('returning does not count a TICK_MS of hidden time', h.read().usedSec === 15, h.read());
});

scenario('daily rollover resets the counter', () => {
  const h = makeHarness({ day: '2000-01-01', usedSec: 5000, dismissed: false });
  check('old day resets to 0', h.read().usedSec === 0 && h.read().day === todayKey(), h.read());
  h.tick();
  check('counting resumes on the new day', h.read().usedSec === 5, h.read());
});

scenario('a day rollover archives the ended day into history', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 5000, dismissed: false });
  h.tick();
  const oldDay = todayKey(new Date(h.clock.now));
  h.clock.now += 24 * 3600 * 1000;
  h.tick();
  const next = h.read();
  check('the new day starts at zero', next.usedSec === 0 && next.day === todayKey(new Date(h.clock.now)), next);
  check('the old day total is kept for the chart', next.history?.[oldDay] === 5005, next.history);
});

scenario('an old cached state moves its total into history on load', () => {
  const oldDay = shiftKey(todayKey(), -1);
  const h = makeHarness({ day: oldDay, usedSec: 4200, dismissed: false });
  h.tick();
  const stored = h.read();
  check('load archived yesterday', stored.history?.[oldDay] === 4200, stored);
  const h2 = makeHarness({ day: todayKey(), usedSec: 0, history: { [oldDay]: 3600 } });
  const pill = h2.component('conversation.session.header.utilities', 'health-usage');
  const tip = h2.component('shell.overlay', 'health-usage-history-tip');
  const rect = { left: 400, top: 10, width: 100, height: 24, bottom: 34, right: 500 };
  pill().props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => rect } });
  check('history survives a reload for the tooltip', tip() !== null);
});

scenario('hovering the pill shows the newest page of the 21-day bar chart', () => {
  const today = todayKey();
  const yesterday = shiftKey(today, -1);
  const twoDaysAgo = shiftKey(today, -2);
  const h = makeHarness({
    day: today,
    usedSec: 3600,
    dismissed: false,
    history: { [yesterday]: 5400, [twoDaysAgo]: 1800 },
  });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');
  const tip = h.component('shell.overlay', 'health-usage-history-tip');
  check('the tooltip is hidden before hover', tip() === null);

  const rect = { left: 400, top: 10, width: 100, height: 24, bottom: 34, right: 500 };
  pill().props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => rect } });
  const outer = tip();
  const panel = outer && typeof outer.type === 'function' ? outer.type(outer.props) : outer;
  check('hovering the pill shows the panel', panel !== null && panel.props.className === 'dhu-tip', panel);
  check('the panel exposes a tooltip role', panel.props.role === 'tooltip');

  const columns = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'div' && String(node.props.className).startsWith('dhu-bar-col')) columns.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(panel);
  check('the newest page has seven day columns', columns.length === 7, columns.length);
  const allTexts = h.texts(panel).join('|');
  check('the chart labels history values', allTexts.includes('1h30m') && allTexts.includes('1h'), allTexts);
  check('the last column is labelled today', allTexts.includes('tip.today') || allTexts.includes('今天'), allTexts);
  check('the header shows the 21-day total', allTexts.includes('tip.total'), allTexts);

  const beforeLeave = h.clock.timeouts.length;
  pill().props.onMouseLeave();
  check('the tooltip stays briefly while the pointer can move into it', tip() !== null);
  for (const timer of h.clock.timeouts.slice(beforeLeave)) if (timer) timer();
  check('leaving the pill without entering the panel hides the tooltip', tip() === null);
});

scenario('the hover chart pages left and right across 21 days', () => {
  const today = todayKey();
  const history = {};
  for (let daysAgo = 1; daysAgo <= 20; daysAgo += 1) {
    history[shiftKey(today, -daysAgo)] = daysAgo * 300;
  }
  const h = makeHarness({ day: today, usedSec: 3600, dismissed: false, history });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');
  const tip = h.component('shell.overlay', 'health-usage-history-tip');
  const rect = { left: 400, top: 10, width: 100, height: 24, bottom: 34, right: 500 };
  const show = () =>
    pill().props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => rect } });
  const readPanel = () => {
    const outer = tip();
    return outer && typeof outer.type === 'function' ? outer.type(outer.props) : outer;
  };
  const columnsOf = (panel) => {
    const columns = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (
        node.type === 'div' &&
        typeof node.props?.className === 'string' &&
        node.props.className.startsWith('dhu-bar-col')
      ) {
        columns.push(node);
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(panel);
    return columns;
  };
  const totalOf = (panel) => {
    const prefix = 'tip.total|';
    const row = h.texts(panel).find((text) => typeof text === 'string' && text.startsWith(prefix));
    return row ? JSON.parse(row.slice(prefix.length)).duration : '';
  };
  const expectedTotal = 'duration.hm|{"hours":18,"minutes":30}';
  const hasPageLabel = (panel, page) => {
    const expected = 'tip.scope · tip.page|{"page":' + page + ',"pages":3}';
    return h.texts(panel).some((text) => text === expected);
  };
  const labelsOf = (panel) => h.texts(panel).join('|');

  show();
  let panel = readPanel();
  let columns = columnsOf(panel);
  let buttons = h.buttons(panel);
  check(
    'the first page shows the newest seven days oldest to newest',
    columns.length === 7 &&
      columns[0].props.key === shiftKey(today, -6) &&
      columns[6].props.key === today,
    columns.map((column) => column.props.key),
  );
  check('the default newest page is labelled 3 of 3', hasPageLabel(panel, 3));
  check('the header total covers all 21 days', totalOf(panel) === expectedTotal, totalOf(panel));
  check(
    'the pager has a left older button and a right newer button',
    buttons.length === 2 &&
      buttons[0].props['aria-label'] === 'tip.older' &&
      buttons[1].props['aria-label'] === 'tip.newer',
  );
  check(
    'the newest page disables only the newer arrow',
    buttons[0].props.disabled === false && buttons[1].props.disabled === true,
  );
  const sectionOrder = panel.children.map((child) => child.props?.className);
  check(
    'the old title and separate footnote are gone, leaving the pager as the bottom section',
    sectionOrder.join('|') === 'dhu-tip-head|dhu-tip-chart|dhu-tip-pager',
    sectionOrder,
  );
  check(
    'the header uses the local-only wording and the right side still carries the total',
    panel.children[0].children[0].props.className === 'dhu-tip-title' &&
      h.texts(panel.children[0].children[0]).includes('tip.local') &&
      panel.children[0].children[1].props.className === 'dhu-tip-total' &&
      !h.texts(panel).includes('tip.title') &&
      !h.texts(panel).includes('tip.note'),
    h.texts(panel.children[0]),
  );
  const pager = panel.children[2];
  check(
    'the bottom row has the older arrow on the left, the centered page label, and the newer arrow on the right',
    pager.children.length === 3 &&
      pager.children[0].type === 'button' &&
      pager.children[0].props['aria-label'] === 'tip.older' &&
      pager.children[1].type === 'span' &&
      pager.children[1].props.className === 'dhu-tip-page' &&
      pager.children[2].type === 'button' &&
      pager.children[2].props['aria-label'] === 'tip.newer',
    pager.children.map((child) => child.props?.['aria-label'] ?? child.props?.className),
  );
  check(
    'the centered page label shares the row width between the arrows',
    source.includes('.dhu-tip-page {\n        flex: 1 1 auto;\n        text-align: center;'),
  );
  check(
    'the centered bottom text joins the remaining scope sentence with page 3 of 3 and has no date range',
    h.texts(pager.children[1]).includes('tip.scope · tip.page|{"page":3,"pages":3}') &&
      !h.texts(panel).some((text) => typeof text === 'string' && text.includes(' – ')),
    h.texts(pager.children[1]),
  );

  buttons[0].props.onClick();
  panel = readPanel();
  columns = columnsOf(panel);
  buttons = h.buttons(panel);
  check(
    'the left arrow shows days 7 through 13 ago',
    columns.length === 7 &&
      columns[0].props.key === shiftKey(today, -13) &&
      columns[6].props.key === shiftKey(today, -7),
    columns.map((column) => column.props.key),
  );
  check('the middle page is labelled 2 of 3', hasPageLabel(panel, 2));
  check('the middle page shows that week values', labelsOf(panel).includes('35m'));
  check('both arrows are enabled on the middle page', buttons[0].props.disabled === false && buttons[1].props.disabled === false);
  check('the header total stays the 21-day total on page 2', totalOf(panel) === expectedTotal, totalOf(panel));

  buttons[0].props.onClick();
  panel = readPanel();
  columns = columnsOf(panel);
  buttons = h.buttons(panel);
  check(
    'the left arrow again shows days 14 through 20 ago',
    columns.length === 7 &&
      columns[0].props.key === shiftKey(today, -20) &&
      columns[6].props.key === shiftKey(today, -14),
    columns.map((column) => column.props.key),
  );
  check('the oldest page is labelled 1 of 3', hasPageLabel(panel, 1));
  check('the oldest page shows its oldest day value', labelsOf(panel).includes('1h40m'));
  check('the oldest page disables only the older arrow', buttons[0].props.disabled === true && buttons[1].props.disabled === false);

  buttons[1].props.onClick();
  panel = readPanel();
  columns = columnsOf(panel);
  buttons = h.buttons(panel);
  check('the right arrow returns to the middle page', hasPageLabel(panel, 2, shiftKey(today, -13), shiftKey(today, -7)));
  buttons[1].props.onClick();
  panel = readPanel();
  columns = columnsOf(panel);
  check(
    'the right arrow returns to the newest page',
    columns[0].props.key === shiftKey(today, -6) && columns[6].props.key === today,
    columns.map((column) => column.props.key),
  );

  let prevented = 0;
  pill().props.onKeyDown({ key: 'ArrowLeft', preventDefault() { prevented += 1; } });
  panel = readPanel();
  columns = columnsOf(panel);
  check(
    'ArrowLeft on the pill turns to older days',
    prevented === 1 &&
      hasPageLabel(panel, 2, shiftKey(today, -13), shiftKey(today, -7)) &&
      columns[0].props.key === shiftKey(today, -13) &&
      columns[6].props.key === shiftKey(today, -7),
  );
  pill().props.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
  panel = readPanel();
  columns = columnsOf(panel);
  check('ArrowRight on the pill returns to newer days', columns[6].props.key === today);

  buttons = h.buttons(panel);
  buttons[0].props.onClick();
  panel = readPanel();
  check('page 2 is open before moving the pointer into the panel', hasPageLabel(panel, 2, shiftKey(today, -13), shiftKey(today, -7)));
  const beforePillLeave = h.clock.timeouts.length;
  pill().props.onMouseLeave();
  check('leaving the pill starts a short grace period instead of closing instantly', readPanel() !== null);
  panel.props.onMouseEnter();
  for (const timer of h.clock.timeouts.slice(beforePillLeave)) if (timer) timer();
  panel = readPanel();
  check(
    'entering the panel cancels the hide and keeps the current page',
    panel !== null && hasPageLabel(panel, 2, shiftKey(today, -13), shiftKey(today, -7)),
  );

  const beforeTipLeave = h.clock.timeouts.length;
  panel.props.onMouseLeave();
  check('the panel stays open during its leave grace period', readPanel() !== null);
  for (const timer of h.clock.timeouts.slice(beforeTipLeave)) if (timer) timer();
  check('leaving the panel hides it after the grace period', tip() === null);

  show();
  panel = readPanel();
  columns = columnsOf(panel);
  check(
    'opening again starts on the newest page',
    hasPageLabel(panel, 3, shiftKey(today, -6), today) &&
      columns[0].props.key === shiftKey(today, -6) &&
      columns[6].props.key === today,
  );
});

scenario('each bar uses the ring traffic-light scale against the daily limit', () => {
  const today = todayKey();
  const h = makeHarness({
    day: today,
    usedSec: 6500,
    dismissed: false,
    history: {
      [shiftKey(today, -1)]: 9000,
      [shiftKey(today, -2)]: 3000,
      [shiftKey(today, -3)]: 0,
    },
  });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');
  const tip = h.component('shell.overlay', 'health-usage-history-tip');
  const rect = { left: 400, top: 10, width: 100, height: 24, bottom: 34, right: 500 };
  pill().props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => rect } });
  const outer = tip();
  const panel = outer && typeof outer.type === 'function' ? outer.type(outer.props) : outer;
  const byKey = {};
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'div' && String(node.props.className).includes('dhu-bar-col--')) {
      byKey[node.props.key] = String(node.props.className);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(panel);
  const classNameToday = byKey[today] ?? '';
  const classNameOver = byKey[shiftKey(today, -1)] ?? '';
  const classNameOk = byKey[shiftKey(today, -2)] ?? '';
  const classNameEmpty = byKey[shiftKey(today, -3)] ?? '';
  check('today at ~90% is amber', classNameToday.includes('dhu-bar-col--warn') && classNameToday.includes('dhu-bar-col--today'), classNameToday);
  check('125% is red', classNameOver.includes('dhu-bar-col--over'), classNameOver);
  check('below 80% is green', classNameOk.includes('dhu-bar-col--ok'), classNameOk);
  check('zero usage stays neutral', classNameEmpty.includes('dhu-bar-col--empty'), classNameEmpty);
});

scenario('crossing the limit shows the reminder and hides after acknowledging', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 10800 - 5, dismissed: false });
  const reminder = h.component('shell.overlay', 'health-usage');
  h.tick();
  check('counter crossed the limit', h.read().usedSec === 10800, h.read());

  const tree = reminder();
  check('reminder card renders', tree !== null && tree.props.className === 'dhu-card', tree);
  check('card exposes both actions', h.buttons(tree).length === 2, h.buttons(tree).length);

  const [ack, dismiss] = h.buttons(tree);
  check('first action acknowledges', h.texts(ack).some((text) => text.startsWith('reminder.ack')), h.texts(ack));
  ack.props.onClick();
  check('acknowledge records the limit tier', h.read().ackedThroughSec === 10800, h.read());
  check('card hides after acknowledging', reminder() === null);

  busy(h, 240);
  check('card returns at the next twenty-minute mark', reminder() !== null);

  const again = h.buttons(reminder())[1];
  again.props.onClick();
  check('dismiss marks today as done', h.read().dismissed === true, h.read());
  check('card hides after dismiss', reminder() === null);
});

scenario('forty-five-minute nudges before the limit and twenty-minute nudges after it', () => {
  const pre = makeHarness({
    day: todayKey(),
    usedSec: 2700 - 5,
    dismissed: false,
    ackedThroughSec: 0,
  });
  const preReminder = pre.component('shell.overlay', 'health-usage');
  pre.tick();
  check('reminder appears at forty-five minutes by default', preReminder() !== null);
  check('pre-limit copy is used', pre.texts(preReminder()).includes('reminder.titlePre'), pre.texts(preReminder()));
  pre.buttons(preReminder())[0].props.onClick();
  check('acknowledge hides the reminder', preReminder() === null);
  check('acknowledge marks the forty-five-minute tier', pre.read().ackedThroughSec === 2700, pre.read());

  const two = makeHarness({
    day: todayKey(),
    usedSec: 5400 + 5,
    dismissed: false,
    ackedThroughSec: 2700,
  });
  const twoReminder = two.component('shell.overlay', 'health-usage');
  two.tick();
  check('next nudge at the ninety-minute mark', twoReminder() !== null);

  const over = makeHarness({
    day: todayKey(),
    usedSec: 12000 - 5,
    dismissed: false,
    ackedThroughSec: 10800,
  });
  const overReminder = over.component('shell.overlay', 'health-usage');
  over.tick();
  check('twenty-minute nudge after the limit', overReminder() !== null);
  check('over-limit copy is used', over.texts(overReminder()).includes('reminder.title'), over.texts(overReminder()));
});

scenario('the pre-limit interval is configurable', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false }, { preIntervalMinutes: 10 });
  const reminder = h.component('shell.overlay', 'health-usage');
  busy(h, 60); // five minutes at 5 s per tick
  check('no reminder before ten minutes', reminder() === null);
  busy(h, 60); // ten minutes
  check('reminder appears at ten minutes', reminder() !== null);
});

scenario('settings switch the timer and change the two intervals', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 1800, dismissed: false });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');
  const reminder = h.component('shell.overlay', 'health-usage');
  const settingsPage = h.component('settings.section', 'health-usage');

  function inputs(tree) {
    const found = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'input') found.push(node);
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
    return found;
  }

  check('settings page renders', settingsPage() !== null);
  const first = settingsPage();
  check('settings page shows today usage', h.texts(first).some((text) => text.startsWith('settings.today')), h.texts(first));
  const fields = inputs(first);
  const boxes = fields.filter((field) => field.props.type === 'checkbox');
  const numbers = fields.filter((field) => field.props.type === 'number');
  check('four switches and five fields', boxes.length === 4 && numbers.length === 5, fields.length);
  check('switches use Material 3 switch semantics', boxes.every((box) => box.props.role === 'switch'));
  check(
    'controls are grouped into three Material 3 sections',
    ['settings.groupDaily', 'settings.groupToken', 'settings.groupTask'].every((key) =>
      h.texts(first).some((text) => text.startsWith(key)),
    ),
    h.texts(first),
  );
  check('timer is on by default', boxes[0].props.checked === true);
  check('session token reminders are on by default', boxes[1].props.checked === true);
  check('long-turn reminders are on by default', boxes[2].props.checked === true);
  check('automatic stopping is off by default', boxes[3].props.checked === false);
  check('the limit defaults to 120 minutes', numbers[0].props.value === '120');
  check('the pre-limit interval defaults to 45 minutes', numbers[1].props.value === '45');
  check('the token threshold defaults to 150 million', numbers[2].props.value === '150');
  check('the long-turn reminder defaults to 30 minutes', numbers[3].props.value === '30');
  check('the long-turn stop defaults to 60 minutes', numbers[4].props.value === '60');

  check('under the default limit nothing reminds', reminder() === null);

  boxes[0].props.onChange({ target: { checked: false } });
  check('switching the timer off hides the pill', pill() === null);
  check('switching the timer off hides the reminder', reminder() === null);

  const second = inputs(settingsPage());
  second.filter((field) => field.props.type === 'checkbox')[0].props.onChange({ target: { checked: true } });
  check('switching the timer back on restores the pill', pill() !== null);

  inputs(settingsPage())
    .filter((field) => field.props.type === 'number')[0]
    .props.onBlur({ target: { value: '30' } });
  check('a thirty-minute limit brings the reminder up', reminder() !== null);
  check('the pill turns amber at the new limit', pill().props.className.includes('dhu-pill--warn'), pill().props.className);
});

scenario('settings changes show a saved hint that fades on its own', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const settingsPage = h.component('settings.section', 'health-usage');

  const toast = (tree) => {
    const walk = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (node.type === 'div' && typeof node.props?.className === 'string' && node.props.className.includes('dhu-settings-toast')) return node;
      for (const child of node.children ?? []) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(tree);
  };
  const activeTimeouts = () => h.clock.timeouts.filter((fn) => typeof fn === 'function').length;
  const hideHint = () => {
    const timeouts = h.clock.timeouts;
    for (let index = timeouts.length - 1; index >= 0; index -= 1) {
      if (typeof timeouts[index] === 'function') {
        const fn = timeouts[index];
        timeouts[index] = null;
        fn();
        return;
      }
    }
    throw new Error('no pending hint timeout');
  };
  const visible = (tree) => {
    const node = toast(tree);
    return Boolean(node) && node.props.className.includes('dhu-settings-toast--visible') && h.texts(tree).includes('settings.saved');
  };
  const numbers = (tree = settingsPage()) => inputsOf(tree).filter((input) => input.props.type === 'number');
  const checkboxes = () => inputsOf(settingsPage()).filter((input) => input.props.type === 'checkbox');

  const initial = settingsPage();
  const initialToast = toast(initial);
  check('a status live region exists before any change', initialToast?.props?.role === 'status' && initialToast?.props?.['aria-live'] === 'polite');
  check('the saved hint is hidden initially', !visible(initial));

  const numberCases = [
    { label: 'daily limit', value: '90' },
    { label: 'pre-limit reminder', value: '30' },
    { label: 'token threshold', value: '200' },
    { label: 'task warning', value: '40' },
    { label: 'task auto-stop', value: '90' },
  ];
  numberCases.forEach((entry, index) => {
    numbers()[index].props.onBlur({ target: { value: entry.value } });
    const shown = settingsPage();
    check(entry.label + ' change shows the saved hint', visible(shown), h.texts(shown));
    check(entry.label + ' arms the auto-hide timer', activeTimeouts() >= 1);
    hideHint();
    check(entry.label + ' hint hides automatically', !visible(settingsPage()));
  });

  numbers()[1].props.onKeyDown({ key: 'Enter', preventDefault() {}, currentTarget: { value: '35' } });
  check('pressing Enter on a number field shows the saved hint', visible(settingsPage()));
  hideHint();

  numbers()[1].props.onBlur({ target: { value: '35' } });
  const afterSame = settingsPage();
  check('re-entering the same value does not show the hint', !visible(afterSame));

  numbers()[0].props.onBlur({ target: { value: 'abc' } });
  const afterInvalid = settingsPage();
  check('invalid input does not show the hint', !visible(afterInvalid));
  check('invalid input restores the saved limit', numbers(afterInvalid)[0].props.value === '90', numbers(afterInvalid)[0].props.value);

  const toggleCases = [
    { label: 'timer switch', checked: false },
    { label: 'token alert switch', checked: false },
    { label: 'task watch switch', checked: false },
    { label: 'task auto-stop switch', checked: true },
  ];
  toggleCases.forEach((entry, index) => {
    checkboxes()[index].props.onChange({ target: { checked: entry.checked } });
    const shown = settingsPage();
    check(entry.label + ' change shows the saved hint', visible(shown), h.texts(shown));
    check(entry.label + ' arms the auto-hide timer', activeTimeouts() >= 1);
    hideHint();
    check(entry.label + ' hint hides automatically', !visible(settingsPage()));
  });
});

scenario('numeric settings keep only the wrapper focus halo', () => {
  check(
    'the focused input override outweighs the global skin ring',
    source.includes('.dhu-limit .dhu-number:focus-visible {\n        outline: none !important;'),
  );
  check(
    'the wrapper still draws the light focus halo',
    source.includes('.dhu-limit:focus-within {') && source.includes('box-shadow: 0 0 0 3px color-mix(in srgb, var(--dhu-m3-primary) 24%, transparent);'),
  );
});

scenario('history chart dates and durations use the strong label color', () => {
  for (const selector of ['dhu-bar-value', 'dhu-bar-day', 'dhu-bar-date', 'dhu-tip-page']) {
    const start = source.indexOf('.' + selector + ' {');
    const block = source.slice(start, source.indexOf('}', start));
    check(selector + ' uses the primary label color', block.includes('color: var(--dsw-alias-label-primary);'), block);
  }
});

scenario('dark mode keeps the settings switches blue', () => {
  const switchRules = source.slice(
    source.indexOf('.dhu-check:checked + .dhu-switch-track {'),
    source.indexOf('.dhu-limit {'),
  );
  check(
    'switches read the dedicated accent variables',
    switchRules.includes('border-color: var(--dhu-switch-accent);') &&
      switchRules.includes('background: var(--dhu-switch-accent);') &&
      switchRules.includes('background: var(--dhu-switch-on-accent);') &&
      switchRules.includes('color-mix(in srgb, var(--dhu-switch-accent) 35%, transparent)'),
  );
  check(
    'dark mode swaps the switch accent to blue',
    source.includes(":is(:root[data-theme='dark'], html[data-w11-scheme='dark']) .dhu-settings {") &&
      source.includes('--dhu-switch-accent: #a8c7fa;') &&
      source.includes('--dhu-switch-on-accent: #003258;'),
  );
});

scenario('scrolling the settings page cannot spin a focused number field', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const settingsPage = h.component('settings.section', 'health-usage');
  const numbers = () => inputsOf(settingsPage()).filter((field) => field.props.type === 'number');
  const fields = numbers();
  check('all five numeric settings render', fields.length === 5, fields.length);
  check(
    'every numeric setting handles wheel',
    fields.every((field) => typeof field.props.onWheel === 'function'),
    fields.map((field) => typeof field.props.onWheel),
  );
  const labels = ['daily limit', 'pre-limit interval', 'token threshold', 'long-turn reminder', 'auto-stop'];
  for (const [index, label] of labels.entries()) {
    const field = numbers()[index];
    let blurred = false;
    let prevented = false;
    field.props.onWheel({
      currentTarget: {
        blur() {
          blurred = true;
        },
      },
      preventDefault() {
        prevented = true;
      },
    });
    check(label + ' blurs on wheel so the native spinner cannot run', blurred);
    check(label + ' leaves the wheel gesture to page scrolling', !prevented);
  }
});

scenario('English settings copy matches the actual defaults', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const settings = h.component('settings.section', 'health-usage')();
  const numbers = inputsOf(settings).filter((field) => field.props.type === 'number');
  const en = h.dictionaries.get('health-usage').en;
  check(
    'the reminder hint names the default reminder time',
    en['settings.taskWarnHint'].includes('(' + numbers[3].props.value + ' by default)'),
    en['settings.taskWarnHint'],
  );
  check(
    'the stop hint names the default stop time',
    en['settings.taskStopHint'].includes('(' + numbers[4].props.value + ' by default)'),
    en['settings.taskStopHint'],
  );
});

scenario('the usage ring follows a green / amber / red scale', () => {
  const at = (minutes) =>
    makeHarness(
      { day: todayKey(), usedSec: minutes * 60, dismissed: false },
      { limitMinutes: 60 },
    ).component('conversation.session.header.utilities', 'health-usage')();
  check('green well below the limit', at(30).props.className.includes('dhu-pill--ok'), at(30).props.className);
  check('amber from eighty percent', at(48).props.className.includes('dhu-pill--warn'), at(48).props.className);
  check('amber through the limit', at(60).props.className.includes('dhu-pill--warn'), at(60).props.className);
  check('amber at a hundred and twenty percent', at(72).props.className.includes('dhu-pill--warn'), at(72).props.className);
  check('red only past a hundred and twenty percent', at(73).props.className.includes('dhu-pill--over'), at(73).props.className);
});

scenario('a heavy session is nudged once per configured token step', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const notice = h.component('conversation.input.dock', 'token-usage');
  const view = (sessionId, total) =>
    notice({
      sessionId,
      useProjection: () => ({
        uncachedInputTokens: total,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      }),
    });

  check('under the threshold nothing shows', view('s1', 149999999) === null);
  const tree = view('s1', 150000000);
  check('the banner appears at 150M', tree !== null && tree.props.className === 'dhu-notice', tree);
  check('the banner offers acknowledge and mute', h.buttons(tree).length === 2, h.buttons(tree).length);
  check(
    'every billing bucket counts toward the total',
    view('s1', 84000000 + 90000000 + 16000000 + 10000000) !== null,
  );

  h.buttons(tree)[0].props.onClick();
  check(
    'acknowledge remembers the confirmed total',
    JSON.parse(h.storage.get(TOKEN_ALERTS_KEY)).s1 === 150000000,
    h.storage.get(TOKEN_ALERTS_KEY),
  );
  check('the banner hides after acknowledging', view('s1', 150000000) === null);
  check('the banner returns one step later', view('s1', 300000000) !== null);
  check('another session is nudged independently', view('s2', 300000000) !== null);

  h.buttons(view('s1', 300000000))[1].props.onClick();
  check('mute keeps that session quiet at any size', view('s1', 900000000) === null);
  check('mute leaves other sessions alone', view('s2', 400000000) !== null);
});

scenario('the token threshold and switch are configurable', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false }, { tokenAlertMillion: 10 });
  const notice = h.component('conversation.input.dock', 'token-usage');
  const settingsPage = h.component('settings.section', 'health-usage');
  const view = (total) =>
    notice({
      sessionId: 's1',
      useProjection: () => ({
        uncachedInputTokens: total,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      }),
    });

  function inputs(tree) {
    const found = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'input') found.push(node);
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
    return found;
  }

  check('a custom 10M threshold nudges at 10M', view(10000000) !== null);
  check('a custom threshold still ignores smaller totals', view(9999999) === null);

  inputs(settingsPage())
    .filter((field) => field.props.type === 'checkbox')[1]
    .props.onChange({ target: { checked: false } });
  check('switching token reminders off hides the banner', view(20000000) === null);
  inputs(settingsPage())
    .filter((field) => field.props.type === 'checkbox')[1]
    .props.onChange({ target: { checked: true } });

  const numbers = inputs(settingsPage()).filter((field) => field.props.type === 'number');
  numbers[2].props.onBlur({ target: { value: '20' } });
  const updated = inputs(settingsPage()).filter((field) => field.props.type === 'number')[2];
  check('the committed threshold shows in the field', updated.props.value === '20', updated.props.value);
  check('the new threshold controls the nudge', view(20000000) !== null);
  check('below the new threshold nothing shows', view(19999999) === null);
});

function inputsOf(tree) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'input') found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return found;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function scenarioAsync(title, run) {
  console.log('\n# ' + title);
  await run();
}

await scenarioAsync('token actions migrate and sync across tabs and origins', async () => {
  const initial = { day: todayKey(), usedSec: 0 };
  const muted = 1e15;
  let host = normalizeUsageState(initial);
  const fetch = async (_url, options) => {
    if (options.method === 'POST') {
      host = mergeUsageState(host, normalizeUsageState(JSON.parse(options.body)));
    }
    return { ok: true, json: async () => structuredClone(host) };
  };
  function tab(alerts, blockedStorage) {
    const harness = makeHarness(initial, undefined, undefined, { alerts, fetch, blockedStorage });
    const notice = harness.component('conversation.input.dock', 'token-usage');
    return {
      harness,
      view: (sessionId, total) => notice({ sessionId, useProjection: () => ({ uncachedInputTokens: total }) }),
    };
  }
  const first = tab({ legacy: muted, legacyAck: 160000000 });
  await flush();
  check('legacy mute and acknowledgement migrate on load', host.tokenAlerts.legacy === muted &&
    host.tokenAlerts.legacyAck === 160000000, host.tokenAlerts);
  const stale = tab();
  await flush();
  first.harness.buttons(first.view('s1', 200000000))[0].props.onClick();
  await flush();
  check('acknowledge writes immediately', host.tokenAlerts.s1 === 200000000);
  stale.harness.buttons(stale.view('s1', 150000000))[0].props.onClick();
  await flush();
  check('a stale tab cannot lower an acknowledgement', host.tokenAlerts.s1 === 200000000);
  const fresh = tab(undefined, true);
  check('a new origin waits for Host state before showing a banner', fresh.view('legacy', 400000000) === null);
  await flush();
  check('the acknowledgement works without localStorage', fresh.view('s1', 349999999) === null && fresh.view('s1', 350000000) !== null);
  check('the migrated mute works without localStorage', fresh.view('legacy', muted + 300000000) === null);
  fresh.harness.buttons(fresh.view('s1', 350000000))[1].props.onClick();
  await flush();
  check('mute writes to the Host even when storage is blocked', host.tokenAlerts.s1 === muted);
  stale.harness.tick();
  await flush();
  check('the existing tab adopts mute via polling', stale.view('s1', 500000000) === null);
  check('a different session still gets the reminder', stale.view('s2', 150000000) !== null);
});

await scenarioAsync('an unavailable Host leaves the browser fallback usable', async () => {
  const h = makeHarness(undefined, undefined, undefined, {
    alerts: { cached: 1e15 },
    fetch: async () => { throw new Error('Host is unavailable'); },
  });
  const notice = h.component('conversation.input.dock', 'token-usage');
  const view = (sessionId) => notice({ sessionId, useProjection: () => ({ uncachedInputTokens: 150000000 }) });
  await flush();
  check('a cached mute survives an unsuccessful initial load', view('cached') === null);
  check('other sessions still render their notice', view('other') !== null);
});

await scenarioAsync('a long turn is nudged, then disappears with its turn', async () => {
  const startedAt = bj(2026, 11, 19, 10, 0);
  const host = {
    day: todayKey(),
    usedSec: 0,
    activeTasks: { s1: { startedAt, warnMinutes: 30, stopMinutes: 45 } },
  };
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false }, undefined, host);
  const notice = h.component('conversation.input.dock', 'task-watch');
  const settingsPage = h.component('settings.section', 'health-usage');
  const at = (minutes) => {
    h.clock.now = startedAt + minutes * 60 * 1000;
  };
  await flush();

  at(29);
  check('under the reminder time nothing shows', notice({ sessionId: 's1' }) === null);
  at(31);
  const tree = notice({ sessionId: 's1' });
  check(
    'the banner appears after thirty minutes',
    tree !== null && tree.props.className === 'dhu-notice',
    tree,
  );
  check(
    'the copy reports elapsed time without a stop countdown while auto-stop is off',
    h.texts(tree).some((text) => text.startsWith('task.bodyNoAutoStop')),
    h.texts(tree),
  );
  const autoStopBox = () =>
    inputsOf(settingsPage()).filter((field) => field.props.type === 'checkbox')[3];
  autoStopBox().props.onChange({ target: { checked: true } });
  check(
    'turning auto-stop on shows the elapsed and stop times',
    h.texts(notice({ sessionId: 's1' })).some((text) => text.startsWith('task.body|')),
    h.texts(notice({ sessionId: 's1' })),
  );
  autoStopBox().props.onChange({ target: { checked: false } });
  check(
    'turning auto-stop off returns to the reminder-only copy',
    h.texts(notice({ sessionId: 's1' })).some((text) => text.startsWith('task.bodyNoAutoStop')),
    h.texts(notice({ sessionId: 's1' })),
  );
  h.buttons(tree)[0].props.onClick();
  check('acknowledging hides it for this turn', notice({ sessionId: 's1' }) === null);

  host.activeTasks = { s1: { startedAt: startedAt + 3600000, warnMinutes: 30, stopMinutes: 45 } };
  h.tick(12);
  await flush();
  at(91);
  check('the next turn is nudged again', notice({ sessionId: 's1' }) !== null);

  host.activeTasks = {};
  h.tick(12);
  await flush();
  check('the banner clears when the turn ends', notice({ sessionId: 's1' }) === null);

  host.activeTasks = { s1: { startedAt: startedAt + 7200000, warnMinutes: 30, stopMinutes: 45 } };
  h.tick(12);
  await flush();
  at(151);
  check('a running turn brings the banner back', notice({ sessionId: 's1' }) !== null);

  inputsOf(settingsPage())
    .filter((field) => field.props.type === 'checkbox')[2]
    .props.onChange({ target: { checked: false } });
  check('switching long-turn protection off hides it', notice({ sessionId: 's1' }) === null);
  inputsOf(settingsPage())
    .filter((field) => field.props.type === 'checkbox')[2]
    .props.onChange({ target: { checked: true } });
  check('switching it back on restores it', notice({ sessionId: 's1' }) !== null);

  const numbers = inputsOf(settingsPage()).filter((field) => field.props.type === 'number');
  numbers[4].props.onBlur({ target: { value: '60' } });
  check(
    'a committed stop time shows in the field',
    inputsOf(settingsPage()).filter((field) => field.props.type === 'number')[4].props.value ===
      '60',
  );
  numbers[4].props.onBlur({ target: { value: '10' } });
  check(
    'the stop time stays at least five minutes after the reminder',
    inputsOf(settingsPage()).filter((field) => field.props.type === 'number')[4].props.value ===
      '35',
  );
});

await scenarioAsync('an older host settings snapshot never reverts a newer local edit', async () => {
  const host = {
    day: todayKey(),
    usedSec: 0,
    settings: {
      timerEnabled: true,
      limitMinutes: 300,
      preIntervalMinutes: 60,
      tokenAlertEnabled: true,
      tokenAlertMillion: 200,
      taskWatchEnabled: true,
      taskAutoStopEnabled: true,
      taskWarnMinutes: 30,
      taskStopMinutes: 45,
    },
    settingsChangedAt: 1000,
  };
  const h = makeHarness(
    { day: todayKey(), usedSec: 0, dismissed: false },
    { limitMinutes: 30, settingsChangedAt: 5000 },
    host,
  );
  const settingsPage = h.component('settings.section', 'health-usage');
  await flush();
  const limitField = () =>
    inputsOf(settingsPage()).filter((field) => field.props.type === 'number')[0];
  check(
    'the newer local limit survives the older host snapshot',
    limitField().props.value === '30',
    limitField().props.value,
  );
  check(
    'the newer local auto-stop choice survives the older host snapshot',
    inputsOf(settingsPage()).filter((field) => field.props.type === 'checkbox')[3].props.checked ===
      false,
  );
});

await scenarioAsync('a newer host settings snapshot is adopted', async () => {
  const host = {
    day: todayKey(),
    usedSec: 0,
    settings: {
      timerEnabled: true,
      limitMinutes: 300,
      preIntervalMinutes: 60,
      tokenAlertEnabled: true,
      tokenAlertMillion: 200,
      taskWatchEnabled: true,
      taskAutoStopEnabled: true,
      taskWarnMinutes: 30,
      taskStopMinutes: 45,
    },
    settingsChangedAt: 9000,
  };
  const h = makeHarness(
    { day: todayKey(), usedSec: 0, dismissed: false },
    { limitMinutes: 30, settingsChangedAt: 5000 },
    host,
  );
  const settingsPage = h.component('settings.section', 'health-usage');
  await flush();
  const limitField = () =>
    inputsOf(settingsPage()).filter((field) => field.props.type === 'number')[0];
  check(
    'the host limit replaces the older local one',
    limitField().props.value === '300',
    limitField().props.value,
  );
  check(
    'the host auto-stop choice replaces the older local one',
    inputsOf(settingsPage()).filter((field) => field.props.type === 'checkbox')[3].props.checked ===
      true,
  );
});

await scenarioAsync('host acknowledgements and dismissals sync without more counted seconds', async () => {
  const host = { day: todayKey(), usedSec: 600, ackedThroughSec: 3600 };
  const h = makeHarness(
    { day: todayKey(), usedSec: 600, ackedThroughSec: 0, dismissed: false },
    undefined,
    host,
  );
  h.component('shell.overlay', 'health-usage');
  h.tick(12);
  await flush();
  check('an acknowledgement from another tab is adopted', h.read().ackedThroughSec === 3600, h.read());
  check('a lower host total never lowers local seconds', h.read().usedSec >= 600, h.read());

  host.dismissed = true;
  h.tick(12);
  await flush();
  check('a dismissal from another tab is adopted', h.read().dismissed === true, h.read());
});

await scenarioAsync('host task entries cannot reach Object.prototype', async () => {
  const host = {
    day: todayKey(),
    usedSec: 0,
    activeTasks: JSON.parse(
      '{"__proto__":{"startedAt":1,"warnMinutes":30,"stopMinutes":45},"constructor":{"startedAt":1}}',
    ),
  };
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false }, undefined, host);
  const notice = h.component('conversation.input.dock', 'task-watch');
  await flush();
  check('a __proto__ session id is not rendered', notice({ sessionId: '__proto__' }) === null);
  check('a constructor session id is not rendered', notice({ sessionId: 'constructor' }) === null);
  check('Object.prototype stays clean', Object.prototype.startedAt === undefined);
});

scenario('re-applying the module replaces its style tag instead of duplicating it', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const applyStyles = h.effectFns[1];
  check('the module registered one style tag', h.styleTags.length === 1, h.styleTags.length);
  applyStyles();
  const connected = h.styleTags.filter((tag) => tag.connected);
  check('exactly one style tag stays connected', connected.length === 1, connected.length);
});

console.log('\n' + (failures === 0 ? 'all checks passed' : failures + ' check(s) failed'));
process.exitCode = failures === 0 ? 0 : 1;
