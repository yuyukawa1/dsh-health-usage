/**
 * Healthy usage breaks (Client half).
 *
 * Counts the time the DSH window is actually in use — visible, focused, and with
 * a recent interaction — accumulates it per local day, and shows a rest card
 * once the day passes three hours. A second, always-visible chip in the session
 * header shows whether DeepSeek currently bills at the peak or off-peak rate.
 * Everything stays in this browser profile's localStorage; nothing is sent
 * anywhere.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-health-usage',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const PACKAGE = '@local/dsh-health-usage';
    const NS = 'health-usage';
    const STORAGE_KEY = PACKAGE + '/state/v1';

    const LIMIT_MINUTES = 180;
    const SNOOZE_MINUTES = 10;
    const TICK_MS = 5000;
    const IDLE_MS = 30 * 60 * 1000;

    /* DeepSeek time-of-day pricing (effective 2026-08-17): peak is Beijing time
       Monday–Friday, 09:00–12:00 and 14:00–18:00, excluding Chinese statutory
       holidays; every other moment is off-peak at half the peak price. */
    const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
    const PEAK_WINDOWS = [
      [9 * 60, 12 * 60],
      [14 * 60, 18 * 60],
    ];
    /* Statutory holiday days (Beijing time) for 2026–2027, from the State
       Council notices 国办发明电〔2025〕7号 and 国办发明电〔2026〕10号. Weekends
       are off-peak on their own, so only weekday holidays need listing here.
       Update this table when the next year's schedule is published. */
    const CN_HOLIDAYS = new Set([
      '2026-01-01', '2026-01-02', '2026-01-03',
      '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
      '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
      '2026-04-04', '2026-04-05', '2026-04-06',
      '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
      '2026-06-19', '2026-06-20', '2026-06-21',
      '2026-09-25', '2026-09-26', '2026-09-27',
      '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
      '2026-10-06', '2026-10-07',
      '2027-01-01', '2027-01-02', '2027-01-03',
      '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
      '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
      '2027-04-03', '2027-04-04', '2027-04-05',
      '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
      '2027-06-09',
      '2027-09-15',
      '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05',
      '2027-10-06', '2027-10-07',
    ]);

    const CSS = `
      .dhu-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 8px;
        border-radius: 999px;
        font-size: 12px;
        line-height: 1;
        color: var(--dsw-alias-label-secondary);
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
        user-select: none;
        flex: none;
        align-self: center;
      }
      .dhu-pill--over {
        color: var(--dsw-alias-label-secondary);
      }
      .dhu-ring {
        display: block;
        flex: none;
        color: var(--dsw-alias-brand-primary);
      }
      .dhu-pill--over .dhu-ring {
        color: var(--dsw-alias-state-warn-primary);
      }
      .dhu-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 9px;
        border: 1px solid transparent;
        border-radius: 999px;
        box-sizing: border-box;
        font-size: 12px;
        font-weight: 600;
        line-height: 1;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
        user-select: none;
        flex: none;
        align-self: center;
      }
      .dhu-chip--peak {
        color: var(--dsw-alias-state-warn-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
        border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 34%, transparent);
      }
      .dhu-chip--off {
        color: var(--dsw-alias-state-success-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
        border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 34%, transparent);
      }
      .dhu-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
        flex: none;
      }
      .dhu-card {
        position: fixed;
        top: 72px;
        left: 50%;
        transform: translateX(-50%);
        width: min(420px, calc(100vw - 32px));
        max-height: calc(100vh - 96px);
        overflow: auto;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px 14px;
        border-radius: 12px;
        border: 1px solid var(--dsw-alias-border-l2);
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        line-height: 1.55;
        pointer-events: auto;
        animation: dhu-appear 0.18s ease-out;
      }
      @keyframes dhu-appear {
        from { opacity: 0; transform: translate(-50%, -6px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      .dhu-card-main {
        display: flex;
        align-items: flex-start;
        gap: 10px;
      }
      .dhu-card-badge {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        color: var(--dsw-alias-state-warn-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
      }
      .dhu-card-copy {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .dhu-card-title {
        font-size: 13px;
        font-weight: 600;
      }
      .dhu-card-body {
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 1.5;
      }
      .dhu-card-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .dhu-btn {
        font: inherit;
        font-size: 12px;
        height: 28px;
        padding: 0 12px;
        border-radius: 7px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
      }
      .dhu-btn:hover {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .dhu-btn--primary {
        color: var(--dsw-alias-brand-primary);
        border-color: var(--dsw-alias-brand-primary);
      }
      .dhu-btn--primary:hover {
        color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
      }
      .dhu-btn:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      @media (prefers-reduced-motion: reduce) {
        .dhu-card { animation: none; }
      }
      @media (max-width: 560px) {
        .dhu-card { top: 64px; }
      }
    `;

    const ZH = {
      'pill.today': '今日 {duration}',
      'pill.over': '已用 {duration} · 该休息',
      'pill.title': '今日已在 DSH 中待了 {duration}，每日上限 {limit}。',
      'pill.titleOver': '今日已累计使用 {duration}，超过了 {limit} 的每日上限，记得起身休息。',
      'reminder.title': '该休息一下了',
      'reminder.body': '今天已在 DSH 中累计使用 {duration}，超过 {limit} 的每日上限。起身走一走、看看远处，让眼睛和肩颈松一松。',
      'reminder.snooze': '10 分钟后再提醒',
      'reminder.dismiss': '今天不再提醒',
      'duration.hm': '{hours} 小时 {minutes} 分钟',
      'duration.h': '{hours} 小时',
      'duration.m': '{minutes} 分钟',
      'token.peak': 'Token 峰时 · 全价',
      'token.off': 'Token 空闲 · 5 折',
      'token.titlePeak': '当前是 DeepSeek 高峰时段，token 按全价计费（北京时间周一至周五 09:00–12:00、14:00–18:00，法定节假日除外）。距离空闲时段还有 {duration}。',
      'token.titleOff': '当前是 DeepSeek 空闲时段，token 按高峰价的 5 折计费。距离下一个高峰时段还有 {duration}。',
    };

    const EN = {
      'pill.today': 'Today {duration}',
      'pill.over': '{duration} · time to rest',
      'pill.title': "You've spent {duration} in DSH today. Daily limit: {limit}.",
      'pill.titleOver': "You've spent {duration} today, past the {limit} daily limit. Remember to get up and rest.",
      'reminder.title': 'Time for a break',
      'reminder.body': "You've been in DSH for {duration} today, past the {limit} daily limit. Stand up, look into the distance, and let your eyes and shoulders relax.",
      'reminder.snooze': 'Remind me in 10 min',
      'reminder.dismiss': "Don't remind me today",
      'duration.hm': '{hours}h {minutes}m',
      'duration.h': '{hours}h',
      'duration.m': '{minutes}m',
      'token.peak': 'Token peak · full price',
      'token.off': 'Token off-peak · half price',
      'token.titlePeak': 'DeepSeek peak hours: tokens are billed at full price (Mon–Fri 09:00–12:00 and 14:00–18:00 Beijing time, excluding Chinese public holidays). Off-peak starts in {duration}.',
      'token.titleOff': 'DeepSeek off-peak hours: tokens are billed at half the peak price. The next peak starts in {duration}.',
    };

    function todayKey() {
      const now = new Date();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      return now.getFullYear() + '-' + month + '-' + day;
    }

    function freshState(day) {
      return { day, usedSec: 0, snoozedUntil: 0, dismissed: false };
    }

    function readState() {
      const fallback = freshState(todayKey());
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        const usedSec = Number(parsed.usedSec);
        const snoozedUntil = Number(parsed.snoozedUntil);
        return {
          day: typeof parsed.day === 'string' ? parsed.day : fallback.day,
          usedSec: Number.isFinite(usedSec) && usedSec > 0 ? Math.min(usedSec, 24 * 3600) : 0,
          snoozedUntil: Number.isFinite(snoozedUntil) && snoozedUntil > 0 ? snoozedUntil : 0,
          dismissed: parsed.dismissed === true,
        };
      } catch (error) {
        return fallback;
      }
    }

    function writeState(state) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (error) {
        /* A full or unavailable storage must not break the UI. */
      }
    }

    function formatMinutes(totalMinutes, t) {
      const safeMinutes = Math.max(0, Math.floor(totalMinutes));
      const hours = Math.floor(safeMinutes / 60);
      const minutes = safeMinutes % 60;
      if (hours === 0) return t('duration.m', { minutes });
      if (minutes === 0) return t('duration.h', { hours });
      return t('duration.hm', { hours, minutes });
    }

    function pad2(value) {
      return String(value).padStart(2, '0');
    }

    function beijingParts(ms) {
      const date = new Date(ms + BEIJING_OFFSET_MS);
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth() + 1;
      const day = date.getUTCDate();
      return {
        year,
        month,
        day,
        weekday: date.getUTCDay(),
        minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
        key: year + '-' + pad2(month) + '-' + pad2(day),
      };
    }

    function isPeakAt(ms) {
      const parts = beijingParts(ms);
      if (parts.weekday === 0 || parts.weekday === 6) return false;
      if (CN_HOLIDAYS.has(parts.key)) return false;
      return PEAK_WINDOWS.some(
        ([start, end]) => parts.minutes >= start && parts.minutes < end,
      );
    }

    function nextPeakChange(ms) {
      const peak = isPeakAt(ms);
      const base = beijingParts(ms);
      for (let offset = 0; offset <= 21; offset += 1) {
        for (const hour of [9, 12, 14, 18]) {
          const candidate =
            Date.UTC(base.year, base.month - 1, base.day + offset, hour) - BEIJING_OFFSET_MS;
          if (candidate <= ms) continue;
          if (isPeakAt(candidate) !== peak) return candidate;
        }
      }
      return 0;
    }

    function createStore() {
      const limitSec = LIMIT_MINUTES * 60;
      let state = readState();
      let lastInputAt = Date.now();
      let lastTickAt = Date.now();
      const listeners = new Set();

      function snapshotOf(current) {
        return {
          usedSec: current.usedSec,
          limitSec,
          limitMinutes: LIMIT_MINUTES,
          reminderVisible:
            current.usedSec >= limitSec &&
            current.dismissed !== true &&
            Date.now() >= current.snoozedUntil,
        };
      }

      let snapshot = snapshotOf(state);

      function notify() {
        for (const listener of Array.from(listeners)) listener();
      }

      function sync(next, persist) {
        if (next !== state) {
          state = next;
          if (persist) writeState(state);
        }
        const computed = snapshotOf(state);
        if (computed.usedSec === snapshot.usedSec && computed.reminderVisible === snapshot.reminderVisible) {
          return;
        }
        snapshot = computed;
        notify();
      }

      function isActive(now) {
        if (typeof document === 'undefined') return false;
        if (document.visibilityState !== 'visible') return false;
        if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
        return now - lastInputAt <= IDLE_MS;
      }

      function tick() {
        const now = Date.now();
        /* Count the slice since the previous sample, capped so a suspended or
           throttled timer never charges the user for wall time it missed. */
        const elapsedSec = Math.min(TICK_MS, Math.max(0, now - lastTickAt)) / 1000;
        lastTickAt = now;
        const day = todayKey();
        const base = state.day === day ? state : freshState(day);
        const active = isActive(now);
        const next = active ? { ...base, usedSec: base.usedSec + elapsedSec } : base;
        sync(next, active || next !== state);
      }

      function snooze() {
        const day = todayKey();
        const base = state.day === day ? state : freshState(day);
        sync({ ...base, snoozedUntil: Date.now() + SNOOZE_MINUTES * 60 * 1000, dismissed: false }, true);
      }

      function dismissToday() {
        const day = todayKey();
        const base = state.day === day ? state : freshState(day);
        sync({ ...base, dismissed: true, snoozedUntil: 0 }, true);
      }

      function start() {
        const markInput = () => {
          lastInputAt = Date.now();
        };
        const onVisibility = () => {
          markInput();
          tick();
        };
        const onPageHide = () => writeState(state);
        const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];
        for (const event of events) {
          window.addEventListener(event, markInput, { passive: true, capture: true });
        }
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('focus', markInput);
        window.addEventListener('pagehide', onPageHide);
        const interval = window.setInterval(tick, TICK_MS);
        tick();
        return () => {
          window.clearInterval(interval);
          for (const event of events) {
            window.removeEventListener(event, markInput, { capture: true });
          }
          document.removeEventListener('visibilitychange', onVisibility);
          window.removeEventListener('focus', markInput);
          window.removeEventListener('pagehide', onPageHide);
        };
      }

      return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        start,
        snooze,
        dismissToday,
      };
    }

    function useStoreSnapshot(store) {
      const [value, setValue] = React.useState(() => store.getSnapshot());
      React.useEffect(() => {
        setValue(store.getSnapshot());
        return store.subscribe(() => setValue(store.getSnapshot()));
      }, [store]);
      return value;
    }

    function useLocaleRevision(locale) {
      const [, setRevision] = React.useState(() => locale.getLocale().revision);
      React.useEffect(
        () => locale.subscribe(() => setRevision(locale.getLocale().revision)),
        [locale],
      );
    }

    function useNow(intervalMs) {
      const [now, setNow] = React.useState(() => Date.now());
      React.useEffect(() => {
        const interval = window.setInterval(() => setNow(Date.now()), intervalMs);
        return () => window.clearInterval(interval);
      }, [intervalMs]);
      return now;
    }

    function LeafIcon({ size }) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', { d: 'M5 19C5 11.3 10.8 5.2 19.5 4.5c.2 8.6-5.6 14.6-14.5 14.5Z' }),
        h('path', { d: 'M5 19c3.4-3.6 7-7 11.6-10.1' }),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.locale;
        const store = createStore();

        ctx.effect(
          () => locale.register(NS, { zh: ZH, en: EN }),
          PACKAGE + ': dictionaries',
        );

        ctx.effect(() => {
          const tag = document.createElement('style');
          tag.dataset.plugin = PACKAGE;
          tag.textContent = CSS;
          document.head.appendChild(tag);
          return () => tag.remove();
        }, PACKAGE + ': styles');

        ctx.effect(() => store.start(), PACKAGE + ': tracking');

        function UsagePill() {
          const snapshot = useStoreSnapshot(store);
          useLocaleRevision(locale);
          const t = locale.bind(NS);

          const usedMinutes = Math.floor(snapshot.usedSec / 60);
          const duration = formatMinutes(usedMinutes, t);
          const limit = formatMinutes(snapshot.limitMinutes, t);
          const over = snapshot.usedSec >= snapshot.limitSec;
          const ratio = Math.min(1, snapshot.usedSec / snapshot.limitSec);
          const circumference = 2 * Math.PI * 5.5;
          const label = over
            ? t('pill.over', { duration })
            : t('pill.today', { duration });
          const title = over
            ? t('pill.titleOver', { duration, limit })
            : t('pill.title', { duration, limit });

          return h(
            'div',
            { className: over ? 'dhu-pill dhu-pill--over' : 'dhu-pill', title, 'aria-label': title },
            h(
              'svg',
              {
                className: 'dhu-ring',
                width: 14,
                height: 14,
                viewBox: '0 0 16 16',
                'aria-hidden': true,
              },
              h('circle', {
                cx: 8,
                cy: 8,
                r: 5.5,
                fill: 'none',
                stroke: 'currentColor',
                strokeOpacity: 0.18,
                strokeWidth: 2,
              }),
              h('circle', {
                cx: 8,
                cy: 8,
                r: 5.5,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 2,
                strokeLinecap: 'round',
                strokeDasharray: `${circumference * ratio} ${circumference}`,
                transform: 'rotate(-90 8 8)',
              }),
            ),
            h('span', null, label),
          );
        }

        function RestReminder() {
          const snapshot = useStoreSnapshot(store);
          useLocaleRevision(locale);
          if (!snapshot.reminderVisible) return null;
          const t = locale.bind(NS);
          const duration = formatMinutes(Math.floor(snapshot.usedSec / 60), t);
          const limit = formatMinutes(snapshot.limitMinutes, t);

          return h(
            'div',
            {
              className: 'dhu-card',
              role: 'alert',
              'aria-labelledby': 'dhu-reminder-title',
              'aria-describedby': 'dhu-reminder-body',
            },
            h(
              'div',
              { className: 'dhu-card-main' },
              h('div', { className: 'dhu-card-badge' }, h(LeafIcon, { size: 18 })),
              h(
                'div',
                { className: 'dhu-card-copy' },
                h('div', { className: 'dhu-card-title', id: 'dhu-reminder-title' }, t('reminder.title')),
                h(
                  'div',
                  { className: 'dhu-card-body', id: 'dhu-reminder-body' },
                  t('reminder.body', { duration, limit }),
                ),
              ),
            ),
            h(
              'div',
              { className: 'dhu-card-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-btn dhu-btn--primary',
                  onClick: () => store.snooze(),
                },
                t('reminder.snooze'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-btn',
                  onClick: () => store.dismissToday(),
                },
                t('reminder.dismiss'),
              ),
            ),
          );
        }

        function TokenPeakChip() {
          useLocaleRevision(locale);
          const now = useNow(30 * 1000);
          const t = locale.bind(NS);
          const peak = isPeakAt(now);
          const change = nextPeakChange(now);
          const eta = formatMinutes(Math.max(1, Math.round((change - now) / 60000)), t);
          const title = peak
            ? t('token.titlePeak', { duration: eta })
            : t('token.titleOff', { duration: eta });

          return h(
            'div',
            {
              className: peak ? 'dhu-chip dhu-chip--peak' : 'dhu-chip dhu-chip--off',
              title,
              'aria-label': title,
            },
            h('span', { className: 'dhu-dot', 'aria-hidden': true }),
            h('span', null, peak ? t('token.peak') : t('token.off')),
          );
        }

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'health-usage', order: 20 },
            UsagePill,
          ),
        );

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'health-usage.token', order: 21 },
            TokenPeakChip,
          ),
        );

        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'health-usage', order: 60 },
            RestReminder,
          ),
        );
      },
    };
  },
});
