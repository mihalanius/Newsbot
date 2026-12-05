'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const calendar = require('./calendar');
const details = require('./details');
const format = require('./format');
const match = require('./match');
const resultsHelper = require('./results');
const store = require('./store');
const telegram = require('./telegram');
const util = require('./util');
const bot = require('./bot');

const START_MS = Date.now();
const TICK_MS = 30 * 1000;
const RESULT_WINDOW_MS = 2 * 60 * 60 * 1000;
const WATCHDOG_COOLDOWN_MS = 60 * 60 * 1000;

let settings = config.loadSettings();
let runtime = config.getRuntime();
let state = store.load(config.STATE_FILE);

let tickRunning = false;
let lastTickAt = 0;
let lastTickError = '';
let feedFailures = 0;
let lastFeedAt = 0;
let lastFeedCount = 0;
let lastDryLog = {};
let lastWeeklyEmptyLog = 0;
let lastDetailsWarnAt = 0;

function log() {
  const args = Array.prototype.slice.call(arguments);
  args.unshift(new Date().toISOString());
  console.log.apply(console, args);
}

function saveState() {
  try {
    store.save(config.STATE_FILE, state);
  } catch (e) {
    log('ERROR сохранение state:', e.message);
  }
}

function reload() {
  settings = config.loadSettings();
  runtime = config.getRuntime();
}

function inQuiet(ms) {
  if (!settings.quietHours) return false;
  const hours = util.mskParts(ms).hours;
  const from = settings.quietHours[0];
  const to = settings.quietHours[1];
  if (from === to) return false;
  if (from < to) return hours >= from && hours < to;
  return hours >= from || hours < to;
}

function dryLogThrottled(kind, text) {
  const now = Date.now();
  if (lastDryLog[kind] && now - lastDryLog[kind] < 5 * 60 * 1000) return;
  lastDryLog[kind] = now;
  log('DRY-RUN [' + kind + '] ' + text.slice(0, 500).replace(/\n/g, ' | '));
}

// Отправка с учётом dry-run и разбивки длинных сообщений.
// Возвращает { ok, dryRun, text }.
async function sendText(text, meta) {
  const kind = (meta && meta.kind) || 'message';
  if (!text) return { ok: false, dryRun: runtime.dryRun, text: '' };
  if (runtime.dryRun) {
    dryLogThrottled(kind, text);
    return { ok: true, dryRun: true, text: text };
  }
  const parts = format.splitMessage(text);
  for (let i = 0; i < parts.length; i++) {
    await telegram.sendMessage(parts[i], { token: runtime.token, chatId: runtime.chatId });
  }
  return { ok: true, dryRun: false, text: text, parts: parts.length };
}

function findActual(ev, actuals) {
  if (!actuals) return null;
  const exact = actuals.byKey[ev.key];
  if (exact) return exact;
  const best = match.findBest(ev, actuals.list);
  return best ? best.item : null;
}

async function checkDigest(events, now) {
  if (state.digestSent) return;

  const hm = settings.digestTime.split(':');
  const digestMinutes = Number(hm[0]) * 60 + Number(hm[1]);
  const nowMinutes = util.mskParts(now).minutesOfDay;
  if (nowMinutes < digestMinutes) return;

  const late = nowMinutes - digestMinutes;
  if (late > (settings.digestCatchUpHours || 0) * 60) {
    state.digestSent = true;
    saveState();
    log('Дайджест пропущен: окно ' + settings.digestCatchUpHours + ' ч истекло');
    return;
  }

  let text = format.formatDigest(events, now, settings);
  if (!text) text = format.formatHolidayDigest(events, now, settings);
  if (!text) {
    state.digestSent = true;
    saveState();
    log('Дайджест: на сегодня нет событий по фильтру');
    return;
  }

  if (runtime.dryRun) {
    await sendText(text, { kind: 'digest' });
    return;
  }

  try {
    const sent = await sendText(text, { kind: 'digest' });
    if (sent.ok) {
      state.digestSent = true;
      saveState();
      log('Дайджест отправлен');
    }
  } catch (e) {
    lastTickError = e.message;
    log('ERROR дайджест:', e.message);
  }
}

