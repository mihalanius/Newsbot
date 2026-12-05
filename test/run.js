'use strict';

// Автотесты без внешних зависимостей: node test/run.js
// Покрывают парсинг, форматы сообщений, состояние и настройки.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const util = require('../src/util');
const tr = require('../src/translate');
const calendar = require('../src/calendar');
const details = require('../src/details');
const format = require('../src/format');
const store = require('../src/store');
const config = require('../src/config');
const match = require('../src/match');
const bot = require('../src/bot');
const results = require('../src/results');

let tests = 0;
const asyncChecks = [];

function check(name, fn) {
  tests++;
  try {
    fn();
  } catch (e) {
    console.error('FAIL: ' + name);
    throw e;
  }
}

function checkAsync(name, fn) {
  tests++;
  asyncChecks.push({ name: name, fn: fn });
}

const MSK_16_30_WED = 1795613400000; // 2026-11-25 16:30 МСК
const MSK_09_00_MON = 1795413600000; // 2026-11-23 09:00 МСК
const settings = config.normalizeSettings({}, config.DEFAULTS);

function feedEvents() {
  const json = JSON.stringify([
    { title: 'Flash Services PMI', country: 'EUR', date: '2026-11-23T04:00:00-05:00', impact: 'Medium', forecast: '51.8', previous: '51.7' },
    { title: 'Bank Holiday', country: 'USD', date: '2026-11-26T08:00:00-05:00', impact: 'Holiday', forecast: '', previous: '' },
    { title: 'CPI m/m', country: 'USD', date: '2026-11-25T08:30:00-05:00', impact: 'High', forecast: '0.3%', previous: '0.4%' },
    { title: 'Retail Sales m/m', country: 'EUR', date: '2026-11-25T08:30:00-05:00', impact: 'Medium', forecast: '0.4%', previous: '0.8%' },
    { title: 'FOMC Member Speaks', country: 'USD', date: '2026-11-25T09:25:00-05:00', impact: 'Low', forecast: '', previous: '' },
    { title: 'German Prelim CPI m/m', country: 'EUR', date: '2026-11-27T03:30:00-05:00', impact: 'Medium', forecast: '0.2%', previous: '0.1%' }
  ]);
  return calendar.parseFeed(json);
}

const events = feedEvents();

// ── util ──────────────────────────────────────────────────────────────────
check('mskParts: 13:30 UTC = 16:30 МСК, среда', function () {
  const p = util.mskParts(MSK_16_30_WED);
  assert.strictEqual(p.dateStr, '2026-11-25');
  assert.strictEqual(p.timeStr, '16:30');
  assert.strictEqual(util.weekdayRu(MSK_16_30_WED), 'Среда');
});

check('mskWeekStartMs: понедельник 00:00 МСК', function () {
  const start = util.mskWeekStartMs(MSK_16_30_WED);
  const p = util.mskParts(start);
  assert.strictEqual(p.dateStr, '2026-11-23');
  assert.strictEqual(p.timeStr, '00:00');
  assert.strictEqual(p.dayOfWeek, 1);
});

check('hashKey стабилен', function () {
  const a = util.hashKey('USD', 'CPI m/m', MSK_16_30_WED);
  const b = util.hashKey('USD', 'CPI m/m', MSK_16_30_WED);
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, util.hashKey('USD', 'CPI m/m', MSK_16_30_WED + 60000));
});

check('parseValue', function () {
  assert.strictEqual(util.parseValue('0.5%'), 0.5);
  assert.strictEqual(util.parseValue('201K'), 201000);
  assert.strictEqual(util.parseValue('-135.9B'), -135.9e9);
  assert.strictEqual(util.parseValue('1.34|2.6'), null);
  assert.strictEqual(util.parseValue('<0.10%'), null);
  assert.strictEqual(util.parseValue(''), null);
});

check('comparisonMark: флаг FF важнее числа', function () {
  assert.strictEqual(util.comparisonMark('0.5%', '0.3%', 2).mark, '❌');
  assert.strictEqual(util.comparisonMark('0.5%', '0.3%', 1).mark, '✅');
  assert.strictEqual(util.comparisonMark('0.4%', '0.4%', 0).mark, '⚪');
  assert.strictEqual(util.comparisonMark('0.5%', '0.3%', undefined).mark, '✅');
  assert.strictEqual(util.comparisonMark('201K', '200K', undefined).mark, '✅');
});

