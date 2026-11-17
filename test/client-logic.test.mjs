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

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');
const STORAGE_KEY = '@local/dsh-health-usage/state/v1';
const SETTINGS_KEY = '@local/dsh-health-usage/settings/v1';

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

/* Epoch milliseconds for a Beijing wall-clock time. */
function bj(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 8 * 3600 * 1000;
}

function makeHarness(initialState, initialSettings) {
  const storage = new Map();
  if (initialState) storage.set(STORAGE_KEY, JSON.stringify(initialState));
  if (initialSettings) storage.set(SETTINGS_KEY, JSON.stringify(initialSettings));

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

  const document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    head: { appendChild() {} },
    createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
    addEventListener() {},
    removeEventListener() {},
  };

  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    open() {},
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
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
  const effects = [];
  /* The peak chip reads the Session provider through ctx.modelDirectories. */
  const model = { provider: 'deepseek-official' };
  const directory = {
    store: {
      getSnapshot: () => ({ current: { provider: model.provider, model: 'deepseek-flash' } }),
      subscribe: () => () => {},
    },
  };
  const modelDirectories = { directoryFor: () => directory };
  const locale = {
    revisions: 0,
    register() {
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
    get(name) {
      return name === 'modelDirectories' ? modelDirectories : undefined;
    },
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

  function tick(times = 1) {
    for (let i = 0; i < times; i += 1) {
      clock.now += 5000;
      for (const interval of clock.intervals) {
        if (interval) interval();
      }
    }
  }

  return { clock, document, storage, read, tick, component, buttons, texts, effects, model };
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

scenario('daily rollover resets the counter', () => {
  const h = makeHarness({ day: '2000-01-01', usedSec: 5000, dismissed: false });
  check('old day resets to 0', h.read().usedSec === 0 && h.read().day === todayKey(), h.read());
  h.tick();
  check('counting resumes on the new day', h.read().usedSec === 5, h.read());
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

  h.tick(240);
  check('card returns at the next twenty-minute mark', reminder() !== null);

  const again = h.buttons(reminder())[1];
  again.props.onClick();
  check('dismiss marks today as done', h.read().dismissed === true, h.read());
  check('card hides after dismiss', reminder() === null);
});

scenario('default forty-five-minute nudges before the limit and twenty-minute nudges after it', () => {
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
    usedSec: 5400 - 5,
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
  h.tick(60); // five minutes at 5 s per tick
  check('no reminder before ten minutes', reminder() === null);
  h.tick(60); // ten minutes
  check('reminder appears at ten minutes', reminder() !== null);
});

scenario('token chip follows the Beijing peak schedule', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const chip = h.component('conversation.session.header.utilities', 'health-usage.token');

  h.clock.now = bj(2026, 11, 16, 9, 30); // Monday morning
  let tree = chip();
  check('weekday morning is peak', tree.props.className.includes('dhu-chip--peak'), tree.props.className);
  check('chip names the peak price', h.texts(tree).includes('token.peak'), h.texts(tree));
  check('peak aria label counts down to off-peak', tree.props['aria-label'].startsWith('token.titlePeak'), tree.props['aria-label']);
  check('peak chip carries no native title', tree.props.title === undefined);

  h.clock.now = bj(2026, 11, 16, 12, 30); // lunch break
  tree = chip();
  check('lunch break is off-peak', tree.props.className.includes('dhu-chip--off'), tree.props.className);
  check('chip names the off-peak price', h.texts(tree).includes('token.off'), h.texts(tree));
  check('off-peak aria label counts down to peak', tree.props['aria-label'].startsWith('token.titleOff'), tree.props['aria-label']);

  h.clock.now = bj(2026, 11, 21, 10, 0); // Saturday
  check('saturday is off-peak', chip().props.className.includes('dhu-chip--off'));

  h.clock.now = bj(2026, 10, 1, 10, 0); // National Day, Thursday
  check('statutory holiday is off-peak', chip().props.className.includes('dhu-chip--off'));

  h.clock.now = bj(2027, 2, 8, 10, 0); // Spring Festival, Monday
  check('spring festival is off-peak', chip().props.className.includes('dhu-chip--off'));

  h.clock.now = bj(2026, 11, 16, 11, 59);
  check('11:59 is still peak', chip().props.className.includes('dhu-chip--peak'));

  h.clock.now = bj(2026, 11, 16, 12, 0);
  check('12:00 is already off-peak', chip().props.className.includes('dhu-chip--off'));

  h.clock.now = bj(2026, 11, 16, 18, 0);
  check('18:00 is off-peak', chip().props.className.includes('dhu-chip--off'));
});

scenario('token chip only appears on DeepSeek providers', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const chip = h.component('conversation.session.header.utilities', 'health-usage.token');
  h.clock.now = bj(2026, 11, 16, 9, 30);

  h.model.provider = 'deepseek-official';
  check('deepseek-official shows the chip', chip() !== null);

  h.model.provider = 'deepseek-account';
  check('deepseek-account shows the chip', chip() !== null);

  h.model.provider = 'openai';
  check('openai hides the chip', chip() === null);

  h.model.provider = 'pi-ai';
  check('pi-ai hides the chip', chip() === null);

  h.model.provider = 'deepseek-official';
  check('switching back restores the chip', chip() !== null);
});

scenario('token tooltip stays out of the tree until hovered', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 0, dismissed: false });
  const tip = h.component('shell.overlay', 'health-usage.token-tip');
  check('tooltip renders nothing without a hovered rect', tip() === null);
});

scenario('settings switch the two surfaces and change the daily limit', () => {
  const h = makeHarness({ day: todayKey(), usedSec: 1800, dismissed: false });
  const pill = h.component('conversation.session.header.utilities', 'health-usage');
  const reminder = h.component('shell.overlay', 'health-usage');
  const chip = h.component('conversation.session.header.utilities', 'health-usage.token');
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
  const number = fields.find((field) => field.props.type === 'number');
  check('two switches and one limit field', boxes.length === 2 && number !== undefined, fields.length);
  check('timer is on by default', boxes[0].props.checked === true);
  check('chip is on by default', boxes[1].props.checked === true);
  check('the limit defaults to 180 minutes', number.props.value === '180');

  const tip = h.component('shell.overlay', 'health-usage.token-tip');
  check('under the default limit nothing reminds', reminder() === null);

  boxes[0].props.onChange({ target: { checked: false } });
  check('switching the timer off hides the pill', pill() === null);
  check('switching the timer off hides the reminder', reminder() === null);

  const second = inputs(settingsPage());
  second.filter((field) => field.props.type === 'checkbox')[0].props.onChange({ target: { checked: true } });
  check('switching the timer back on restores the pill', pill() !== null);

  inputs(settingsPage())
    .find((field) => field.props.type === 'number')
    .props.onBlur({ target: { value: '30' } });
  check('a thirty-minute limit brings the reminder up', reminder() !== null);
  check('the pill follows the new limit', pill().props.className.includes('dhu-pill--over'));

  inputs(settingsPage())
    .filter((field) => field.props.type === 'checkbox')[1]
    .props.onChange({ target: { checked: false } });
  check('switching the chip off hides it', chip() === null);
  check('switching the chip off hides the tooltip', tip() === null);
});

console.log('\n' + (failures === 0 ? 'all checks passed' : failures + ' check(s) failed'));
process.exitCode = failures === 0 ? 0 : 1;