async function checkWeeklyDigest(events, now) {
  if (!settings.weeklyDigestEnabled) return;

  const p = util.mskParts(now);
  if (p.dayOfWeek !== 1) return; // понедельник

  const hm = settings.weeklyDigestTime.split(':');
  const target = Number(hm[0]) * 60 + Number(hm[1]);
  if (p.minutesOfDay < target) return;

  const weekStart = util.mskWeekStartMs(now);
  const weekKey = util.mskDateStr(weekStart);

  if (state.weeklyDigestWeek !== weekKey) {
    state.weeklyDigestWeek = weekKey;
    state.weeklyDigestSent = false;
    saveState();
  }
  if (state.weeklyDigestSent) return;

  if (p.minutesOfDay - target > (settings.weeklyDigestCatchUpHours || 0) * 60) {
    state.weeklyDigestSent = true;
    saveState();
    log('Недельный дайджест пропущен: окно ' + settings.weeklyDigestCatchUpHours + ' ч истекло');
    return;
  }

  const text = format.formatWeeklyDigest(events, now, settings);
  if (!text) {
    const nowMs = Date.now();
    if (!lastWeeklyEmptyLog || nowMs - lastWeeklyEmptyLog > 5 * 60 * 1000) {
      lastWeeklyEmptyLog = nowMs;
      log('Недельный дайджест: в фиде пока нет событий недели, повторю позже');
    }
    return;
  }

  if (runtime.dryRun) {
    await sendText(text, { kind: 'weekly' });
    return;
  }

  try {
    const sent = await sendText(text, { kind: 'weekly' });
    if (sent.ok) {
      state.weeklyDigestSent = true;
      saveState();
      log('Недельный дайджест отправлен');
    }
  } catch (e) {
    lastTickError = e.message;
    log('ERROR недельный дайджест:', e.message);
  }
}

async function checkReminders(events, now) {
  const allowed = format.filterAllowed(events, settings);
  const horizon = (Number(settings.reminderMinutes) || 15) * 60 * 1000;
  const groups = {};

  for (let i = 0; i < allowed.length; i++) {
    const ev = allowed[i];
    if (store.isMarked(state, 'reminded', ev.key)) continue;
    const delta = ev.ms - now;
    if (delta <= 0 || delta > horizon) continue;

    if (inQuiet(now)) {
      if (!runtime.dryRun) store.mark(state, 'reminded', ev.key, now);
      log('Тихие часы: напоминание не отправлено (' + ev.title + ')');
      continue;
    }

    const bucket = Math.floor(ev.ms / 60000);
    if (!groups[bucket]) groups[bucket] = [];
    groups[bucket].push(ev);
  }

  const buckets = Object.keys(groups);
  for (let i = 0; i < buckets.length; i++) {
    const list = groups[buckets[i]];
    const text = format.formatReminder(list, settings);
    if (!text) continue;
    if (runtime.dryRun) {
      await sendText(text, { kind: 'reminder' });
      continue;
    }
    try {
      const sent = await sendText(text, { kind: 'reminder' });
      if (sent.ok) {
        for (let j = 0; j < list.length; j++) store.mark(state, 'reminded', list[j].key, now);
        saveState();
        log('Напоминание отправлено: ' + list.map(function (e) { return e.title; }).join(', '));
      }
    } catch (e) {
      lastTickError = e.message;
      log('ERROR напоминание:', e.message);
    }
  }
}

