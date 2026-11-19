/**
 * Healthy usage breaks (Client half).
 *
 * Counts the time the DSH window is actually in use — visible, focused, and with
 * a recent interaction — accumulates it per local day, shows a rest card once the
 * day passes the configured limit, and nudges at the configured interval before
 * that limit. The usage counter lives in the Host profile file (localStorage is
 * only a cache), and this half makes no network requests; the DeepSeek peak /
 * off-peak chip moved to @yuyukawa1/dsh-peak-scheduler.
 */
window.__ModuleLoader__.load({
  id: '@yuyukawa1/dsh-health-usage',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const PACKAGE = '@yuyukawa1/dsh-health-usage';
    const NS = 'health-usage';
    /* 本地存储键名沿用改名前的旧前缀，保证已有的时长与设置不丢。 */
    const STORAGE_KEY = '@local/dsh-health-usage/state/v1';
    const SETTINGS_KEY = '@local/dsh-health-usage/settings/v2';

    /* Today's counter and settings are persisted by the Host half, so that a new
       Web port (a new origin with an empty localStorage) keeps the same day.
       localStorage stays as the local cache and as the fallback when the route
       is unavailable (old Host build, static file). */
    const STATE_ROUTE = '/dsh-health-usage/state';
    const HOST_SYNC_DEBOUNCE_MS = 20 * 1000;
    const HOST_SYNC_POLL_MS = 60 * 1000;

    /* The timer switch, the daily limit, and the pre-limit interval. The defaults keep the 3-hour rule the
       plugin shipped with; the settings page below writes only this record. */
    const DEFAULT_SETTINGS = { timerEnabled: true, limitMinutes: 180, preIntervalMinutes: 60 };
    const LIMIT_MIN_MINUTES = 30;
    const LIMIT_MAX_MINUTES = 720;

    /* One nudge per hour of use before the daily limit, then one every twenty
       minutes once the limit is exceeded. */
    const PRE_INTERVAL_MIN_MINUTES = 10;
    const PRE_INTERVAL_MAX_MINUTES = 180;
    const POST_REMINDER_MINUTES = 20;
    const TICK_MS = 5000;
    const IDLE_MS = 30 * 60 * 1000;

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
      .dhu-settings {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-width: 560px;
        padding: 4px 0;
      }
      .dhu-settings-desc {
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
      }
      .dhu-settings-card {
        background: var(--dsw-alias-bg-layer-1);
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 10px;
        padding: 0 14px;
      }
      .dhu-setting-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 13px 0;
        border-bottom: 1px solid var(--dsw-alias-border-l1);
      }
      .dhu-setting-row:last-child {
        border-bottom: none;
      }
      .dhu-setting-copy {
        min-width: 0;
      }
      .dhu-setting-title {
        font-size: 13px;
        font-weight: 500;
        color: var(--dsw-alias-label-primary);
      }
      .dhu-setting-hint {
        margin-top: 3px;
        font-size: 12px;
        line-height: 1.45;
        color: var(--dsw-alias-label-secondary);
      }
      .dhu-check {
        width: 16px;
        height: 16px;
        flex: none;
        accent-color: var(--dsw-alias-brand-primary);
        cursor: pointer;
      }
      .dhu-limit {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: none;
      }
      .dhu-number {
        width: 72px;
        height: 28px;
        box-sizing: border-box;
        padding: 0 8px;
        border-radius: 6px;
        border: 1px solid var(--dsw-alias-border-l2);
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        text-align: right;
      }
      .dhu-number:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 1px;
      }
      .dhu-unit {
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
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
      'reminder.titlePre': '起来活动一下',
      'reminder.bodyPre': '今天已在 DSH 中累计使用 {duration}。起身走一走、看看远处，让眼睛和肩颈松一松。',
      'reminder.ack': '知道了',
      'reminder.dismiss': '今天不再提醒',
      'settings.section': '健康使用',
      'settings.today': '今日已用 {duration}，数据只保存在当前浏览器。',
      'settings.timerTitle': '每日计时与休息提醒',
      'settings.timerHint': '只在 DSH 窗口可见且聚焦时计时；达到上限后弹出休息提醒。',
      'settings.limitTitle': '每日上限',
      'settings.limitHint': '到达后提醒休息，可设 30–720 分钟（默认 3 小时）。',
      'settings.preIntervalTitle': '达到上限前的提醒间隔',
      'settings.preIntervalHint':
        '每格多久提醒一次，可设 10–180 分钟（默认 60 分钟）；达到上限后固定每 20 分钟。',
      'settings.minutes': '分钟',
      'duration.hm': '{hours} 小时 {minutes} 分钟',
      'duration.h': '{hours} 小时',
      'duration.m': '{minutes} 分钟',
    };

    const EN = {
      'pill.today': 'Today {duration}',
      'pill.over': '{duration} · time to rest',
      'pill.title': "You've spent {duration} in DSH today. Daily limit: {limit}.",
      'pill.titleOver': "You've spent {duration} today, past the {limit} daily limit. Remember to get up and rest.",
      'reminder.title': 'Time for a break',
      'reminder.body': "You've been in DSH for {duration} today, past the {limit} daily limit. Stand up, look into the distance, and let your eyes and shoulders relax.",
      'reminder.titlePre': 'Take a short break',
      'reminder.bodyPre': "You've used DSH for {duration} today. Stand up, look into the distance, and let your eyes and shoulders relax.",
      'reminder.ack': 'Got it',
      'reminder.dismiss': "Don't remind me today",
      'settings.section': 'Healthy usage',
      'settings.today': 'Used {duration} today. Stored only in this browser.',
      'settings.timerTitle': 'Daily timer and rest reminders',
      'settings.timerHint': 'Counts only while the DSH window is visible and focused. A rest reminder appears at the daily limit.',
      'settings.limitTitle': 'Daily limit',
      'settings.limitHint': 'Reminds you to rest when reached. 30–720 minutes (3 hours by default).',
      'settings.preIntervalTitle': 'Reminder interval before the limit',
      'settings.preIntervalHint':
        'How often to nudge you before the daily limit. 10–180 minutes (60 by default); after the limit it stays at 20 minutes.',
      'settings.minutes': 'min',
      'duration.hm': '{hours}h {minutes}m',
      'duration.h': '{hours}h',
      'duration.m': '{minutes}m',
    };

    function todayKey() {
      const now = new Date();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      return now.getFullYear() + '-' + month + '-' + day;
    }

    function freshState(day) {
      return { day, usedSec: 0, dismissed: false, ackedThroughSec: 0 };
    }

    function readState() {
      const fallback = freshState(todayKey());
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        const usedSec = Number(parsed.usedSec);
        const ackedThroughSec = Number(parsed.ackedThroughSec);
        return {
          day: typeof parsed.day === 'string' ? parsed.day : fallback.day,
          usedSec: Number.isFinite(usedSec) && usedSec > 0 ? Math.min(usedSec, 24 * 3600) : 0,
          dismissed: parsed.dismissed === true,
          ackedThroughSec:
            Number.isFinite(ackedThroughSec) && ackedThroughSec > 0
              ? Math.min(ackedThroughSec, 24 * 3600)
              : 0,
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

    function clampLimit(value) {
      const stepped = Math.round(value / 5) * 5;
      return Math.min(LIMIT_MAX_MINUTES, Math.max(LIMIT_MIN_MINUTES, stepped));
    }

    function clampPreInterval(value) {
      const stepped = Math.round(value / 5) * 5;
      return Math.min(PRE_INTERVAL_MAX_MINUTES, Math.max(PRE_INTERVAL_MIN_MINUTES, stepped));
    }

    function readSettings() {
      try {
        const raw = window.localStorage.getItem(SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS, settingsChangedAt: 0 };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS, settingsChangedAt: 0 };
        const limit = Number(parsed.limitMinutes);
        const preInterval = Number(parsed.preIntervalMinutes);
        const changedAt = Number(parsed.settingsChangedAt);
        return {
          timerEnabled: parsed.timerEnabled !== false,
          limitMinutes: Number.isFinite(limit) && limit > 0 ? clampLimit(limit) : DEFAULT_SETTINGS.limitMinutes,
          preIntervalMinutes:
            Number.isFinite(preInterval) && preInterval > 0
              ? clampPreInterval(preInterval)
              : DEFAULT_SETTINGS.preIntervalMinutes,
          settingsChangedAt: Number.isFinite(changedAt) && changedAt > 0 ? Math.floor(changedAt) : 0,
        };
      } catch (error) {
        return { ...DEFAULT_SETTINGS, settingsChangedAt: 0 };
      }
    }

    function createSettingsStore() {
      let state = readSettings();
      const listeners = new Set();

      function persist() {
        try {
          window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(state));
        } catch (error) {
          /* Settings still apply for this page when storage is unavailable. */
        }
      }

      function set(patch) {
        const next = { ...state, ...patch };
        next.timerEnabled = next.timerEnabled !== false;
        next.limitMinutes = clampLimit(Number(next.limitMinutes) || DEFAULT_SETTINGS.limitMinutes);
        next.preIntervalMinutes = clampPreInterval(
          Number(next.preIntervalMinutes) || DEFAULT_SETTINGS.preIntervalMinutes,
        );
        if (
          next.timerEnabled === state.timerEnabled &&
          next.limitMinutes === state.limitMinutes &&
          next.preIntervalMinutes === state.preIntervalMinutes
        ) {
          return;
        }
        next.settingsChangedAt = Date.now();
        state = next;
        persist();
        for (const listener of Array.from(listeners)) listener();
      }

      return {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        set,
        exportSettings() {
          return {
            timerEnabled: state.timerEnabled,
            limitMinutes: state.limitMinutes,
            preIntervalMinutes: state.preIntervalMinutes,
            settingsChangedAt: state.settingsChangedAt,
          };
        },
        adopt(remote, changedAt) {
          if (!remote || typeof remote !== 'object') return;
          const next = { ...state };
          if (typeof remote.timerEnabled === 'boolean') next.timerEnabled = remote.timerEnabled;
          if (Number.isFinite(Number(remote.limitMinutes))) {
            next.limitMinutes = clampLimit(Number(remote.limitMinutes));
          }
          if (Number.isFinite(Number(remote.preIntervalMinutes))) {
            next.preIntervalMinutes = clampPreInterval(Number(remote.preIntervalMinutes));
          }
          const stamp = Number(changedAt);
          if (Number.isFinite(stamp) && stamp > 0) next.settingsChangedAt = Math.floor(stamp);
          if (
            next.timerEnabled === state.timerEnabled &&
            next.limitMinutes === state.limitMinutes &&
            next.preIntervalMinutes === state.preIntervalMinutes &&
            next.settingsChangedAt === state.settingsChangedAt
          ) {
            return;
          }
          state = next;
          persist();
          for (const listener of Array.from(listeners)) listener();
        },
      };
    }

    function formatMinutes(totalMinutes, t) {
      const safeMinutes = Math.max(0, Math.floor(totalMinutes));
      const hours = Math.floor(safeMinutes / 60);
      const minutes = safeMinutes % 60;
      if (hours === 0) return t('duration.m', { minutes });
      if (minutes === 0) return t('duration.h', { hours });
      return t('duration.hm', { hours, minutes });
    }

    /* The reminder threshold in use-seconds: the largest hourly mark below the
       daily limit, or the limit plus whole twenty-minute steps once it is
       exceeded. Zero means no reminder is due yet. */
    function reminderThresholdSec(usedSec, limitSec, preIntervalMinutes) {
      const preStep = Math.max(1, preIntervalMinutes || DEFAULT_SETTINGS.preIntervalMinutes) * 60;
      const postStep = POST_REMINDER_MINUTES * 60;
      if (usedSec >= limitSec) {
        return limitSec + Math.floor((usedSec - limitSec) / postStep) * postStep;
      }
      return Math.floor(usedSec / preStep) * preStep;
    }

    function createStore(settingsStore) {
      let state = readState();
      let lastInputAt = Date.now();
      let lastTickAt = Date.now();
      const listeners = new Set();

      function snapshotOf(current) {
        const settings = settingsStore.getSnapshot();
        const limitMinutes = settings.limitMinutes;
        const limitSec = limitMinutes * 60;
        const thresholdSec = reminderThresholdSec(current.usedSec, limitSec, settings.preIntervalMinutes);
        return {
          usedSec: current.usedSec,
          limitSec,
          limitMinutes,
          reminderThresholdSec: thresholdSec,
          reminderOver: current.usedSec >= limitSec,
          reminderVisible:
            settings.timerEnabled &&
            thresholdSec > 0 &&
            thresholdSec > current.ackedThroughSec &&
            current.dismissed !== true,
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
        if (
          computed.usedSec === snapshot.usedSec &&
          computed.limitSec === snapshot.limitSec &&
          computed.reminderVisible === snapshot.reminderVisible
        ) {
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
        const active = settingsStore.getSnapshot().timerEnabled && isActive(now);
        const next = active ? { ...base, usedSec: base.usedSec + elapsedSec } : base;
        sync(next, active || next !== state);
      }

      function acknowledge() {
        const day = todayKey();
        const base = state.day === day ? state : freshState(day);
        const activeSettings = settingsStore.getSnapshot();
        const limitSec = activeSettings.limitMinutes * 60;
        const thresholdSec = reminderThresholdSec(
          base.usedSec,
          limitSec,
          activeSettings.preIntervalMinutes,
        );
        /* Close this tier only; the next hour (or twenty minutes once the limit
           is exceeded) brings the reminder back on its own. */
        sync(
          {
            ...base,
            ackedThroughSec: Math.max(base.ackedThroughSec, thresholdSec),
          },
          true,
        );
      }

      function dismissToday() {
        const day = todayKey();
        const base = state.day === day ? state : freshState(day);
        sync({ ...base, dismissed: true }, true);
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
        /* Settings are live: a new limit or a switched-off timer applies without
           reloading the page. */
        const refresh = () => {
          const computed = snapshotOf(state);
          if (
            computed.limitSec === snapshot.limitSec &&
            computed.reminderThresholdSec === snapshot.reminderThresholdSec &&
            computed.reminderVisible === snapshot.reminderVisible
          ) {
            return;
          }
          snapshot = computed;
          notify();
        };
        const disposeSettings = settingsStore.subscribe(refresh);
        const interval = window.setInterval(tick, TICK_MS);
        tick();
        return () => {
          window.clearInterval(interval);
          if (typeof disposeSettings === 'function') disposeSettings();
          for (const event of events) {
            window.removeEventListener(event, markInput, { capture: true });
          }
          document.removeEventListener('visibilitychange', onVisibility);
          window.removeEventListener('focus', markInput);
          window.removeEventListener('pagehide', onPageHide);
        };
      }

      function exportState() {
        return {
          day: state.day,
          usedSec: state.usedSec,
          ackedThroughSec: state.ackedThroughSec,
          dismissed: state.dismissed,
        };
      }

      /* The Host file wins only when its day is today and it has counted more
         than this page: a fresh origin starts from zero, so it must not erase a
         later total written by another port. */
      function adoptState(remote) {
        if (!remote || typeof remote !== 'object') return;
        if (remote.day !== todayKey()) return;
        const usedSec = Number(remote.usedSec);
        if (!Number.isFinite(usedSec) || usedSec <= state.usedSec) return;
        const acked = Number(remote.ackedThroughSec);
        sync(
          {
            ...state,
            usedSec: Math.min(Math.max(0, usedSec), 24 * 3600),
            ackedThroughSec:
              Number.isFinite(acked) && acked > 0
                ? Math.min(acked, 24 * 3600)
                : state.ackedThroughSec,
            dismissed: remote.dismissed === true,
          },
          true,
        );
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
        acknowledge,
        dismissToday,
        exportState,
        adoptState,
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

    /* Mirror today's counter and the settings into the Host's profile file so a
       changed Web port does not reset them. The browser keeps its localStorage
       copy; this sync merges on load and pushes debounced changes. */
    function createHostSync(store, settingsStore) {
      let timer = null;
      let stopped = false;
      let inFlight = false;

      function payload() {
        const settings = settingsStore.getSnapshot();
        return {
          ...store.exportState(),
          settings: {
            timerEnabled: settings.timerEnabled,
            limitMinutes: settings.limitMinutes,
            preIntervalMinutes: settings.preIntervalMinutes,
          },
          settingsChangedAt: settings.settingsChangedAt,
        };
      }

      function flush(keepalive) {
        if (stopped || typeof window.fetch !== 'function') return;
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        if (inFlight) return;
        inFlight = true;
        window
          .fetch(STATE_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload()),
            keepalive: keepalive === true,
          })
          .catch(() => {})
          .finally(() => {
            inFlight = false;
          });
      }

      function schedule() {
        if (stopped || timer !== null) return;
        timer = window.setTimeout(() => {
          timer = null;
          flush(false);
        }, HOST_SYNC_DEBOUNCE_MS);
      }

      async function load(adoptSettings) {
        if (typeof window.fetch !== 'function') return;
        try {
          const response = await window.fetch(STATE_ROUTE, {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          });
          if (!response.ok) return;
          const remote = await response.json();
          if (!remote || typeof remote !== 'object') return;
          /* The periodic poll only pulls counters so a tab whose settings have
             not been flushed yet does not revert the other tab's change. */
          if (adoptSettings !== false) settingsStore.adopt(remote.settings, remote.settingsChangedAt);
          store.adoptState(remote);
          schedule();
        } catch (error) {
          /* Keep the localStorage copy when the Host route is unavailable. */
        }
      }

      return {
        start() {
          const disposeStore = store.subscribe(schedule);
          const disposeSettings = settingsStore.subscribe(schedule);
          const onHide = () => flush(true);
          const poll = window.setInterval(() => load(false), HOST_SYNC_POLL_MS);
          window.addEventListener('pagehide', onHide);
          load(true);
          return () => {
            stopped = true;
            if (timer !== null) window.clearTimeout(timer);
            window.clearInterval(poll);
            window.removeEventListener('pagehide', onHide);
            if (typeof disposeStore === 'function') disposeStore();
            if (typeof disposeSettings === 'function') disposeSettings();
          };
        },
      };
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
        const settingsStore = createSettingsStore();
        const store = createStore(settingsStore);
        const hostSync = createHostSync(store, settingsStore);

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

        ctx.effect(() => hostSync.start(), PACKAGE + ': host state sync');

        function UsagePill() {
          const snapshot = useStoreSnapshot(store);
          const settings = useStoreSnapshot(settingsStore);
          useLocaleRevision(locale);
          const t = locale.bind(NS);
          if (!settings.timerEnabled) return null;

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
          const settings = useStoreSnapshot(settingsStore);
          useLocaleRevision(locale);
          if (!settings.timerEnabled || !snapshot.reminderVisible) return null;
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
                h(
                  'div',
                  { className: 'dhu-card-title', id: 'dhu-reminder-title' },
                  t(snapshot.reminderOver ? 'reminder.title' : 'reminder.titlePre'),
                ),
                h(
                  'div',
                  { className: 'dhu-card-body', id: 'dhu-reminder-body' },
                  t(snapshot.reminderOver ? 'reminder.body' : 'reminder.bodyPre', { duration, limit }),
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
                  onClick: () => store.acknowledge(),
                },
                t('reminder.ack'),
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

        function SettingsPage() {
          useLocaleRevision(locale);
          const settings = useStoreSnapshot(settingsStore);
          const snapshot = useStoreSnapshot(store);
          const t = locale.bind(NS);
          const [draft, setDraft] = React.useState(() => String(settings.limitMinutes));
          const [draftPre, setDraftPre] = React.useState(() => String(settings.preIntervalMinutes));

          React.useEffect(() => {
            setDraft(String(settings.limitMinutes));
          }, [settings.limitMinutes]);

          React.useEffect(() => {
            setDraftPre(String(settings.preIntervalMinutes));
          }, [settings.preIntervalMinutes]);

          const commitLimit = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraft(String(settings.limitMinutes));
              return;
            }
            const limit = clampLimit(value);
            setDraft(String(limit));
            settingsStore.set({ limitMinutes: limit });
          };

          const commitPre = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraftPre(String(settings.preIntervalMinutes));
              return;
            }
            const pre = clampPreInterval(value);
            setDraftPre(String(pre));
            settingsStore.set({ preIntervalMinutes: pre });
          };

          const usedMinutes = Math.floor(snapshot.usedSec / 60);

          return h(
            'div',
            { className: 'dhu-settings' },
            h(
              'div',
              { className: 'dhu-settings-desc' },
              t('settings.today', { duration: formatMinutes(usedMinutes, t) }),
            ),
            h(
              'div',
              { className: 'dhu-settings-card' },
              h(
                'div',
                { className: 'dhu-setting-row' },
                h(
                  'div',
                  { className: 'dhu-setting-copy' },
                  h('div', { className: 'dhu-setting-title' }, t('settings.timerTitle')),
                  h('div', { className: 'dhu-setting-hint' }, t('settings.timerHint')),
                ),
                h('input', {
                  type: 'checkbox',
                  className: 'dhu-check',
                  checked: settings.timerEnabled,
                  'aria-label': t('settings.timerTitle'),
                  onChange: (event) => settingsStore.set({ timerEnabled: event.target.checked }),
                }),
              ),
              h(
                'div',
                { className: 'dhu-setting-row' },
                h(
                  'div',
                  { className: 'dhu-setting-copy' },
                  h('div', { className: 'dhu-setting-title' }, t('settings.limitTitle')),
                  h('div', { className: 'dhu-setting-hint' }, t('settings.limitHint')),
                ),
                h(
                  'div',
                  { className: 'dhu-limit' },
                  h('input', {
                    type: 'number',
                    className: 'dhu-number',
                    min: LIMIT_MIN_MINUTES,
                    max: LIMIT_MAX_MINUTES,
                    step: 5,
                    value: draft,
                    'aria-label': t('settings.limitTitle'),
                    onChange: (event) => setDraft(event.target.value),
                    onBlur: (event) => commitLimit(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitLimit(event.currentTarget.value);
                      }
                    },
                  }),
                  h('span', { className: 'dhu-unit' }, t('settings.minutes')),
                ),
              ),
              h(
                'div',
                { className: 'dhu-setting-row' },
                h(
                  'div',
                  { className: 'dhu-setting-copy' },
                  h('div', { className: 'dhu-setting-title' }, t('settings.preIntervalTitle')),
                  h('div', { className: 'dhu-setting-hint' }, t('settings.preIntervalHint')),
                ),
                h(
                  'div',
                  { className: 'dhu-limit' },
                  h('input', {
                    type: 'number',
                    className: 'dhu-number',
                    min: PRE_INTERVAL_MIN_MINUTES,
                    max: PRE_INTERVAL_MAX_MINUTES,
                    step: 5,
                    value: draftPre,
                    'aria-label': t('settings.preIntervalTitle'),
                    onChange: (event) => setDraftPre(event.target.value),
                    onBlur: (event) => commitPre(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitPre(event.currentTarget.value);
                      }
                    },
                  }),
                  h('span', { className: 'dhu-unit' }, t('settings.minutes')),
                ),
              ),
            ),
          );
        }

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'health-usage', order: 20 },
            UsagePill,
          ),
        );

        /* The timer switch and the two intervals live in Settings. */
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'health-usage',
              order: 45,
              label: () => locale.bind(NS)('settings.section'),
            },
            SettingsPage,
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