// ── переводы ─────────────────────────────────────────────────────────────
check('translateTitle', function () {
  assert.strictEqual(tr.translateTitle('CPI m/m'), 'Индекс потребительских цен м/м');
  assert.strictEqual(tr.translateTitle('Bank Holiday'), 'Праздничный день');
  assert.strictEqual(tr.translateTitle('Unknown Event XYZ'), 'Unknown Event XYZ');
  assert.strictEqual(tr.countryInfo('USD').flag, '🇺🇸');
});

// ── фид ──────────────────────────────────────────────────────────────────
check('parseFeed: нормализация и дедупликация', function () {
  assert.strictEqual(events.length, 6);
  const cpi = events.filter(function (e) { return e.title === 'CPI m/m'; })[0];
  assert.strictEqual(cpi.currency, 'USD');
  assert.strictEqual(cpi.ms, MSK_16_30_WED);
  assert.strictEqual(cpi.impact, 'High');
});

check('parseXmlFeed: время UTC и CDATA', function () {
  const xml =
    '<weeklyevents>' +
    '<event><title>Flash Manufacturing PMI</title><country>AUD</country><date>11-22-2026</date><time>10:00pm</time><impact>Low</impact><forecast /><previous>49.7</previous></event>' +
    '<event><title>CPI m/m</title><country>USD</country><date>11-25-2026</date><time>1:30pm</time><impact>High</impact><forecast><![CDATA[0.3%]]></forecast><previous>0.4%</previous></event>' +
    '</weeklyevents>';
  const list = calendar.parseXmlFeed(xml);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[1].title, 'CPI m/m');
  assert.strictEqual(list[1].ms, MSK_16_30_WED);
  assert.strictEqual(list[1].forecast, '0.3%');
  assert.strictEqual(calendar.parseXmlDateTime('11-22-2026', '10:00pm'), Date.UTC(2026, 10, 22, 22, 0));
});

// ── парсинг HTML ─────────────────────────────────────────────────────────
check('parseHtml: строгий JSON во window.calendarComponentStates', function () {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'ff_calendar.html'), 'utf8');
  const parsed = details.parseHtml(html);
  assert.strictEqual(parsed.list.length, 4);
  const cpi = parsed.byKey[util.hashKey('USD', 'CPI m/m', MSK_16_30_WED)];
  assert.ok(cpi);
  assert.strictEqual(cpi.actual, '0.5%');
  assert.strictEqual(cpi.betterWorse, 2);
  assert.strictEqual(cpi.previous, '0.4%');
});

check('parseHtml: одинарные кавычки и ключи без кавычек', function () {
  const html =
    "<script>window.calendarComponentStates = {'days':[{'events':[{'name':'GDP q/q','currency':'USD','impactName':'high','dateline':'1795613400','actual':'3.5%','forecast':'3.4%','previous':'3.4%','actualBetterWorse':1}]}]};</script>";
  const parsed = details.parseHtml(html);
  assert.strictEqual(parsed.list.length, 1);
  assert.strictEqual(parsed.list[0].title, 'GDP q/q');
  assert.strictEqual(parsed.list[0].actual, '3.5%');
});

check('parseHtml: форма window.calendarComponentStates[1] = {...}', function () {
  const html =
    '<script>window.calendarComponentStates[1] = {"days":[{"events":[{"name":"Retail Sales m/m","currency":"EUR","impactName":"medium","dateline":1795613400,"actual":"0.4%"}]}]};</script>';
  const parsed = details.parseHtml(html);
  assert.strictEqual(parsed.list.length, 1);
  assert.strictEqual(parsed.list[0].currency, 'EUR');
});

check('parseHtml: реальный HTML FF (window...[1] = { days: ... })', function () {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'ff_real.html'), 'utf8');
  const parsed = details.parseHtml(html);
  assert.ok(parsed.list.length >= 10);
  const withActual = parsed.list.filter(function (e) { return e.actual; });
  assert.ok(withActual.length >= 5);
  assert.ok(parsed.list[0].currency);
});