async function checkResults(events, now) {
  if (!settings.sendResults) return;

  const allowed = format.filterAllowed(events, settings);
  const pending = [];
  const old = [];

  for (let i = 0; i < allowed.length; i++) {
    const ev = allowed[i];
    if (store.isMarked(state, 'reported', ev.key)) continue;
    const age = now - ev.ms;
    if (age <= 0) continue;
    if (age > RESULT_WINDOW_MS) old.push(ev);
    else pending.push(ev);
  }

  // События старше 2 часов закрываем (по настройке — сообщением «факт не опубликован»).
  if (old.length) {
    if (!runtime.dryRun) {
      old.forEach(function (ev) {
        store.mark(state, 'reported', ev.key, now);
      });
      saveState();
    }
    if (settings.sendMissingActual && !inQuiet(now)) {
      try {
        const text = format.formatMissing(old);
        if (text) await sendText(text, { kind: 'missing' });
      } catch (e) {
        lastTickError = e.message;
        log('ERROR нет факта:', e.message);
      }
    }
  }

  if (!pending.length) return;

  // Группируем по минуте релиза; отправляем через 5 минут после неё.
  const ready = resultsHelper.groupReady(pending, now, resultsHelper.RESULT_DELAY_MS);
  if (!ready.length) return;

  const dates = {};
  ready.forEach(function (group) {
    group.events.forEach(function (ev) {
      dates[util.mskDateStr(ev.ms)] = true;
    });
  });

  const actualsByDate = {};
  const dateList = Object.keys(dates);
  for (let i = 0; i < dateList.length; i++) {
    const dateStr = dateList[i];
    try {
      actualsByDate[dateStr] = await details.getActuals(dateStr);
    } catch (e) {
      lastTickError = e.message;
      if (!lastDetailsWarnAt || now - lastDetailsWarnAt > 5 * 60 * 1000) {
        lastDetailsWarnAt = now;
        log('WARN факты ' + dateStr + ':', e.message);
      }
    }
  }

  for (let i = 0; i < ready.length; i++) {
    const group = ready[i];
    const dateStr = util.mskDateStr(group.events[0].ms);
    const actuals = actualsByDate[dateStr];
    if (!actuals) continue;

    const enriched = [];
    for (let j = 0; j < group.events.length; j++) {
      const ev = group.events[j];
      const a = findActual(ev, actuals);
      if (a && a.actual) {
        enriched.push(
          Object.assign({}, ev, {
            actual: a.actual,
            previous: ev.previous || a.previous,
            forecast: ev.forecast || a.forecast,
            betterWorse: a.betterWorse
          })
        );
      }
    }
    if (!enriched.length) continue;

    const complete = enriched.length === group.events.length;
    const gracePassed =
      now >=
      group.minute * 60000 + resultsHelper.RESULT_DELAY_MS + resultsHelper.RESULT_GRACE_MS;
    if (!complete && !gracePassed) continue;

    const releaseTime = util.mskParts(group.minute * 60000).timeStr;

    if (inQuiet(now)) {
      if (!runtime.dryRun) {
        group.events.forEach(function (ev) {
          store.mark(state, 'reported', ev.key, now);
        });
        saveState();
      }
      log('Тихие часы: результаты не отправлены (' + group.events.length + ')');
      continue;
    }

    const text = format.formatResults(enriched, { releaseTime: releaseTime });
    if (runtime.dryRun) {
      await sendText(text, { kind: 'results' });
      continue;
    }

    try {
      const sent = await sendText(text, { kind: 'results' });
      if (sent.ok) {
        // Помечаем все события релиза, чтобы не присылать второе сообщение с опоздавшими фактами.
        group.events.forEach(function (ev) {
          store.mark(state, 'reported', ev.key, now);
        });
        saveState();
        log(
          'Результаты на ' +
            releaseTime +
            ' отправлены: ' +
            enriched.length +
            (complete ? '' : ' (без факта: ' + (group.events.length - enriched.length) + ')')
        );
      }
    } catch (e) {
      lastTickError = e.message;
      log('ERROR результаты:', e.message);
    }
  }
}

async function maybeWatchdog(now) {
  if (feedFailures < 3) return;
  if (now - state.watchdogSentAt < WATCHDOG_COOLDOWN_MS) return;
  const text =
    '⚠️ News Bot: ' +
    feedFailures +
    ' сбоев подряд при получении календаря Forex Factory.\n' +
    (lastTickError || '');
  if (runtime.dryRun) {
    await sendText(text, { kind: 'watchdog' });
    return;
  }
  try {
    const sent = await sendText(text, { kind: 'watchdog' });
    if (sent.ok) {
      state.watchdogSentAt = now;
      saveState();
    }
  } catch (e) {
    log('ERROR watchdog:', e.message);
  }
}

