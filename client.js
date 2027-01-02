// SPDX-License-Identifier: MIT
// Copyright (c) 2026 yuyukawa1

/**
 * Healthy usage breaks (Client half).
 *
 * Counts the time the DSH window is actually in use — visible, focused, and with
 * a recent interaction — accumulates it per local day, shows a rest card once the
 * day passes the configured limit, and nudges at the configured interval before
 * that limit. The usage counter lives in the Host profile file (localStorage is
 * only a cache) via the same-origin state route; the DeepSeek peak /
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
    /* Which sessions already confirmed a token nudge (and at how many tokens).
       A huge acknowledged count mutes the session for good. */
    const TOKEN_ALERTS_KEY = '@local/dsh-health-usage/token-alerts/v1';

    /* Today's counter and settings are persisted by the Host half, so that a new
       Web port (a new origin with an empty localStorage) keeps the same day.
       localStorage stays as the local cache and as the fallback when the route
       is unavailable (old Host build, static file). */
    const STATE_ROUTE = '/dsh-health-usage/state';
    const HOST_SYNC_DEBOUNCE_MS = 20 * 1000;
    const HOST_SYNC_POLL_MS = 60 * 1000;

    /* The timer switch, the daily limit, the pre-limit interval, and the
       session-token nudge. The defaults mirror the author's daily setup: a
       2-hour limit, a nudge every 45 minutes before it, one token nudge per
       150M tokens, and a 60-minute stop time that only applies when the
       optional auto-stop switch is turned on. */
    const DEFAULT_SETTINGS = {
      timerEnabled: true,
      limitMinutes: 120,
      preIntervalMinutes: 45,
      tokenAlertEnabled: true,
      tokenAlertMillion: 150,
      taskWatchEnabled: true,
      taskAutoStopEnabled: false,
      taskWarnMinutes: 30,
      taskStopMinutes: 60,
    };
    const LIMIT_MIN_MINUTES = 30;
    const LIMIT_MAX_MINUTES = 720;

    /* Strict switch parsing: a stored "false"/"0"/"off" must switch off, while a
       missing or unknown value keeps the default. */
    function toBool(value, fallback = true) {
      if (typeof value === 'boolean') return value;
      if (value === 1) return true;
      if (value === 0) return false;
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1' || normalized === 'on') return true;
        if (normalized === 'false' || normalized === '0' || normalized === 'off') return false;
      }
      return fallback;
    }
    const TOKEN_ALERT_MIN_MILLION = 1;
    const TOKEN_ALERT_MAX_MILLION = 10000;
    /* A single turn that runs too long gets a reminder; the Host stops it only
       when auto-stop is enabled. The stop is always at least five minutes
       after the reminder. */
    const TASK_WARN_MIN_MINUTES = 5;
    const TASK_WARN_MAX_MINUTES = 180;
    const TASK_STOP_MIN_MINUTES = 10;
    const TASK_STOP_MAX_MINUTES = 240;
    /* The banner counts up between Host polls (the Host supplies startedAt). */
    const TASK_WATCH_TICK_MS = 15000;
    /* Acknowledging "don't remind me for this session" stores a token count no
       real session can reach (1e15 tokens), so the banner stays muted. */
    const TOKEN_ALERT_MUTED_AT = 1e15;
    const TOKEN_ALERTS_MAX_SESSIONS = 200;
    const TOKENS_PER_MILLION = 1000000;

    /* One nudge per hour of use before the daily limit, then one every twenty
       minutes once the limit is exceeded. */
    const PRE_INTERVAL_MIN_MINUTES = 10;
    const PRE_INTERVAL_MAX_MINUTES = 180;
    const POST_REMINDER_MINUTES = 20;
    const TICK_MS = 5000;
    /* Keep counting only while there was input in the last three minutes: an
       open-but-abandoned window must not inflate the daily total. */
    const IDLE_MS = 3 * 60 * 1000;
    /* The hover chart covers three weeks as three seven-day pages; the stored
       history keeps a month so all pages stay available and the Host file
       stays small. */
    const HISTORY_PAGE_DAYS = 7;
    const HISTORY_CHART_PAGES = 3;
    const HISTORY_CHART_DAYS = HISTORY_PAGE_DAYS * HISTORY_CHART_PAGES;
    const HISTORY_KEEP_DAYS = 30;
    const TIP_HIDE_DELAY_MS = 250;
    const SETTINGS_SAVED_VISIBLE_MS = 1800;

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
      /* Traffic-light ring: green while comfortable, amber near the daily
         limit, red once the limit is reached. The three hues are the classic
         red / amber / green set rather than theme tokens so they read the same
         in every DSH theme. */
      .dhu-pill,
      .dhu-bar-col {
        --dhu-tone: #4caf50;
      }
      .dhu-pill--warn,
      .dhu-bar-col--warn {
        --dhu-tone: #ffc107;
      }
      .dhu-pill--over,
      .dhu-bar-col--over {
        --dhu-tone: #f44336;
      }
      :root[data-theme='dark'] .dhu-pill,
      :root[data-theme='dark'] .dhu-bar-col {
        --dhu-tone: #81c784;
      }
      :root[data-theme='dark'] .dhu-pill--warn,
      :root[data-theme='dark'] .dhu-bar-col--warn {
        --dhu-tone: #ffd54f;
      }
      :root[data-theme='dark'] .dhu-pill--over,
      :root[data-theme='dark'] .dhu-bar-col--over {
        --dhu-tone: #ef5350;
      }
      @media (prefers-color-scheme: dark) {
        :root:not([data-theme]) .dhu-pill,
        :root:not([data-theme]) .dhu-bar-col {
          --dhu-tone: #81c784;
        }
        :root:not([data-theme]) .dhu-pill--warn,
        :root:not([data-theme]) .dhu-bar-col--warn {
          --dhu-tone: #ffd54f;
        }
        :root:not([data-theme]) .dhu-pill--over,
        :root:not([data-theme]) .dhu-bar-col--over {
          --dhu-tone: #ef5350;
        }
      }
      .dhu-ring {
        display: block;
        flex: none;
        color: var(--dhu-tone);
      }
      .dhu-pill:hover {
        background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
      }
      .dhu-pill:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dhu-tip {
        position: fixed;
        box-sizing: border-box;
        padding: 12px 14px 10px;
        border-radius: 14px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        background-image: linear-gradient(var(--dsw-alias-bg-layer-1), var(--dsw-alias-bg-layer-1));
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
        pointer-events: auto;
        user-select: none;
        -webkit-backdrop-filter: blur(18px) saturate(150%);
        backdrop-filter: blur(18px) saturate(150%);
        box-shadow: 0 12px 32px -14px rgba(0, 0, 0, 0.32), 0 2px 8px rgba(0, 0, 0, 0.06);
        animation: dhu-tip-in 0.14s ease-out;
      }
      @keyframes dhu-tip-in {
        from { opacity: 0; transform: translateY(-3px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .dhu-tip-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
      }
      .dhu-tip-title,
      .dhu-tip-total {
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        font-weight: 400;
        white-space: nowrap;
      }
      .dhu-tip-chart {
        display: flex;
        align-items: flex-end;
        gap: 6px;
        margin-top: 9px;
      }
      .dhu-bar-col {
        flex: 1 1 0;
        min-width: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
      }
      .dhu-bar-value {
        height: 13px;
        font-size: 9.5px;
        line-height: 13px;
        color: var(--dsw-alias-label-primary);
        white-space: nowrap;
      }
      .dhu-bar-track {
        display: flex;
        align-items: flex-end;
        justify-content: center;
        width: 100%;
        height: 92px;
        border-radius: 6px;
        background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
      }
      .dhu-bar {
        width: 100%;
        max-width: 22px;
        border-radius: 5px 5px 2px 2px;
        background: color-mix(in srgb, var(--dhu-tone) 72%, transparent);
        transition: height 0.25s ease;
      }
      .dhu-bar-col--empty .dhu-bar {
        background: color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent);
      }
      .dhu-bar-col--today .dhu-bar {
        background: linear-gradient(
          180deg,
          var(--dhu-tone),
          color-mix(in srgb, var(--dhu-tone) 58%, transparent)
        );
      }
      .dhu-bar-col--today .dhu-bar-value {
        color: var(--dhu-tone);
        font-weight: 600;
      }
      .dhu-bar-day {
        margin-top: 6px;
        font-size: 10.5px;
        line-height: 14px;
        color: var(--dsw-alias-label-primary);
        white-space: nowrap;
      }
      .dhu-bar-col--today .dhu-bar-day {
        color: var(--dhu-tone);
        font-weight: 600;
      }
      .dhu-bar-date {
        font-size: 9px;
        line-height: 12px;
        color: var(--dsw-alias-label-primary);
        white-space: nowrap;
      }
      .dhu-tip-pager {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--dsw-alias-border-l1);
      }
      .dhu-page-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        flex: none;
        padding: 0;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent);
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        transition: background-color 0.12s ease, opacity 0.12s ease;
      }
      .dhu-page-btn:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
      }
      .dhu-page-btn:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dhu-page-btn:disabled {
        opacity: 0.32;
        cursor: default;
      }
      .dhu-tip-page {
        flex: 1 1 auto;
        text-align: center;
        font-size: 10.5px;
        line-height: 14px;
        color: var(--dsw-alias-label-primary);
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      @media (prefers-reduced-motion: reduce) {
        .dhu-tip { animation: none; }
        .dhu-bar { transition: none; }
        .dhu-page-btn { transition: none; }
        .dhu-settings-toast--visible { animation: none; }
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
        --dhu-m3-surface: var(--m3-surface, var(--dsw-alias-bg-base, #fdf7ff));
        --dhu-m3-surface-low: var(--m3-surface-container-low, var(--dsw-alias-bg-layer-1, #f7f2fa));
        --dhu-m3-surface-high: var(--m3-surface-container-high, var(--dsw-alias-bg-layer-2, #ece6f0));
        --dhu-m3-surface-highest: var(
          --m3-surface-container-highest,
          var(--dsw-alias-bg-layer-2, #e6e0e9)
        );
        --dhu-m3-on-surface: var(--m3-on-surface, var(--dsw-alias-label-primary, #1d1b20));
        --dhu-m3-on-surface-variant: var(
          --m3-on-surface-variant,
          var(--dsw-alias-label-secondary, #49454f)
        );
        --dhu-m3-primary: var(--m3-primary, var(--dsw-alias-brand-primary, #6750a4));
        --dhu-m3-on-primary: var(--m3-on-primary, #ffffff);
        --dhu-m3-primary-container: var(
          --m3-primary-container,
          color-mix(in srgb, var(--dsw-alias-brand-primary, #6750a4) 14%, var(--dsw-alias-bg-base, #fdf7ff))
        );
        --dhu-m3-on-primary-container: var(
          --m3-on-primary-container,
          var(--dsw-alias-label-primary, #21005d)
        );
        --dhu-m3-outline: var(--m3-outline, var(--dsw-alias-border-l2, #79747e));
        --dhu-m3-outline-variant: var(--m3-outline-variant, var(--dsw-alias-border-l1, #cac4d0));
        --dhu-m3-card-shape: var(--m3-shape-2xl, 28px);
        --dhu-m3-field-shape: var(--m3-shape-md, 12px);
        --dhu-m3-font: var(--m3-type-family, inherit);
        --dhu-m3-ease: var(--m3-ease-emphasized, cubic-bezier(0.2, 0, 0, 1));
        --dhu-switch-accent: var(--dhu-m3-primary);
        --dhu-switch-on-accent: var(--dhu-m3-on-primary);
        display: flex;
        flex-direction: column;
        gap: 16px;
        max-width: 640px;
        padding: 4px 0 12px;
        color: var(--dhu-m3-on-surface);
        font-family: var(--dhu-m3-font);
      }
      .dhu-settings-hero {
        padding: 16px 20px;
        border-radius: var(--dhu-m3-card-shape);
        background: var(--dhu-m3-primary-container);
        color: var(--dhu-m3-on-primary-container);
      }
      .dhu-settings-desc {
        font-size: 14px;
        font-weight: 600;
        line-height: 1.6;
        letter-spacing: 0.01em;
      }
      .dhu-settings-group {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .dhu-settings-group-title {
        padding: 0 10px;
        font-size: 12px;
        font-weight: 600;
        line-height: 1.4;
        letter-spacing: 0.04em;
        color: var(--dhu-m3-primary);
      }
      .dhu-settings-card {
        background: var(--dhu-m3-surface-low);
        border: 1px solid color-mix(in srgb, var(--dhu-m3-outline-variant) 38%, transparent);
        border-radius: var(--dhu-m3-card-shape);
        padding: 0 18px;
        box-shadow: 0 6px 18px -14px rgba(0, 0, 0, 0.35);
      }
      .dhu-setting-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 14px 0;
        border-bottom: 1px solid color-mix(in srgb, var(--dhu-m3-outline-variant) 45%, transparent);
      }
      .dhu-setting-row:last-child {
        border-bottom: none;
      }
      .dhu-setting-copy {
        min-width: 0;
        flex: 1 1 auto;
      }
      .dhu-setting-title {
        font-size: 13.5px;
        font-weight: 500;
        line-height: 1.45;
        color: var(--dhu-m3-on-surface);
      }
      .dhu-setting-hint {
        margin-top: 3px;
        font-size: 12px;
        line-height: 1.5;
        color: var(--dhu-m3-on-surface-variant);
      }
      .dhu-switch {
        position: relative;
        display: inline-flex;
        flex: none;
        width: 52px;
        height: 32px;
        cursor: pointer;
      }
      .dhu-check {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        margin: 0;
        opacity: 0;
        cursor: pointer;
      }
      .dhu-switch-track {
        position: absolute;
        inset: 0;
        box-sizing: border-box;
        border: 2px solid var(--dhu-m3-outline);
        border-radius: 999px;
        background: var(--dhu-m3-surface-highest);
        transition:
          background-color 0.18s var(--dhu-m3-ease),
          border-color 0.18s var(--dhu-m3-ease);
      }
      .dhu-switch-track::after {
        content: '';
        position: absolute;
        top: 50%;
        left: 6px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--dhu-m3-outline);
        transform: translateY(-50%);
        transition:
          left 0.18s var(--dhu-m3-ease),
          width 0.18s var(--dhu-m3-ease),
          height 0.18s var(--dhu-m3-ease),
          background-color 0.18s var(--dhu-m3-ease);
      }
      .dhu-check:checked + .dhu-switch-track {
        border-color: var(--dhu-switch-accent);
        background: var(--dhu-switch-accent);
      }
      .dhu-check:checked + .dhu-switch-track::after {
        left: 22px;
        width: 24px;
        height: 24px;
        background: var(--dhu-switch-on-accent);
      }
      .dhu-switch:hover .dhu-switch-track {
        border-color: var(--dhu-switch-accent);
      }
      .dhu-check:focus-visible + .dhu-switch-track {
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--dhu-switch-accent) 35%, transparent);
      }
      /* Dark mode keeps the four settings switches blue regardless of the wallpaper tint. */
      :is(:root[data-theme='dark'], html[data-w11-scheme='dark']) .dhu-settings {
        --dhu-switch-accent: #a8c7fa;
        --dhu-switch-on-accent: #003258;
      }
      .dhu-limit {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: none;
        box-sizing: border-box;
        height: 36px;
        padding: 0 10px;
        border-radius: var(--dhu-m3-field-shape);
        border: 1px solid var(--dhu-m3-outline-variant);
        background: var(--dhu-m3-surface-high);
        transition:
          background-color 0.18s var(--dhu-m3-ease),
          border-color 0.18s var(--dhu-m3-ease),
          box-shadow 0.18s var(--dhu-m3-ease);
      }
      .dhu-limit:focus-within {
        border-color: transparent;
        background: var(--dhu-m3-surface);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--dhu-m3-primary) 24%, transparent);
      }
      .dhu-number {
        width: 64px;
        height: 32px;
        box-sizing: border-box;
        padding: 0;
        border: none;
        background: transparent;
        color: var(--dhu-m3-on-surface);
        font: inherit;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
        text-align: right;
        -moz-appearance: textfield;
        appearance: textfield;
      }
      /* The Material skin forces a global focus ring; keep only the wrapper halo. */
      .dhu-limit .dhu-number:focus-visible {
        outline: none !important;
      }
      .dhu-number::-webkit-outer-spin-button,
      .dhu-number::-webkit-inner-spin-button {
        -webkit-appearance: none;
        margin: 0;
      }
      .dhu-unit {
        font-size: 11px;
        line-height: 1;
        color: var(--dhu-m3-on-surface-variant);
        white-space: nowrap;
      }
      .dhu-settings-toast {
        position: fixed;
        left: 50%;
        bottom: 28px;
        z-index: 10000;
        transform: translateX(-50%);
        padding: 8px 16px;
        border-radius: 999px;
        background: var(--dhu-m3-primary);
        color: var(--dhu-m3-on-primary);
        font-size: 13px;
        font-weight: 600;
        line-height: 1.4;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
        opacity: 0;
        visibility: hidden;
      }
      .dhu-settings-toast--visible {
        opacity: 1;
        visibility: visible;
        animation: dhu-settings-toast-in 0.18s var(--dhu-m3-ease);
      }
      @keyframes dhu-settings-toast-in {
        from { opacity: 0; transform: translate(-50%, 8px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      /* The session-token nudge is an inline banner above the composer (the
         dock clips overflow, so it deliberately is not a fixed card). */
      .dhu-notice {
        box-sizing: border-box;
        display: flex;
        align-items: flex-start;
        gap: 10px;
        margin: 0 0 8px;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid
          color-mix(in srgb, var(--dsw-alias-state-warn-primary) 38%, var(--dsw-alias-border-l2));
        background: color-mix(
          in srgb,
          var(--dsw-alias-state-warn-primary) 7%,
          var(--dsw-alias-bg-layer-1)
        );
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        line-height: 1.55;
      }
      .dhu-notice .dhu-card-badge {
        width: 26px;
        height: 26px;
      }
      .dhu-notice-copy {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .dhu-notice-actions {
        flex: none;
        display: flex;
        align-items: center;
        gap: 4px;
      }
      @media (prefers-reduced-motion: reduce) {
        .dhu-card { animation: none; }
        .dhu-switch-track,
        .dhu-switch-track::after,
        .dhu-limit { transition: none; }
      }
      @media (max-width: 560px) {
        .dhu-card { top: 64px; }
        .dhu-notice { flex-wrap: wrap; }
        .dhu-notice-actions { width: 100%; justify-content: flex-end; }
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
      'settings.today': '今日已用 {duration}，数据只保存在本机。',
      'settings.groupDaily': '每日使用',
      'settings.groupToken': 'Token 用量',
      'settings.groupTask': '长轮任务',
      'settings.timerTitle': '每日计时与休息提醒',
      'settings.timerHint': '只在 DSH 窗口可见、聚焦且 3 分钟内有操作时计时；超过 3 分钟不动自动暂停，达到上限后弹出休息提醒。',
      'settings.limitTitle': '每日上限',
      'settings.limitHint': '到达后提醒休息，可设 30–720 分钟（默认 2 小时）。',
      'settings.preIntervalTitle': '达到上限前的提醒间隔',
      'settings.preIntervalHint':
        '每格多久提醒一次，可设 10–180 分钟（默认 45 分钟）；达到上限后固定每 20 分钟。',
      'settings.minutes': '分钟',
      'settings.tokenTitle': '会话 Token 用量提醒',
      'settings.tokenHint':
        '单个会话累计 token 用量每再增加一个阈值就提醒一次，提醒你及时新开会话。',
      'settings.tokenThresholdTitle': '提醒阈值',
      'settings.tokenThresholdHint': '默认 150，可设 1–10000（M tok），到达即提醒。',
      'settings.million': 'M tok',
      'settings.saved': '已修改',
      'settings.taskTitle': '单轮任务超时提醒',
      'settings.taskHint': '单个任务（一轮对话）跑太久时提醒；自动停止默认关闭，需要时可单独开启。',
      'settings.taskWarnTitle': '提醒时间',
      'settings.taskWarnHint': '单轮运行超过该时长就提醒，可设 5–180 分钟（默认 30）。',
      'settings.taskAutoStopTitle': '自动停止超时任务',
      'settings.taskAutoStopHint':
        '默认关闭。关闭时只提醒不停止；开启后，单轮运行超过下方停止时间会被结束，排队消息保留。',
      'settings.taskStopTitle': '自动停止时间',
      'settings.taskStopHint':
        '开启自动停止后生效，可设 10–240 分钟（默认 60），且至少比提醒时间晚 5 分钟。',
      'token.title': '本会话 Token 用量偏高',
      'token.body':
        '本会话已累计使用 {total} tokens，每再累计 {step} 会再提醒一次。会话越长，上下文越重、花费越高；建议新开会话继续，或先精简上下文。',
      'token.ack': '知道了',
      'token.mute': '本会话不再提醒',
      'task.title': '这个任务跑得有点久了',
      'task.body':
        '这一轮已持续 {elapsed}，到 {stop} 会自动停止（还剩 {remain}）。如果快完成了可以等一等，否则现在叫停更省事。',
      'task.bodyNoAutoStop':
        '这一轮已持续 {elapsed}。如果快完成了可以等一等，否则现在手动停止更省事。',
      'task.ack': '知道了',
      'tip.local': '数据仅存本机',
      'tip.total': '合计 {duration}',
      'tip.today': '今天',
      'tip.scope': '只统计 DSH 前台活跃时长',
      'tip.page': '第 {page} / {pages} 页',
      'tip.older': '查看更早 7 天',
      'tip.newer': '查看较近 7 天',
      'tip.chartAria': '第 {page} / {pages} 页柱状图',
      'weekday.0': '日',
      'weekday.1': '一',
      'weekday.2': '二',
      'weekday.3': '三',
      'weekday.4': '四',
      'weekday.5': '五',
      'weekday.6': '六',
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
      'settings.today': 'Used {duration} today. Stored on this machine only.',
      'settings.groupDaily': 'Daily usage',
      'settings.groupToken': 'Token usage',
      'settings.groupTask': 'Long-turn protection',
      'settings.timerTitle': 'Daily timer and rest reminders',
      'settings.timerHint': 'Counts only while the DSH window is visible, focused, and had input in the last 3 minutes; the timer pauses after that. A rest reminder appears at the daily limit.',
      'settings.limitTitle': 'Daily limit',
      'settings.limitHint': 'Reminds you to rest when reached. 30–720 minutes (2 hours by default).',
      'settings.preIntervalTitle': 'Reminder interval before the limit',
      'settings.preIntervalHint':
        'How often to nudge you before the daily limit. 10–180 minutes (45 by default); after the limit it stays at 20 minutes.',
      'settings.minutes': 'min',
      'settings.tokenTitle': 'Session token reminders',
      'settings.tokenHint':
        'Nudges once each time one session gains another step of token usage, so you can start a fresh session in time.',
      'settings.tokenThresholdTitle': 'Reminder threshold',
      'settings.tokenThresholdHint': 'Reminds when reached. 1–10000 M tok (150, i.e. 150M, by default).',
      'settings.million': 'M tok',
      'settings.saved': 'Updated',
      'settings.taskTitle': 'Long-turn reminders',
      'settings.taskHint':
        'Warns when a single turn runs too long. Automatic stopping is off by default and can be turned on separately.',
      'settings.taskWarnTitle': 'Reminder after',
      'settings.taskWarnHint': 'Reminds once one turn runs longer than this. 5–180 minutes (30 by default).',
      'settings.taskAutoStopTitle': 'Stop timed-out turns automatically',
      'settings.taskAutoStopHint':
        'Off by default. When off, you are only reminded; when on, a turn running past the stop time below is ended and queued messages are kept.',
      'settings.taskStopTitle': 'Stop after',
      'settings.taskStopHint':
        'Applies when automatic stopping is on. 10–240 minutes (60 by default), always at least 5 minutes after the reminder.',
      'token.title': 'This session is using a lot of tokens',
      'token.body':
        'This session has used {total} tokens, and each further {step} brings another nudge. Longer sessions mean heavier context and higher cost; consider starting a new session or trimming the context first.',
      'token.ack': 'Got it',
      'token.mute': "Don't remind me for this session",
      'task.title': 'This task has been running for a while',
      'task.body':
        'This turn has run for {elapsed}; it stops automatically at {stop} ({remain} left). If it is nearly done, wait it out; otherwise stop it now.',
      'task.bodyNoAutoStop':
        'This turn has run for {elapsed}. If it is nearly done, wait it out; otherwise stop it manually.',
      'task.ack': 'Got it',
      'tip.local': 'Stored on this machine only',
      'tip.total': 'Total {duration}',
      'tip.today': 'Today',
      'tip.scope': 'Counts DSH foreground activity only',
      'tip.page': 'Page {page} of {pages}',
      'tip.older': 'Show the previous 7 days',
      'tip.newer': 'Show the next 7 days',
      'tip.chartAria': 'Usage bar chart, page {page} of {pages}',
      'weekday.0': 'Sun',
      'weekday.1': 'Mon',
      'weekday.2': 'Tue',
      'weekday.3': 'Wed',
      'weekday.4': 'Thu',
      'weekday.5': 'Fri',
      'weekday.6': 'Sat',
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

    function isCalendarDay(value) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
      );
    }

    function shiftDayKey(day, delta) {
      const [year, month, date] = day.split('-').map(Number);
      const shifted = new Date(Date.UTC(year, month - 1, date + delta));
      return (
        shifted.getUTCFullYear() +
        '-' +
        String(shifted.getUTCMonth() + 1).padStart(2, '0') +
        '-' +
        String(shifted.getUTCDate()).padStart(2, '0')
      );
    }

    /* Only past days belong in history: today's live counter lives in usedSec. */
    function cleanHistory(raw, today) {
      const out = {};
      if (!raw || typeof raw !== 'object') return out;
      const cutoff = shiftDayKey(today, -HISTORY_KEEP_DAYS);
      for (const key of Object.keys(raw)) {
        if (!isCalendarDay(key) || key >= today || key < cutoff) continue;
        const seconds = Number(raw[key]);
        if (!Number.isFinite(seconds) || seconds <= 0) continue;
        out[key] = Math.min(Math.round(seconds), 24 * 3600);
      }
      return out;
    }

    function mergeHistory(a, b) {
      const out = {};
      for (const source of [a, b]) {
        if (!source || typeof source !== 'object') continue;
        for (const key of Object.keys(source)) {
          const seconds = Number(source[key]);
          if (!Number.isFinite(seconds) || seconds <= 0) continue;
          out[key] = Math.max(out[key] ?? 0, Math.round(seconds));
        }
      }
      return out;
    }

    function archiveHistory(history, day, usedSec) {
      const seconds = Number(usedSec);
      if (!isCalendarDay(day) || !Number.isFinite(seconds) || seconds <= 0) {
        return history || {};
      }
      const out = { ...(history || {}) };
      out[day] = Math.max(out[day] ?? 0, Math.round(seconds));
      return out;
    }

    function sameHistory(a, b) {
      const left = a || {};
      const right = b || {};
      const keys = Object.keys(left);
      if (keys.length !== Object.keys(right).length) return false;
      for (const key of keys) {
        if (left[key] !== right[key]) return false;
      }
      return true;
    }

    function freshState(day, history = {}) {
      return { day, usedSec: 0, dismissed: false, ackedThroughSec: 0, history };
    }

    function readState() {
      const today = todayKey();
      const fallback = freshState(today);
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        const usedSec = Number(parsed.usedSec);
        const ackedThroughSec = Number(parsed.ackedThroughSec);
        const day = isCalendarDay(parsed.day) ? parsed.day : today;
        const safeUsed = Number.isFinite(usedSec) && usedSec > 0 ? Math.min(usedSec, 24 * 3600) : 0;
        /* The day rolled over while the page was closed: move the old total
           into the history before the fresh day starts at zero. */
        if (day !== today) {
          const history = cleanHistory(archiveHistory(parsed.history, day, safeUsed), today);
          return freshState(today, history);
        }
        return {
          day,
          usedSec: safeUsed,
          dismissed: parsed.dismissed === true,
          ackedThroughSec:
            Number.isFinite(ackedThroughSec) && ackedThroughSec > 0
              ? Math.min(ackedThroughSec, 24 * 3600)
              : 0,
          history: cleanHistory(parsed.history, today),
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

    function clampTokenMillion(value) {
      const stepped = Math.round(value / 10) * 10;
      return Math.min(TOKEN_ALERT_MAX_MILLION, Math.max(TOKEN_ALERT_MIN_MILLION, stepped));
    }

    function clampTaskWarn(value) {
      const stepped = Math.round(value / 5) * 5;
      return Math.min(TASK_WARN_MAX_MINUTES, Math.max(TASK_WARN_MIN_MINUTES, stepped));
    }

    /* The Host enforces the same rule: the stop always trails the reminder by
       at least five minutes, so the banner has a window to be seen. */
    function clampTaskStop(value, warnMinutes) {
      const floor = Math.max(TASK_STOP_MIN_MINUTES, warnMinutes + 5);
      const stepped = Math.round(value / 5) * 5;
      return Math.min(TASK_STOP_MAX_MINUTES, Math.max(floor, stepped));
    }

    function readSettings() {
      try {
        const raw = window.localStorage.getItem(SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS, settingsChangedAt: 0 };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS, settingsChangedAt: 0 };
        const limit = Number(parsed.limitMinutes);
        const preInterval = Number(parsed.preIntervalMinutes);
        const tokenMillion = Number(parsed.tokenAlertMillion);
        const taskWarn = Number(parsed.taskWarnMinutes);
        const taskStop = Number(parsed.taskStopMinutes);
        const changedAt = Number(parsed.settingsChangedAt);
        const taskWarnMinutes =
          Number.isFinite(taskWarn) && taskWarn > 0
            ? clampTaskWarn(taskWarn)
            : DEFAULT_SETTINGS.taskWarnMinutes;
        return {
          timerEnabled: toBool(parsed.timerEnabled),
          limitMinutes: Number.isFinite(limit) && limit > 0 ? clampLimit(limit) : DEFAULT_SETTINGS.limitMinutes,
          preIntervalMinutes:
            Number.isFinite(preInterval) && preInterval > 0
              ? clampPreInterval(preInterval)
              : DEFAULT_SETTINGS.preIntervalMinutes,
          tokenAlertEnabled: parsed.tokenAlertEnabled !== false,
          tokenAlertMillion:
            Number.isFinite(tokenMillion) && tokenMillion > 0
              ? clampTokenMillion(tokenMillion)
              : DEFAULT_SETTINGS.tokenAlertMillion,
          taskWatchEnabled: parsed.taskWatchEnabled !== false,
          taskAutoStopEnabled: parsed.taskAutoStopEnabled === true,
          taskWarnMinutes,
          taskStopMinutes:
            Number.isFinite(taskStop) && taskStop > 0
              ? clampTaskStop(taskStop, taskWarnMinutes)
              : clampTaskStop(DEFAULT_SETTINGS.taskStopMinutes, taskWarnMinutes),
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
        next.tokenAlertEnabled = next.tokenAlertEnabled !== false;
        next.tokenAlertMillion = clampTokenMillion(
          Number(next.tokenAlertMillion) || DEFAULT_SETTINGS.tokenAlertMillion,
        );
        next.taskWatchEnabled = next.taskWatchEnabled !== false;
        next.taskAutoStopEnabled = next.taskAutoStopEnabled === true;
        next.taskWarnMinutes = clampTaskWarn(
          Number(next.taskWarnMinutes) || DEFAULT_SETTINGS.taskWarnMinutes,
        );
        next.taskStopMinutes = clampTaskStop(
          Number(next.taskStopMinutes) || DEFAULT_SETTINGS.taskStopMinutes,
          next.taskWarnMinutes,
        );
        if (
          next.timerEnabled === state.timerEnabled &&
          next.limitMinutes === state.limitMinutes &&
          next.preIntervalMinutes === state.preIntervalMinutes &&
          next.tokenAlertEnabled === state.tokenAlertEnabled &&
          next.tokenAlertMillion === state.tokenAlertMillion &&
          next.taskWatchEnabled === state.taskWatchEnabled &&
          next.taskAutoStopEnabled === state.taskAutoStopEnabled &&
          next.taskWarnMinutes === state.taskWarnMinutes &&
          next.taskStopMinutes === state.taskStopMinutes
        ) {
          return false;
        }
        next.settingsChangedAt = Date.now();
        state = next;
        persist();
        for (const listener of Array.from(listeners)) listener();
        return true;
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
        adopt(remote, changedAt) {
          if (!remote || typeof remote !== 'object') return;
          /* A settings change is deliberate and timestamped: a Host file written
             earlier must not undo a newer local change (for example when the
             Host route was unavailable while the user edited the settings). */
          const remoteStamp = Number(changedAt);
          const stamp = Number.isFinite(remoteStamp) && remoteStamp > 0 ? Math.floor(remoteStamp) : 0;
          if (stamp < state.settingsChangedAt) return;
          const next = { ...state };
          if (typeof remote.timerEnabled === 'boolean') next.timerEnabled = remote.timerEnabled;
          if (Number.isFinite(Number(remote.limitMinutes))) {
            next.limitMinutes = clampLimit(Number(remote.limitMinutes));
          }
          if (Number.isFinite(Number(remote.preIntervalMinutes))) {
            next.preIntervalMinutes = clampPreInterval(Number(remote.preIntervalMinutes));
          }
          if (typeof remote.tokenAlertEnabled === 'boolean') {
            next.tokenAlertEnabled = remote.tokenAlertEnabled;
          }
          if (Number.isFinite(Number(remote.tokenAlertMillion))) {
            next.tokenAlertMillion = clampTokenMillion(Number(remote.tokenAlertMillion));
          }
          if (typeof remote.taskWatchEnabled === 'boolean') {
            next.taskWatchEnabled = remote.taskWatchEnabled;
          }
          if (typeof remote.taskAutoStopEnabled === 'boolean') {
            next.taskAutoStopEnabled = remote.taskAutoStopEnabled;
          }
          if (Number.isFinite(Number(remote.taskWarnMinutes))) {
            next.taskWarnMinutes = clampTaskWarn(Number(remote.taskWarnMinutes));
          }
          if (Number.isFinite(Number(remote.taskStopMinutes))) {
            next.taskStopMinutes = clampTaskStop(Number(remote.taskStopMinutes), next.taskWarnMinutes);
          }
          next.settingsChangedAt = stamp;
          if (
            next.timerEnabled === state.timerEnabled &&
            next.limitMinutes === state.limitMinutes &&
            next.preIntervalMinutes === state.preIntervalMinutes &&
            next.tokenAlertEnabled === state.tokenAlertEnabled &&
            next.tokenAlertMillion === state.tokenAlertMillion &&
            next.taskWatchEnabled === state.taskWatchEnabled &&
            next.taskAutoStopEnabled === state.taskAutoStopEnabled &&
            next.taskWarnMinutes === state.taskWarnMinutes &&
            next.taskStopMinutes === state.taskStopMinutes &&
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

    function createSettingsNoticeStore() {
      let timer = null;
      let nextId = 0;
      let snapshot = { visible: false, id: 0 };
      const listeners = new Set();

      function notify() {
        for (const listener of Array.from(listeners)) listener();
      }

      return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        show() {
          if (timer !== null) window.clearTimeout(timer);
          nextId += 1;
          snapshot = { visible: true, id: nextId };
          notify();
          timer = window.setTimeout(() => {
            timer = null;
            snapshot = { visible: false, id: nextId };
            notify();
          }, SETTINGS_SAVED_VISIBLE_MS);
        },
      };
    }

    /* ---- session token nudge --------------------------------------------- */

    /* The same aggregate the chat composer's usage pill shows: every prompt-side
       billing bucket plus output tokens. An absent projection reads as zero. */
    function tokenTotal(usage) {
      if (!usage || typeof usage !== 'object') return 0;
      const count = (name) => {
        const value = Number(usage[name]);
        return Number.isFinite(value) && value > 0 ? value : 0;
      };
      return (
        count('uncachedInputTokens') +
        count('cacheReadTokens') +
        count('cacheWriteTokens') +
        count('outputTokens')
      );
    }

    /* Compact token counts: 12.3K / 123.4M / 1.23B. */
    function formatTokenTotal(total) {
      const safe = Number.isFinite(total) && total > 0 ? total : 0;
      if (safe < 1000) return String(Math.floor(safe));
      if (safe < TOKENS_PER_MILLION) return (safe / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
      if (safe < 1000 * TOKENS_PER_MILLION) {
        return (safe / TOKENS_PER_MILLION).toFixed(1).replace(/\.0$/, '') + 'M';
      }
      return (safe / (1000 * TOKENS_PER_MILLION)).toFixed(2).replace(/\.?0+$/, '') + 'B';
    }

    function safeAlertKey(key) {
      return (
        typeof key === 'string' &&
        key.length > 0 &&
        key.length <= 200 &&
        key !== '__proto__' &&
        key !== 'constructor' &&
        key !== 'prototype'
      );
    }

    function mergeTokenAlerts(current, incoming) {
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return current;
      const alerts = new Map(Object.entries(current));
      let changed = false;
      for (const [key, value] of Object.entries(incoming)) {
        if (!safeAlertKey(key) || typeof value !== 'number' || !Number.isFinite(value) || value < 1) continue;
        const count = Math.min(TOKEN_ALERT_MUTED_AT, Math.floor(value));
        if (count <= (alerts.get(key) ?? 0)) continue;
        alerts.delete(key);
        alerts.set(key, count);
        changed = true;
      }
      if (!changed) return current;
      const entries = [...alerts].sort((a, b) =>
        Number(a[1] === TOKEN_ALERT_MUTED_AT) - Number(b[1] === TOKEN_ALERT_MUTED_AT),
      );
      return Object.fromEntries(entries.slice(-TOKEN_ALERTS_MAX_SESSIONS));
    }

    /* Per-session acknowledgements: the token total the user already confirmed,
       so the next nudge comes one configured step later. Muting remembers a
       count no session can reach. */
    function createTokenAlertStore() {
      let alerts = {};
      let ready = typeof window.fetch !== 'function';
      const listeners = new Set();
      const localListeners = new Set();
      try {
        alerts = mergeTokenAlerts(alerts, JSON.parse(window.localStorage.getItem(TOKEN_ALERTS_KEY)));
      } catch {
        /* Corrupt or unavailable storage leaves the Host as the source. */
      }

      function persist() {
        try {
          window.localStorage.setItem(TOKEN_ALERTS_KEY, JSON.stringify(alerts));
        } catch (error) {
          /* The nudge still applies for this page when storage is unavailable. */
        }
      }

      function adopt(incoming, local = false) {
        const next = mergeTokenAlerts(alerts, incoming);
        if (next === alerts) return;
        alerts = next;
        persist();
        for (const listener of Array.from(listeners)) listener();
        if (local) for (const listener of Array.from(localListeners)) listener();
      }

      return {
        getSnapshot: () => ready ? alerts : null,
        getAlerts: () => alerts,
        finishLoading() {
          if (ready) return;
          ready = true;
          for (const listener of Array.from(listeners)) listener();
        },
        adopt,
        subscribeLocal(listener) {
          localListeners.add(listener);
          return () => localListeners.delete(listener);
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        acknowledge(sessionId, totalTokens) {
          if (safeAlertKey(sessionId)) adopt({ [sessionId]: Math.min(TOKEN_ALERT_MUTED_AT - 1, totalTokens) }, true);
        },
        mute(sessionId) {
          if (safeAlertKey(sessionId)) adopt({ [sessionId]: TOKEN_ALERT_MUTED_AT }, true);
        },
      };
    }

    /* Live view of the Host's running turns. Nothing is persisted: the Host is
       the only source of startedAt, and a closed Host simply leaves this empty.
       Acknowledging hides the banner until the next turn starts. */
    function createTaskWatchStore() {
      let active = {};
      let acknowledged = {};
      const listeners = new Set();

      function notify() {
        for (const listener of Array.from(listeners)) listener();
      }

      function adopt(remote) {
        const next = {};
        if (remote && typeof remote === 'object') {
          for (const [sessionId, entry] of Object.entries(remote)) {
            /* Session ids come from the Host, but never let a hostile key such
               as __proto__ reach an object assignment. */
            if (!safeAlertKey(sessionId)) continue;
            if (!entry || typeof entry !== 'object') continue;
            const startedAt = Number(entry.startedAt);
            if (!Number.isFinite(startedAt) || startedAt <= 0) continue;
            const warnMinutes = Number(entry.warnMinutes);
            const stopMinutes = Number(entry.stopMinutes);
            next[sessionId] = {
              startedAt,
              warnMinutes:
                Number.isFinite(warnMinutes) && warnMinutes > 0
                  ? warnMinutes
                  : DEFAULT_SETTINGS.taskWarnMinutes,
              stopMinutes:
                Number.isFinite(stopMinutes) && stopMinutes > 0
                  ? stopMinutes
                  : DEFAULT_SETTINGS.taskStopMinutes,
            };
          }
        }
        if (JSON.stringify(next) === JSON.stringify(active)) return;
        /* An ended turn never comes back with the same session id; drop its
           acknowledgement so the map cannot grow one key per session forever. */
        for (const sessionId of Object.keys(acknowledged)) {
          if (!Object.prototype.hasOwnProperty.call(next, sessionId)) delete acknowledged[sessionId];
        }
        active = next;
        notify();
      }

      return {
        getSnapshot: () => ({ active, acknowledged }),
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        adopt,
        acknowledge(sessionId, startedAt) {
          if (!safeAlertKey(sessionId)) return;
          const started = Number(startedAt);
          if (!Number.isFinite(started) || started <= 0) return;
          acknowledged = { ...acknowledged, [sessionId]: started };
          notify();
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
          history: current.history,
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
          computed.history === snapshot.history &&
          computed.limitSec === snapshot.limitSec &&
          computed.limitMinutes === snapshot.limitMinutes &&
          computed.reminderThresholdSec === snapshot.reminderThresholdSec &&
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

      /* The live state for `day`, rolling yesterday's counter into the history
         first so the chart never loses a day at midnight. */
      function baseForDay(day) {
        if (state.day === day) return state;
        return freshState(
          day,
          cleanHistory(archiveHistory(state.history, state.day, state.usedSec), day),
        );
      }

      function tick() {
        const now = Date.now();
        const active = settingsStore.getSnapshot().timerEnabled && isActive(now);
        /* Charge at most up to the moment input went idle, so the slice that
           crosses the idle threshold is only partially counted and coming back
           after a break never backfills the idle gap. */
        const activeUntil = Math.min(now, lastInputAt + IDLE_MS);
        const elapsedSec = active
          ? Math.min(TICK_MS, Math.max(0, activeUntil - lastTickAt)) / 1000
          : 0;
        lastTickAt = now;
        const day = todayKey();
        const base = baseForDay(day);
        const next = active ? { ...base, usedSec: base.usedSec + elapsedSec } : base;
        sync(next, active || next !== state);
      }

      function acknowledge() {
        const day = todayKey();
        const base = baseForDay(day);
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
        const base = baseForDay(day);
        sync({ ...base, dismissed: true }, true);
      }

      function start() {
        const markInput = () => {
          lastInputAt = Date.now();
        };
        const onVisibility = () => {
          const now = Date.now();
          lastInputAt = now;
          /* Returning from a hidden/throttled tab: without resetting the tick
             anchor the first active tick would charge up to a full TICK_MS of
             time spent hidden. */
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            lastTickAt = now;
          }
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
          history: state.history,
        };
      }

      /* The Host file wins only when its day is today and it has counted more
         than this page: a fresh origin starts from zero, so it must not erase a
         later total written by another port. */
      function adoptState(remote) {
        if (!remote || typeof remote !== 'object') return;
        const today = todayKey();
        const base = baseForDay(today);
        const localHistory = base.history;
        let remoteHistory = cleanHistory(remote.history, today);
        if (isCalendarDay(remote.day) && remote.day < today) {
          remoteHistory = cleanHistory(
            archiveHistory(remoteHistory, remote.day, Number(remote.usedSec)),
            today,
          );
        }
        const history = cleanHistory(mergeHistory(localHistory, remoteHistory), today);

        if (remote.day !== today) {
          /* Only the history travels across days; the live counter came from
             this page (or another tab already on the new day). */
          if (base === state && sameHistory(history, base.history)) return;
          sync({ ...base, history }, true);
          return;
        }

        const usedSec = Number(remote.usedSec);
        const used = Number.isFinite(usedSec) ? Math.min(Math.max(0, usedSec), 24 * 3600) : 0;
        const acked = Number(remote.ackedThroughSec);
        const ackedThroughSec =
          Number.isFinite(acked) && acked > 0 ? Math.min(acked, 24 * 3600) : 0;
        const dismissed = remote.dismissed === true;
        /* Acknowledge/dismiss from another tab or port must sync even when it
           did not add seconds; counters stay monotonic and never un-dismiss. */
        const advances =
          used > base.usedSec ||
          ackedThroughSec > base.ackedThroughSec ||
          (dismissed && !base.dismissed) ||
          !sameHistory(history, base.history);
        if (!advances) return;
        sync(
          {
            ...base,
            usedSec: Math.max(base.usedSec, used),
            ackedThroughSec: Math.max(base.ackedThroughSec, ackedThroughSec),
            dismissed: base.dismissed || dismissed,
            history,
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

    /* One rect, shared by the header pill and the root-level tooltip: the header
       clips its own overflow, so the visible panel must live in shell.overlay. */
    function createTipStore() {
      let state = { rect: null, page: 0 };
      let hideTimer = null;
      const listeners = new Set();

      function publish() {
        for (const listener of Array.from(listeners)) listener();
      }

      function cancelHide() {
        if (hideTimer !== null) {
          window.clearTimeout(hideTimer);
          hideTimer = null;
        }
      }

      function setPage(next) {
        const page = Math.min(HISTORY_CHART_PAGES - 1, Math.max(0, next));
        if (state.rect === null || page === state.page) return;
        state = { rect: state.rect, page };
        publish();
      }

      return {
        getSnapshot: () => state,
        show(target) {
          if (!target || typeof target.getBoundingClientRect !== 'function') return;
          cancelHide();
          const rect = target.getBoundingClientRect();
          /* Moving between the pill and the interactive panel keeps the page
             the user turned to; a fresh open starts at the newest week. */
          const page = state.rect === null ? 0 : state.page;
          if (state.rect === rect && state.page === page) return;
          state = { rect, page };
          publish();
        },
        /* The pointer or keyboard focus entered the panel: keep it open. */
        keep() {
          cancelHide();
        },
        /* A short grace period lets the pointer cross the gap between the pill
           and the panel, whose left/right pager must be clickable. */
        hideSoon() {
          if (state.rect === null) return;
          cancelHide();
          hideTimer = window.setTimeout(() => {
            hideTimer = null;
            if (state.rect === null) return;
            state = { rect: null, page: 0 };
            publish();
          }, TIP_HIDE_DELAY_MS);
        },
        hide() {
          cancelHide();
          if (state.rect === null && state.page === 0) return;
          state = { rect: null, page: 0 };
          publish();
        },
        pageOlder() {
          setPage(state.page + 1);
        },
        pageNewer() {
          setPage(state.page - 1);
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
    }

    /* Compact bar label: 25m / 2h / 2h15m / <1m. */
    function formatBarValue(seconds) {
      const totalMinutes = Math.floor(seconds / 60);
      if (totalMinutes < 1) return '<1m';
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      if (hours === 0) return minutes + 'm';
      if (minutes === 0) return hours + 'h';
      return hours + 'h' + minutes + 'm';
    }

    /* Mirror today's counter and the settings into the Host's profile file so a
       changed Web port does not reset them. The browser keeps its localStorage
       copy; this sync merges on load and pushes debounced changes. */
    function createHostSync(store, settingsStore, taskWatchStore, tokenAlertStore) {
      let timer = null;
      let stopped = false;
      let inFlight = false;
      /* A state change that arrives while a POST is in flight must be sent
         once that request settles instead of being dropped. */
      let pending = false;
      /* The exact body of the last acknowledged Host write: a poll that adopts
         nothing new must not schedule an identical POST every minute. */
      let lastSentJson = null;

      function payload() {
        const settings = settingsStore.getSnapshot();
        return {
          ...store.exportState(),
          settings: {
            timerEnabled: settings.timerEnabled,
            limitMinutes: settings.limitMinutes,
            preIntervalMinutes: settings.preIntervalMinutes,
            tokenAlertEnabled: settings.tokenAlertEnabled,
            tokenAlertMillion: settings.tokenAlertMillion,
            taskWatchEnabled: settings.taskWatchEnabled,
            taskAutoStopEnabled: settings.taskAutoStopEnabled,
            taskWarnMinutes: settings.taskWarnMinutes,
            taskStopMinutes: settings.taskStopMinutes,
          },
          settingsChangedAt: settings.settingsChangedAt,
          tokenAlerts: tokenAlertStore.getAlerts(),
        };
      }

      function flush(keepalive) {
        if (stopped || typeof window.fetch !== 'function') return;
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        if (inFlight) {
          pending = true;
          return;
        }
        inFlight = true;
        const body = JSON.stringify(payload());
        window
          .fetch(STATE_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            keepalive: keepalive === true && body.length * 3 <= 60 * 1024,
          })
          .then((response) => {
            if (response?.ok) lastSentJson = body;
          })
          .catch(() => {})
          .finally(() => {
            inFlight = false;
            if (pending && !stopped) {
              pending = false;
              flush(true);
            }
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
            signal: window.AbortSignal?.timeout?.(5000),
          });
          if (!response.ok) return;
          const remote = await response.json();
          if (!remote || typeof remote !== 'object') return;
          if (stopped) return;
          /* The periodic poll only pulls counters so a tab whose settings have
             not been flushed yet does not revert the other tab's change. */
          if (adoptSettings !== false) settingsStore.adopt(remote.settings, remote.settingsChangedAt);
          store.adoptState(remote);
          tokenAlertStore.adopt(remote.tokenAlerts);
          /* Live watchdog state: the Host lists each running turn's start time. */
          taskWatchStore.adopt(remote.activeTasks);
          /* A poll that changed nothing would otherwise rewrite the same file
             every minute just because the page is open. */
          const unsynced = Object.entries(tokenAlertStore.getAlerts()).some(
            ([key, count]) => !Object.hasOwn(remote.tokenAlerts ?? {}, key) || remote.tokenAlerts[key] < count,
          );
          if (unsynced) flush(false);
          else if (JSON.stringify(payload()) !== lastSentJson) schedule();
        } catch (error) {
          /* Keep the localStorage copy when the Host route is unavailable. */
        } finally {
          if (!stopped) tokenAlertStore.finishLoading();
        }
      }

      return {
        start() {
          const disposeStore = store.subscribe(schedule);
          const disposeSettings = settingsStore.subscribe(schedule);
          const disposeAlerts = tokenAlertStore.subscribeLocal(() => flush(true));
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
            disposeAlerts();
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
        const settingsNoticeStore = createSettingsNoticeStore();
        const store = createStore(settingsStore);
        const tokenAlertStore = createTokenAlertStore();
        const taskWatchStore = createTaskWatchStore();
        const tipStore = createTipStore();
        const hostSync = createHostSync(store, settingsStore, taskWatchStore, tokenAlertStore);

        ctx.effect(
          () => locale.register(NS, { zh: ZH, en: EN }),
          PACKAGE + ': dictionaries',
        );

        ctx.effect(() => {
          /* A hot reload can re-apply this module before the previous effect is
             disposed; drop a stale tag so the CSS is not registered twice. */
          for (const stale of Array.from(
            document.querySelectorAll('style[data-plugin="' + PACKAGE + '"]'),
          )) {
            stale.remove();
          }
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
          React.useEffect(() => () => tipStore.hide(), []);
          if (!settings.timerEnabled) return null;

          const usedMinutes = Math.floor(snapshot.usedSec / 60);
          const duration = formatMinutes(usedMinutes, t);
          const limit = formatMinutes(snapshot.limitMinutes, t);
          const over = snapshot.usedSec >= snapshot.limitSec;
          const usedRatio =
            snapshot.limitSec > 0 ? snapshot.usedSec / snapshot.limitSec : 0
          const ratio = Math.min(1, usedRatio);
          /* Green below 80% of the limit, amber through 120%, red only past
             that — the limit itself is a soft line, not a hard stop. */
          const tone = usedRatio > 1.2 ? 'over' : usedRatio >= 0.8 ? 'warn' : 'ok';
          const circumference = 2 * Math.PI * 5.5;
          const label = over
            ? t('pill.over', { duration })
            : t('pill.today', { duration });
          const title = over
            ? t('pill.titleOver', { duration, limit })
            : t('pill.title', { duration, limit });

          return h(
            'div',
            {
              className: 'dhu-pill dhu-pill--' + tone,
              tabIndex: 0,
              'aria-label': title,
              'aria-describedby': 'dhu-history-tip',
              onMouseEnter: (event) => tipStore.show(event.currentTarget),
              onMouseLeave: () => tipStore.hideSoon(),
              onFocus: (event) => tipStore.show(event.currentTarget),
              onBlur: (event) => {
                const next = event && event.relatedTarget;
                const intoTip =
                  next && typeof next.closest === 'function' && next.closest('.dhu-tip');
                if (intoTip) tipStore.keep();
                else tipStore.hideSoon();
              },
              onKeyDown: (event) => {
                if (!event) return;
                if (event.key === 'ArrowLeft') {
                  if (typeof event.preventDefault === 'function') event.preventDefault();
                  tipStore.pageOlder();
                } else if (event.key === 'ArrowRight') {
                  if (typeof event.preventDefault === 'function') event.preventDefault();
                  tipStore.pageNewer();
                }
              },
            },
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

        function UsageHistoryTip() {
          const settings = useStoreSnapshot(settingsStore);
          const tip = useStoreSnapshot(tipStore);
          if (!settings.timerEnabled) return null;
          return tip.rect
            ? h(UsageHistoryTipPanel, { rect: tip.rect, page: tip.page })
            : null;
        }

        function UsageHistoryTipPanel({ rect, page }) {
          const snapshot = useStoreSnapshot(store);
          useLocaleRevision(locale);
          const t = locale.bind(NS);
          const today = todayKey();
          const allDays = [];
          let totalSec = 0;
          let maxSec = 0;
          for (let offset = HISTORY_CHART_DAYS - 1; offset >= 0; offset -= 1) {
            const key = shiftDayKey(today, -offset);
            const rawSec = key === today ? snapshot.usedSec : Number(snapshot.history?.[key]);
            const sec = Number.isFinite(rawSec) ? Math.min(Math.max(0, rawSec), 24 * 3600) : 0;
            allDays.push({ key, sec, isToday: key === today });
            totalSec += sec;
            if (sec > maxSec) maxSec = sec;
          }
          const pageIndex = Math.min(
            HISTORY_CHART_PAGES - 1,
            Math.max(0, Math.trunc(Number(page) || 0)),
          );
          const pageEnd = HISTORY_CHART_DAYS - pageIndex * HISTORY_PAGE_DAYS;
          const days = allDays.slice(pageEnd - HISTORY_PAGE_DAYS, pageEnd);
          /* Pages are numbered chronologically: page 1 is the oldest week,
             page 3 the newest (and the one shown when the card opens). */
          const pageNumber = HISTORY_CHART_PAGES - pageIndex;
          const scaleMax = Math.max(maxSec, 60);
          const limitSec =
            snapshot.limitSec > 0 ? snapshot.limitSec : settings.limitMinutes * 60;
          const width = 328;
          const heightGuess = 236;
          const margin = 12;
          const viewportWidth =
            typeof window !== 'undefined' && Number.isFinite(window.innerWidth)
              ? window.innerWidth
              : width + margin * 2;
          const viewportHeight =
            typeof window !== 'undefined' && Number.isFinite(window.innerHeight)
              ? window.innerHeight
              : 800;
          const left = Math.max(
            margin,
            Math.min(rect.left + rect.width / 2 - width / 2, viewportWidth - width - margin),
          );
          const below = rect.bottom + 10;
          const above = rect.top - heightGuess - 10;
          const top = below + heightGuess <= viewportHeight - margin ? below : Math.max(margin, above);

          return h(
            'div',
            {
              className: 'dhu-tip',
              id: 'dhu-history-tip',
              role: 'tooltip',
              style: { left: left + 'px', top: top + 'px', width: width + 'px' },
              onMouseEnter: () => tipStore.keep(),
              onMouseLeave: () => tipStore.hideSoon(),
              onFocus: () => tipStore.keep(),
              onBlur: (event) => {
                const next = event && event.relatedTarget;
                const root = event && event.currentTarget;
                if (next && root && typeof root.contains === 'function' && root.contains(next)) {
                  return;
                }
                tipStore.hideSoon();
              },
              onMouseDown: (event) => {
                /* Keep focus on the pill when a pager button is clicked. */
                if (event && typeof event.preventDefault === 'function') event.preventDefault();
              },
            },
            h(
              'div',
              { className: 'dhu-tip-head' },
              h('span', { className: 'dhu-tip-title' }, t('tip.local')),
              h(
                'span',
                { className: 'dhu-tip-total' },
                t('tip.total', { duration: formatMinutes(Math.floor(totalSec / 60), t) }),
              ),
            ),
            h(
              'div',
              {
                className: 'dhu-tip-chart',
                role: 'img',
                'aria-label': t('tip.chartAria', {
                  page: pageNumber,
                  pages: HISTORY_CHART_PAGES,
                }),
              },
              ...days.map((day) => {
                const [year, month, date] = day.key.split('-').map(Number);
                const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
                const barHeight =
                  day.sec > 0 ? Math.max(4, Math.round((day.sec / scaleMax) * 92)) : 2;
                /* Same traffic-light scale as the header ring: green below
                   80% of the daily limit, amber through 120%, red past it. */
                const dayRatio = limitSec > 0 ? day.sec / limitSec : 0;
                const tone =
                  day.sec <= 0 ? 'empty' : dayRatio > 1.2 ? 'over' : dayRatio >= 0.8 ? 'warn' : 'ok';
                return h(
                  'div',
                  {
                    key: day.key,
                    className:
                      'dhu-bar-col dhu-bar-col--' +
                      tone +
                      (day.isToday ? ' dhu-bar-col--today' : ''),
                  },
                  h(
                    'div',
                    { className: 'dhu-bar-value' },
                    day.sec > 0 ? formatBarValue(day.sec) : '',
                  ),
                  h(
                    'div',
                    { className: 'dhu-bar-track' },
                    h('div', { className: 'dhu-bar', style: { height: barHeight + 'px' } }),
                  ),
                  h(
                    'div',
                    { className: 'dhu-bar-day' },
                    day.isToday ? t('tip.today') : t('weekday.' + weekday),
                  ),
                  h('div', { className: 'dhu-bar-date' }, month + '/' + date),
                );
              }),
            ),
            h(
              'div',
              { className: 'dhu-tip-pager' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-page-btn',
                  'aria-label': t('tip.older'),
                  title: t('tip.older'),
                  disabled: pageIndex >= HISTORY_CHART_PAGES - 1,
                  onClick: () => tipStore.pageOlder(),
                },
                '‹',
              ),
              h(
                'span',
                { className: 'dhu-tip-page', 'aria-live': 'polite' },
                t('tip.scope') + ' · ' + t('tip.page', { page: pageNumber, pages: HISTORY_CHART_PAGES }),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-page-btn',
                  'aria-label': t('tip.newer'),
                  title: t('tip.newer'),
                  disabled: pageIndex <= 0,
                  onClick: () => tipStore.pageNewer(),
                },
                '›',
              ),
            ),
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

        function TokenIcon({ size }) {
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
            h('path', { d: 'M12 3.5 3.5 8l8.5 4.5L20.5 8 12 3.5Z' }),
            h('path', { d: 'M3.5 12l8.5 4.5 8.5-4.5' }),
            h('path', { d: 'M3.5 16l8.5 4.5 8.5-4.5' }),
          );
        }

        /* The nudge rides the composer's dock instead of shell.overlay: the dock
           is session-scoped (so it knows which session is heavy) and the fixed
           overlay is not. */
        function SessionTokenNotice({ sessionId, useProjection }) {
          const settings = useStoreSnapshot(settingsStore);
          const alerts = useStoreSnapshot(tokenAlertStore);
          useLocaleRevision(locale);
          /* Every dock supplies useProjection; an older host that does not
             keeps this nudge off rather than breaking the composer. */
          const usage =
            typeof useProjection === 'function' ? useProjection('tokenUsage') : undefined;
          if (!settings.tokenAlertEnabled || !alerts) return null;
          const total = tokenTotal(usage);
          const step = Math.max(1, settings.tokenAlertMillion) * TOKENS_PER_MILLION;
          const acknowledgedAt = Number(alerts[sessionId]) || 0;
          if (acknowledgedAt === TOKEN_ALERT_MUTED_AT || total <= 0 || total - acknowledgedAt < step) return null;
          const t = locale.bind(NS);
          return h(
            'div',
            {
              className: 'dhu-notice',
              role: 'alert',
              'aria-labelledby': 'dhu-token-title',
              'aria-describedby': 'dhu-token-body',
            },
            h('div', { className: 'dhu-card-badge' }, h(TokenIcon, { size: 17 })),
            h(
              'div',
              { className: 'dhu-notice-copy' },
              h('div', { className: 'dhu-card-title', id: 'dhu-token-title' }, t('token.title')),
              h(
                'div',
                { className: 'dhu-card-body', id: 'dhu-token-body' },
                t('token.body', { total: formatTokenTotal(total), step: formatTokenTotal(step) }),
              ),
            ),
            h(
              'div',
              { className: 'dhu-notice-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-btn dhu-btn--primary',
                  onClick: () => tokenAlertStore.acknowledge(sessionId, total),
                },
                t('token.ack'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-btn',
                  onClick: () => tokenAlertStore.mute(sessionId),
                },
                t('token.mute'),
              ),
            ),
          );
        }

        function ClockIcon({ size }) {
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
            h('circle', { cx: 12, cy: 12, r: 8.5 }),
            h('path', { d: 'M12 7.5V12l3 2' }),
          );
        }

        /* One turn that has been running long enough to be worth a banner. The
           Host owns the clock (start time and auto-stop), so this only reports
           what the Host already tracks. */
        function TaskWatchNotice({ sessionId }) {
          const settings = useStoreSnapshot(settingsStore);
          const watch = useStoreSnapshot(taskWatchStore);
          useLocaleRevision(locale);
          const [, setClock] = React.useState(0);
          const task =
            sessionId && Object.prototype.hasOwnProperty.call(watch.active, sessionId)
              ? watch.active[sessionId]
              : null;
          /* Count up between polls; the Host only wakes me every minute. */
          React.useEffect(() => {
            if (!task) return undefined;
            const timer = window.setInterval(() => setClock(Date.now()), TASK_WATCH_TICK_MS);
            return () => window.clearInterval(timer);
          }, [task]);
          if (!settings.taskWatchEnabled || !task) return null;
          const startedAt = Number(task.startedAt) || 0;
          const acknowledgedAt = Object.prototype.hasOwnProperty.call(
            watch.acknowledged,
            sessionId,
          )
            ? watch.acknowledged[sessionId]
            : undefined;
          if (!startedAt || acknowledgedAt === startedAt) return null;
          const warnMinutes = Number(task.warnMinutes) || settings.taskWarnMinutes;
          const stopMinutes = Number(task.stopMinutes) || settings.taskStopMinutes;
          const autoStopEnabled = settings.taskAutoStopEnabled === true;
          const elapsedSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
          const elapsedMinutes = Math.floor(elapsedSec / 60);
          if (elapsedMinutes < warnMinutes) return null;
          const remainingMinutes = Math.max(1, Math.ceil((stopMinutes * 60 - elapsedSec) / 60));
          const t = locale.bind(NS);
          return h(
            'div',
            {
              className: 'dhu-notice',
              role: 'alert',
              'aria-labelledby': 'dhu-task-title',
              'aria-describedby': 'dhu-task-body',
            },
            h('div', { className: 'dhu-card-badge' }, h(ClockIcon, { size: 17 })),
            h(
              'div',
              { className: 'dhu-notice-copy' },
              h('div', { className: 'dhu-card-title', id: 'dhu-task-title' }, t('task.title')),
              h(
                'div',
                { className: 'dhu-card-body', id: 'dhu-task-body' },
                autoStopEnabled
                  ? t('task.body', {
                      elapsed: formatMinutes(elapsedMinutes, t),
                      stop: formatMinutes(stopMinutes, t),
                      remain: formatMinutes(remainingMinutes, t),
                    })
                  : t('task.bodyNoAutoStop', {
                      elapsed: formatMinutes(elapsedMinutes, t),
                    }),
              ),
            ),
            h(
              'div',
              { className: 'dhu-notice-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dhu-btn',
                  onClick: () => taskWatchStore.acknowledge(sessionId, startedAt),
                },
                t('task.ack'),
              ),
            ),
          );
        }

        function settingsToggleRow({ title, hint, checked, onChange }) {
          return h(
            'div',
            { className: 'dhu-setting-row' },
            h(
              'div',
              { className: 'dhu-setting-copy' },
              h('div', { className: 'dhu-setting-title' }, title),
              h('div', { className: 'dhu-setting-hint' }, hint),
            ),
            h(
              'label',
              { className: 'dhu-switch' },
              h('input', {
                type: 'checkbox',
                className: 'dhu-check',
                role: 'switch',
                checked,
                'aria-label': title,
                onChange: (event) => onChange(event.target.checked),
              }),
              h('span', { className: 'dhu-switch-track', 'aria-hidden': true }),
            ),
          );
        }

        function settingsNumberRow({
          title,
          hint,
          value,
          min,
          max,
          step,
          unit,
          onDraft,
          onCommit,
        }) {
          return h(
            'div',
            { className: 'dhu-setting-row' },
            h(
              'div',
              { className: 'dhu-setting-copy' },
              h('div', { className: 'dhu-setting-title' }, title),
              h('div', { className: 'dhu-setting-hint' }, hint),
            ),
            h(
              'div',
              { className: 'dhu-limit' },
              h('input', {
                type: 'number',
                className: 'dhu-number',
                min,
                max,
                step,
                value,
                'aria-label': title,
                onChange: (event) => onDraft(event.target.value),
                onBlur: (event) => onCommit(event.target.value),
                /* Wheel gestures belong to the settings page, not to a focused number input.
                   Blur before the native spin runs so scrolling cannot change the draft. */
                onWheel: (event) => {
                  event.currentTarget.blur();
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    onCommit(event.currentTarget.value);
                  }
                },
              }),
              h('span', { className: 'dhu-unit' }, unit),
            ),
          );
        }

        function SettingsPage() {
          useLocaleRevision(locale);
          const settings = useStoreSnapshot(settingsStore);
          const saved = useStoreSnapshot(settingsNoticeStore);
          const snapshot = useStoreSnapshot(store);
          const t = locale.bind(NS);
          const [draft, setDraft] = React.useState(() => String(settings.limitMinutes));
          const [draftPre, setDraftPre] = React.useState(() => String(settings.preIntervalMinutes));
          const [draftToken, setDraftToken] = React.useState(() => String(settings.tokenAlertMillion));
          const [draftTaskWarn, setDraftTaskWarn] = React.useState(() =>
            String(settings.taskWarnMinutes),
          );
          const [draftTaskStop, setDraftTaskStop] = React.useState(() =>
            String(settings.taskStopMinutes),
          );

          React.useEffect(() => {
            setDraft(String(settings.limitMinutes));
          }, [settings.limitMinutes]);

          React.useEffect(() => {
            setDraftPre(String(settings.preIntervalMinutes));
          }, [settings.preIntervalMinutes]);

          React.useEffect(() => {
            setDraftToken(String(settings.tokenAlertMillion));
          }, [settings.tokenAlertMillion]);

          React.useEffect(() => {
            setDraftTaskWarn(String(settings.taskWarnMinutes));
          }, [settings.taskWarnMinutes]);

          React.useEffect(() => {
            setDraftTaskStop(String(settings.taskStopMinutes));
          }, [settings.taskStopMinutes]);

          const applySetting = (patch) => {
            if (settingsStore.set(patch)) settingsNoticeStore.show();
          };

          const commitLimit = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraft(String(settings.limitMinutes));
              return;
            }
            const limit = clampLimit(value);
            setDraft(String(limit));
            applySetting({ limitMinutes: limit });
          };

          const commitPre = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraftPre(String(settings.preIntervalMinutes));
              return;
            }
            const pre = clampPreInterval(value);
            setDraftPre(String(pre));
            applySetting({ preIntervalMinutes: pre });
          };

          const commitToken = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraftToken(String(settings.tokenAlertMillion));
              return;
            }
            const million = clampTokenMillion(value);
            setDraftToken(String(million));
            applySetting({ tokenAlertMillion: million });
          };

          const commitTaskWarn = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraftTaskWarn(String(settings.taskWarnMinutes));
              return;
            }
            const warn = clampTaskWarn(value);
            setDraftTaskWarn(String(warn));
            applySetting({ taskWarnMinutes: warn });
          };

          const commitTaskStop = (raw) => {
            const value = Number(raw);
            if (!Number.isFinite(value)) {
              setDraftTaskStop(String(settings.taskStopMinutes));
              return;
            }
            const stop = clampTaskStop(value, settings.taskWarnMinutes);
            setDraftTaskStop(String(stop));
            applySetting({ taskStopMinutes: stop });
          };

          const usedMinutes = Math.floor(snapshot.usedSec / 60);

          return h(
            'div',
            { className: 'dhu-settings' },
            h(
              'div',
              { className: 'dhu-settings-hero' },
              h(
                'div',
                { className: 'dhu-settings-desc' },
                t('settings.today', { duration: formatMinutes(usedMinutes, t) }),
              ),
            ),
            h(
              'section',
              { className: 'dhu-settings-group' },
              h('div', { className: 'dhu-settings-group-title' }, t('settings.groupDaily')),
              h(
                'div',
                { className: 'dhu-settings-card' },
                settingsToggleRow({
                  title: t('settings.timerTitle'),
                  hint: t('settings.timerHint'),
                  checked: settings.timerEnabled,
                  onChange: (checked) => applySetting({ timerEnabled: checked }),
                }),
                settingsNumberRow({
                  title: t('settings.limitTitle'),
                  hint: t('settings.limitHint'),
                  value: draft,
                  min: LIMIT_MIN_MINUTES,
                  max: LIMIT_MAX_MINUTES,
                  step: 5,
                  unit: t('settings.minutes'),
                  onDraft: setDraft,
                  onCommit: commitLimit,
                }),
                settingsNumberRow({
                  title: t('settings.preIntervalTitle'),
                  hint: t('settings.preIntervalHint'),
                  value: draftPre,
                  min: PRE_INTERVAL_MIN_MINUTES,
                  max: PRE_INTERVAL_MAX_MINUTES,
                  step: 5,
                  unit: t('settings.minutes'),
                  onDraft: setDraftPre,
                  onCommit: commitPre,
                }),
              ),
            ),
            h(
              'section',
              { className: 'dhu-settings-group' },
              h('div', { className: 'dhu-settings-group-title' }, t('settings.groupToken')),
              h(
                'div',
                { className: 'dhu-settings-card' },
                settingsToggleRow({
                  title: t('settings.tokenTitle'),
                  hint: t('settings.tokenHint'),
                  checked: settings.tokenAlertEnabled,
                  onChange: (checked) => applySetting({ tokenAlertEnabled: checked }),
                }),
                settingsNumberRow({
                  title: t('settings.tokenThresholdTitle'),
                  hint: t('settings.tokenThresholdHint'),
                  value: draftToken,
                  min: TOKEN_ALERT_MIN_MILLION,
                  max: TOKEN_ALERT_MAX_MILLION,
                  step: 10,
                  unit: t('settings.million'),
                  onDraft: setDraftToken,
                  onCommit: commitToken,
                }),
              ),
            ),
            h(
              'section',
              { className: 'dhu-settings-group' },
              h('div', { className: 'dhu-settings-group-title' }, t('settings.groupTask')),
              h(
                'div',
                { className: 'dhu-settings-card' },
                settingsToggleRow({
                  title: t('settings.taskTitle'),
                  hint: t('settings.taskHint'),
                  checked: settings.taskWatchEnabled,
                  onChange: (checked) => applySetting({ taskWatchEnabled: checked }),
                }),
                settingsNumberRow({
                  title: t('settings.taskWarnTitle'),
                  hint: t('settings.taskWarnHint'),
                  value: draftTaskWarn,
                  min: TASK_WARN_MIN_MINUTES,
                  max: TASK_WARN_MAX_MINUTES,
                  step: 5,
                  unit: t('settings.minutes'),
                  onDraft: setDraftTaskWarn,
                  onCommit: commitTaskWarn,
                }),
                settingsToggleRow({
                  title: t('settings.taskAutoStopTitle'),
                  hint: t('settings.taskAutoStopHint'),
                  checked: settings.taskAutoStopEnabled,
                  onChange: (checked) => applySetting({ taskAutoStopEnabled: checked }),
                }),
                settingsNumberRow({
                  title: t('settings.taskStopTitle'),
                  hint: t('settings.taskStopHint'),
                  value: draftTaskStop,
                  min: TASK_STOP_MIN_MINUTES,
                  max: TASK_STOP_MAX_MINUTES,
                  step: 5,
                  unit: t('settings.minutes'),
                  onDraft: setDraftTaskStop,
                  onCommit: commitTaskStop,
                }),
              ),
            ),
            h(
              'div',
              {
                className:
                  'dhu-settings-toast' + (saved.visible ? ' dhu-settings-toast--visible' : ''),
                role: 'status',
                'aria-live': 'polite',
              },
              saved.visible ? t('settings.saved') : '',
            ),
          );
        }

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'health-usage', order: 20 },
            UsagePill,
          ),
        );

        /* The per-session token nudge sits above the composer, which is the only
           session-scoped surface wide enough for a short explanation. */
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            { name: 'conversation.input.dock', id: 'token-usage', order: 5 },
            SessionTokenNotice,
          ),
        );

        /* The long-turn banner rides the same dock: it is about the turn that
           this session is running right now. */
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            { name: 'conversation.input.dock', id: 'task-watch', order: 6 },
            TaskWatchNotice,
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
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'health-usage-history-tip', order: 61 },
            UsageHistoryTip,
          ),
        );
      },
    };
  },
});