check('parseHtml: whole-object с неквотированным days', function () {
  const html =
    '<script>window.calendarComponentStates = { days: [ { "events": [ { "name": "GDP q/q", "currency": "USD", "impactName": "high", "dateline": 1795613400, "actual": "3.5%" } ] } ] };</script>';
  const parsed = details.parseHtml(html);
  assert.strictEqual(parsed.list.length, 1);
  assert.strictEqual(parsed.list[0].actual, '3.5%');
});

check('dayToken', function () {
  assert.strictEqual(details.dayToken('2026-11-25'), 'nov25.2026');
  assert.strictEqual(details.dayToken('2026-01-05'), 'jan5.2026');
});

// ── форматы ──────────────────────────────────────────────────────────────
check('formatDigest: шапка, фильтры, сортировка', function () {
  const text = format.formatDigest(events, MSK_16_30_WED, settings);
  assert.ok(text.indexOf('<b>Ключевые события Среда - 25.11.2026 (UTC +3):</b>') === 0);
  assert.ok(text.indexOf('🔴 🇺🇸 США - Индекс потребительских цен м/м - <b>16:30</b>') !== -1);
  assert.ok(text.indexOf('🟡 🇪🇺 ЕС - Розничные продажи м/м - <b>16:30</b>') !== -1);
  assert.ok(text.indexOf('FOMC') === -1); // Low не показываем
  assert.ok(text.indexOf('Праздничный день') === -1); // праздник не в дневном дайджесте
});

check('formatDigest: выключенный Medium скрывает средние события', function () {
  const highOnly = config.normalizeSettings({ impacts: ['High'] }, config.DEFAULTS);
  const text = format.formatDigest(events, MSK_16_30_WED, highOnly);
  assert.ok(text.indexOf('Индекс потребительских цен') !== -1);
  assert.ok(text.indexOf('Розничные продажи') === -1);
});

check('formatHolidayDigest: праздник вместо пустого дня', function () {
  const holidayDay = Date.UTC(2026, 10, 26, 6, 0); // 26.11.2026, 09:00 МСК
  const text = format.formatHolidayDigest(events, holidayDay, settings);
  assert.ok(text && text.indexOf('Праздничный день') !== -1);
  assert.ok(text.indexOf('(UTC +3):') !== -1);
  assert.strictEqual(format.formatHolidayDigest(events, MSK_16_30_WED, settings), null);
});

check('formatReminder', function () {
  const ev = events.filter(function (e) { return e.title === 'CPI m/m'; })[0];
  const text = format.formatReminder([ev], settings);
  assert.ok(text.indexOf('менее чем через 15 минут') !== -1);
  assert.ok(text.indexOf('<b>25.11.2026 16:30</b> (UTC +3)') !== -1);
  assert.ok(text.indexOf('Предыдущее: 0.4%') !== -1);
  assert.ok(text.indexOf('Прогноз: 0.3%') !== -1);
});

check('formatResults: ✅ / ❌ / ⚪', function () {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'ff_calendar.html'), 'utf8');
  const parsed = details.parseHtml(html);
  const cpi = parsed.list.filter(function (e) { return e.title === 'CPI m/m'; })[0];
  const gdp = parsed.list.filter(function (e) { return e.title === 'Prelim GDP q/q'; })[0];
  const retail = parsed.list.filter(function (e) { return e.title === 'Retail Sales m/m'; })[0];

  const text = format.formatResults([cpi, gdp, retail]);
  assert.ok(text.indexOf('<b>❗ Результаты событий:</b>') === 0);
  assert.ok(text.indexOf(' - <b>25.11.2026 16:30</b> (UTC +3):') !== -1);
  assert.ok(text.indexOf('Факт: 0.5% ❌') !== -1);
  assert.ok(text.indexOf('Факт: 3.6% ✅') !== -1);
  assert.ok(text.indexOf('Факт: 0.4% ⚪') !== -1);

  const withTime = format.formatResults([cpi], { releaseTime: '16:30' });
  assert.ok(withTime.indexOf('<b>❗ Результаты событий на 16:30:</b>') === 0);
});