async function tick() {
  if (tickRunning) return;
  tickRunning = true;
  try {
    reload();
    const now = Date.now();
    const day = util.mskDateStr(now);

    if (state.digestDay !== day) {
      state.digestDay = day;
      state.digestSent = false;
      saveState();
    }

    const feed = await calendar.getEvents();
    lastFeedAt = feed.fetchedAt || lastFeedAt;
    lastFeedCount = feed.events.length;
    if (feed.error) {
      if (feed.attempted) {
        feedFailures++;
        lastTickError = feed.error;
        log('WARN календарь:', feed.error);
      }
    } else {
      feedFailures = 0;
      lastTickError = '';
    }

    if (feed.events.length) {
      await checkDigest(feed.events, now);
      await checkWeeklyDigest(feed.events, now);
      await checkReminders(feed.events, now);
      if (settings.sendResults) await checkResults(feed.events, now);
    }

    await maybeWatchdog(now);
  } catch (e) {
    lastTickError = e && e.message ? e.message : String(e);
    log('ERROR tick:', lastTickError);
  } finally {
    tickRunning = false;
    lastTickAt = Date.now();
    saveState();
  }
}

// ─────────────────────────── HTTP ───────────────────────────

function json(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Тело запроса слишком большое'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (err) {
      reject(err);
    });
  });
}

function serveIndex(res) {
  const file = path.join(config.ROOT, 'public', 'index.html');
  fs.readFile(file, 'utf8', function (err, html) {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Не найден public/index.html: ' + err.message);
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(html);
  });
}

function countsToday() {
  const start = util.mskDayStartMs(Date.now());
  function count(map) {
    let n = 0;
    Object.keys(map).forEach(function (key) {
      if (Number(map[key]) >= start) n++;
    });
    return n;
  }
  return {
    reminders: count(state.reminded),
    results: count(state.reported)
  };
}

function buildStatus() {
  const now = Date.now();
  return {
    ok: true,
    nowMsk: util.formatDateRu(now) + ' ' + util.mskParts(now).timeStr,
    uptimeSec: Math.round((now - START_MS) / 1000),
    lastTickAt: lastTickAt || null,
    lastTickError: lastTickError || '',
    dryRun: runtime.dryRun,
    channelConfigured: !!(runtime.token && runtime.chatId),
    feed: {
      events: lastFeedCount,
      fetchedAt: lastFeedAt || null,
      error: feedFailures ? lastTickError : ''
    },
    settings: settings,
    state: {
      digestDay: state.digestDay,
      digestSent: state.digestSent,
      weeklyDigestWeek: state.weeklyDigestWeek,
      weeklyDigestSent: state.weeklyDigestSent,
      remindersToday: countsToday().reminders,
      resultsToday: countsToday().results
    }
  };
}

async function pretendDigest() {
  const feed = await calendar.getEvents({ force: true });
  if (!feed.events.length) throw new Error('Календарь пуст: ' + (feed.error || 'нет событий'));
  let text = format.formatDigest(feed.events, Date.now(), settings);
  if (!text) text = format.formatHolidayDigest(feed.events, Date.now(), settings);
  if (!text) throw new Error('На сегодня нет событий по текущему фильтру');
  const sent = await sendText(text, { kind: 'pretend-digest' });
  return { ok: true, dryRun: sent.dryRun, text: text };
}

async function pretendReminder() {
  const feed = await calendar.getEvents({ force: true });
  if (!feed.events.length) throw new Error('Календарь пуст: ' + (feed.error || 'нет событий'));
  const now = Date.now();
  const allowed = format.filterAllowed(feed.events, settings).filter(function (ev) {
    return ev.ms > now && ev.ms - now <= 24 * 60 * 60 * 1000;
  });
  const ev = allowed[0];
  if (!ev) throw new Error('В ближайшие 24 часа нет событий по фильтру');
  const text = format.formatReminder([ev], settings);
  const sent = await sendText(text, { kind: 'pretend-reminder' });
  return { ok: true, dryRun: sent.dryRun, text: text, event: ev.title };
}