check('results.groupReady: группировка по минуте релиза', function () {
  const t = util.parseMskDateTime('2026-11-25', '16:30');
  const list = [
    { key: 'a', ms: t },
    { key: 'b', ms: t + 30000 },
    { key: 'c', ms: t + 15 * 60 * 1000 }
  ];
  assert.strictEqual(results.groupReady(list, t + 4 * 60 * 1000, 5 * 60 * 1000).length, 0);
  const ready = results.groupReady(list, t + 5 * 60 * 1000, 5 * 60 * 1000);
  assert.strictEqual(ready.length, 1);
  assert.strictEqual(ready[0].events.length, 2);
  assert.strictEqual(ready[0].minute, Math.floor(t / 60000));
  assert.strictEqual(results.groupReady(list, t + 20 * 60 * 1000, 5 * 60 * 1000).length, 2);
});

check('formatWeeklyDigest: понедельник, дни, праздник', function () {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'ff_calendar.html'), 'utf8');
  const actuals = details.parseHtml(html);
  // соберём события недели из фида + факты не нужны для недельного дайджеста
  const text = format.formatWeeklyDigest(events, MSK_09_00_MON, settings);
  assert.ok(text.indexOf('<b>📆 #календарь</b>') === 0);
  assert.ok(text.indexOf('Ключевые события недели:') !== -1);
  assert.ok(text.indexOf('<b>Понедельник - 23.11.2026 (UTC +3):</b>') !== -1);
  assert.ok(text.indexOf('<b>Среда - 25.11.2026 (UTC +3):</b>') !== -1);
  assert.ok(text.indexOf('<b>Пятница - 27.11.2026 (UTC +3):</b>') !== -1);
  assert.ok(text.indexOf('🟢 🇺🇸 США - Праздничный день - <b>All Day</b>') !== -1);
  assert.ok(text.indexOf('🟡 🇪🇺 ЕС - Розничные продажи м/м - <b>16:30</b>') !== -1);
  assert.ok(actuals.list.length === 4);
});

check('parseTv: значения и важность', function () {
  const tv = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'tv_day.json'), 'utf8'));
  const parsed = details.parseTv(tv);
  assert.strictEqual(parsed.list.length, 5);
  const core = parsed.list.filter(function (e) { return e.title === 'Core PCE Price Index MoM'; })[0];
  assert.strictEqual(core.actual, '0.4%');
  assert.strictEqual(core.impact, 'High');
  const claims = parsed.list.filter(function (e) { return e.title === 'Initial Jobless Claims'; })[0];
  assert.strictEqual(claims.actual, '189K');
});

check('match: FF -> TradingView', function () {
  const tv = details.parseTv(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'tv_day.json'), 'utf8')));
  function ev(title, forecast, previous) {
    return { currency: 'USD', title: title, ms: MSK_16_30_WED, forecast: forecast, previous: previous };
  }
  const core = match.findBest(ev('Core PCE Price Index m/m', '0.3%', '0.3%'), tv.list);
  assert.ok(core && core.item.title === 'Core PCE Price Index MoM');
  const gdp = match.findBest(ev('Prelim GDP q/q', '3.5%', '3.4%'), tv.list);
  assert.ok(gdp && gdp.item.title === 'GDP Growth Rate QoQ 2nd Est');
  const claims = match.findBest(ev('Unemployment Claims', '200K', '202K'), tv.list);
  assert.ok(claims && claims.item.title === 'Initial Jobless Claims');
  const unknown = match.findBest(ev('Prelim GDP Price Index q/q', '2.3%', '2.3%'), tv.list);
  assert.strictEqual(unknown, null);
});

check('inferDirection и знак результата', function () {
  assert.strictEqual(util.inferDirection('CPI m/m'), -1);
  assert.strictEqual(util.inferDirection('Unemployment Claims'), -1);
  assert.strictEqual(util.inferDirection('Retail Sales m/m'), 1);
  assert.strictEqual(util.comparisonMark('0.4%', '0.3%', undefined, -1).mark, '❌');

  const claims = {
    currency: 'USD',
    title: 'Unemployment Claims',
    ms: MSK_16_30_WED,
    actual: '189K',
    forecast: '200K',
    previous: '202K'
  };
  const text = format.formatResults([claims]);
  assert.ok(text.indexOf('Факт: 189K ✅') !== -1);
});

check('HTML: экранирование названий', function () {
  const ev = {
    currency: 'USD',
    title: 'Test & <CPI>',
    impact: 'High',
    ms: MSK_16_30_WED,
    forecast: '0.1%',
    previous: '0.2%'
  };
  const text = format.formatDigest([ev], MSK_16_30_WED, settings);
  assert.ok(text.indexOf('Test &amp; &lt;CPI&gt;') !== -1);
});

check('splitMessage: не длиннее 3800', function () {
  const long = new Array(400).join('строка события - 16:30\n');
  const parts = format.splitMessage(long, 3800);
  assert.ok(parts.length > 1);
  parts.forEach(function (part) {
    assert.ok(part.length <= 3800);
  });
});

// ── store ────────────────────────────────────────────────────────────────
check('store: save/load/mark/prune', function () {
  const file = path.join(os.tmpdir(), 'news-bot-state-' + process.pid + '.json');
  const now = Date.now();
  const state = store.emptyState();
  store.mark(state, 'reminded', 'abc', now - 1000);
  store.mark(state, 'reported', 'def', now - 2000);
  store.save(file, state);

  const loaded = store.load(file);
  assert.strictEqual(loaded.reminded.abc, now - 1000);
  assert.strictEqual(loaded.reported.def, now - 2000);
  assert.ok(store.isMarked(loaded, 'reminded', 'abc'));
  assert.ok(!store.isMarked(loaded, 'reminded', 'nope'));

  state.reminded.old = Date.now() - 10 * 24 * 60 * 60 * 1000;
  store.prune(state, Date.now());
  assert.ok(!state.reminded.old);

  fs.unlinkSync(file);
});

// ── config ───────────────────────────────────────────────────────────────
check('config: валидация и нормализация', function () {
  assert.strictEqual(config.normalizeSettings({ digestTime: '9:00' }, config.DEFAULTS).digestTime, '09:00');
  assert.strictEqual(config.normalizeSettings({ impacts: ['High'] }, config.DEFAULTS).impacts.join(','), 'High');
  assert.throws(function () { config.normalizeSettings({ impacts: [] }, config.DEFAULTS); });
  assert.throws(function () { config.normalizeSettings({ digestTime: '25:00' }, config.DEFAULTS); });
  assert.throws(function () { config.normalizeSettings({ reminderMinutes: 0 }, config.DEFAULTS); });

  const s = config.normalizeSettings({}, config.DEFAULTS);
  assert.strictEqual(s.digestTime, '09:00');
  assert.strictEqual(s.weeklyDigestEnabled, true);
  assert.strictEqual(s.weeklyDigestTime, '09:00');
  assert.strictEqual(s.weeklyIncludeHolidays, true);
});

check('pluralMinutes', function () {
  assert.strictEqual(format.pluralMinutes(1), 'минуту');
  assert.strictEqual(format.pluralMinutes(3), 'минуты');
  assert.strictEqual(format.pluralMinutes(15), 'минут');
});

check('parseUtcOffset и tzLabel', function () {
  assert.strictEqual(util.parseUtcOffset('+3'), 180);
  assert.strictEqual(util.parseUtcOffset('UTC+3'), 180);
  assert.strictEqual(util.parseUtcOffset('-5'), -300);
  assert.strictEqual(util.parseUtcOffset('+5:30'), 330);
  assert.strictEqual(util.parseUtcOffset('abc'), null);
  assert.strictEqual(util.parseUtcOffset('+15'), null);
  assert.strictEqual(util.tzLabel(180), 'UTC +3');
  assert.strictEqual(util.tzLabel(0), 'UTC +0');
  assert.strictEqual(util.tzLabel(330), 'UTC +5:30');
  assert.strictEqual(util.partsAt(MSK_16_30_WED, 0).timeStr, '13:30');
});

check('formatDigest: часовой пояс пользователя', function () {
  const text = format.formatDigest(events, MSK_16_30_WED, settings, { offsetMinutes: 0, includeHolidays: true });
  assert.ok(text.indexOf('(UTC +0):') !== -1);
  assert.ok(text.indexOf('- <b>13:30</b>') !== -1);
});

checkAsync('bot: /start', async function () {
  const u = memUsers();
  const sent = [];
  const ctx = makeCtx(u, sent, feedEvents());
  await bot.handleUpdate({ message: { chat: { id: 1 }, text: '/start' } }, ctx);
  assert.ok(sent[0].text.indexOf('Добро пожаловать') !== -1);
  assert.strictEqual(u.get(1).lastDaily, '2026-11-25');
});