async function pretendResults() {
  const feed = await calendar.getEvents({ force: true });
  const now = Date.now();
  const allowed = format.filterAllowed(feed.events, settings).filter(function (ev) {
    return ev.ms < now && now - ev.ms <= 24 * 60 * 60 * 1000;
  });
  if (!allowed.length) throw new Error('Нет прошедших событий за сутки по фильтру');

  const byDate = {};
  allowed.forEach(function (ev) {
    const d = util.mskDateStr(ev.ms);
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push(ev);
  });

  const found = [];
  const dates = Object.keys(byDate);
  for (let i = 0; i < dates.length; i++) {
    let actuals;
    try {
      actuals = await details.getActuals(dates[i]);
    } catch (e) {
      continue;
    }
    const list = byDate[dates[i]];
    for (let j = 0; j < list.length; j++) {
      const a = findActual(list[j], actuals);
      if (a && a.actual) {
        found.push(
          Object.assign({}, list[j], {
            actual: a.actual,
            previous: list[j].previous || a.previous,
            forecast: list[j].forecast || a.forecast,
            betterWorse: a.betterWorse
          })
        );
      }
    }
  }

  if (!found.length) throw new Error('Факты ещё не опубликованы (или не удалось получить HTML)');
  const text = format.formatResults(found.slice(0, 5));
  const sent = await sendText(text, { kind: 'pretend-results' });
  return { ok: true, dryRun: sent.dryRun, text: text, events: found.length };
}

async function pretendWeekly() {
  const feed = await calendar.getEvents({ force: true });
  if (!feed.events.length) throw new Error('Календарь пуст: ' + (feed.error || 'нет событий'));
  const text = format.formatWeeklyDigest(feed.events, Date.now(), settings);
  if (!text) throw new Error('На текущую неделю нет событий по фильтру');
  const sent = await sendText(text, { kind: 'pretend-weekly' });
  return { ok: true, dryRun: sent.dryRun, text: text };
}

async function handle(req, res) {
  const parsed = require('url').parse(req.url, true);
  const pathname = parsed.pathname;

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    serveIndex(res);
    return;
  }
  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === '/api/status' && req.method === 'GET') {
    json(res, 200, buildStatus());
    return;
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    json(res, 200, {
      ok: true,
      settings: settings,
      meta: {
        dryRun: runtime.dryRun,
        channelConfigured: !!(runtime.token && runtime.chatId),
        allowedImpacts: config.ALLOWED_IMPACTS,
        allowedCurrencies: config.ALLOWED_CURRENCIES
      }
    });
    return;
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    try {
      const raw = await readBody(req, 100 * 1024);
      const body = JSON.parse(raw || '{}');
      settings = config.saveSettings(body);
      json(res, 200, { ok: true, settings: settings });
    } catch (e) {
      json(res, 400, { ok: false, error: e.message });
    }
    return;
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    state = store.emptyState();
    saveState();
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && pathname.indexOf('/api/pretend/') === 0) {
    const kind = pathname.slice('/api/pretend/'.length);
    try {
      let result;
      if (kind === 'digest') result = await pretendDigest();
      else if (kind === 'weekly') result = await pretendWeekly();
      else if (kind === 'reminder') result = await pretendReminder();
      else if (kind === 'results') result = await pretendResults();
      else {
        json(res, 404, { ok: false, error: 'Неизвестный тест: ' + kind });
        return;
      }
      json(res, 200, result);
    } catch (e) {
      json(res, 500, { ok: false, error: e.message });
    }
    return;
  }

  json(res, 404, { ok: false, error: 'Не найдено' });
}

function startServer() {
  const server = http.createServer(function (req, res) {
    handle(req, res).catch(function (e) {
      json(res, 500, { ok: false, error: e.message });
    });
  });

  server.on('error', function (e) {
    if (e.code === 'EADDRINUSE') {
      log('ERROR порт ' + runtime.port + ' занят — остановка');
      process.exit(1);
    }
    log('ERROR HTTP:', e.message);
  });

  server.listen(runtime.port, function () {
    log('HTTP-сервер: http://0.0.0.0:' + runtime.port + '/ (настройки и ручные тесты)');
  });
  return server;
}

function main() {
  log('News Bot запускается. dryRun=' + runtime.dryRun + ', порт=' + runtime.port);
  startServer();
  tick();
  setInterval(tick, TICK_MS);
  bot.start(runtime);

  process.on('SIGINT', function () {
    saveState();
    log('Остановка (SIGINT)');
    process.exit(0);
  });
  process.on('SIGTERM', function () {
    saveState();
    log('Остановка (SIGTERM)');
    process.exit(0);
  });
}

main();

module.exports = {
  tick: tick,
  buildStatus: buildStatus
};