checkAsync('bot: /set_utc +5', async function () {
  const u = memUsers();
  const sent = [];
  const ctx = makeCtx(u, sent, feedEvents());
  await bot.handleUpdate({ message: { chat: { id: 2 }, text: '/set_utc +5' } }, ctx);
  assert.strictEqual(u.get(2).utcOffsetMinutes, 300);
  assert.ok(sent[sent.length - 1].text.indexOf('UTC +5') !== -1);
});

checkAsync('bot: /set_news_type (callback)', async function () {
  const u = memUsers();
  const sent = [];
  let answered = 0;
  const ctx = makeCtx(u, sent, feedEvents());
  ctx.answerCallback = async function () {
    answered++;
  };
  await bot.handleUpdate(
    { callback_query: { id: 'q', from: { id: 3 }, message: { chat: { id: 3 } }, data: 'news:high' } },
    ctx
  );
  assert.strictEqual(u.get(3).newsType, 'high');
  assert.strictEqual(answered, 1);
});

checkAsync('bot: /daily_news в UTC+0', async function () {
  const u = memUsers();
  u.update(4, { utcOffsetMinutes: 0 });
  const sent = [];
  const ctx = makeCtx(u, sent, feedEvents());
  await bot.handleUpdate({ message: { chat: { id: 4 }, text: '/daily_news' } }, ctx);
  const text = sent[sent.length - 1].text;
  assert.ok(text.indexOf('(UTC +0):') !== -1);
  assert.ok(text.indexOf('- <b>13:30</b>') !== -1);
});

checkAsync('bot: /daily_news в праздник', async function () {
  const u = memUsers();
  const sent = [];
  const ctx = makeCtx(u, sent, feedEvents());
  ctx.now = function () {
    return Date.UTC(2026, 10, 26, 6, 0); // 26.11.2026, 09:00 МСК
  };
  await bot.handleUpdate({ message: { chat: { id: 6 }, text: '/daily_news' } }, ctx);
  const text = sent[sent.length - 1].text;
  assert.ok(text.indexOf('Праздничный день') !== -1);
});

checkAsync('bot: ежедневная рассылка в 09:00', async function () {
  const u = memUsers();
  u.update(5, { utcOffsetMinutes: 180 });
  const sent = [];
  const ctx = makeCtx(u, sent, feedEvents());
  ctx.now = function () {
    return Date.UTC(2026, 10, 25, 6, 5); // 09:05 МСК
  };
  await bot.notifyDaily(ctx);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(u.get(5).lastDaily, '2026-11-25');
});

// ── заглушки для тестов бота ─────────────────────────────────────────────
function memUsers() {
  const map = {};
  return {
    get: function (id) {
      const key = String(id);
      const raw = map[key] || {};
      return {
        id: key,
        utcOffsetMinutes: Number(raw.utcOffsetMinutes) || 0,
        newsType: raw.newsType === 'high' ? 'high' : 'all',
        lastDaily: String(raw.lastDaily || '')
      };
    },
    update: function (id, patch) {
      const key = String(id);
      map[key] = Object.assign({}, this.get(key), patch || {});
      return this.get(key);
    },
    all: function () {
      const self = this;
      return Object.keys(map).map(function (id) {
        return self.get(id);
      });
    }
  };
}

function makeCtx(userStore, sent, feedList) {
  return {
    users: userStore,
    now: function () {
      return MSK_16_30_WED;
    },
    getEvents: async function () {
      return { events: feedList };
    },
    reply: async function (chatId, text, markup) {
      sent.push({ chatId: chatId, text: text, markup: markup });
    },
    answerCallback: async function () {}
  };
}

async function runAsyncChecks() {
  for (let i = 0; i < asyncChecks.length; i++) {
    const t = asyncChecks[i];
    try {
      await t.fn();
    } catch (e) {
      console.error('FAIL: ' + t.name);
      throw e;
    }
  }
}

runAsyncChecks()
  .then(function () {
    console.log('OK: ' + tests + ' тестов пройдено');
  })
  .catch(function (e) {
    console.error(e && e.stack ? e.stack : e);
    process.exit(1);
  });
