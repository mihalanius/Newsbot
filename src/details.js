'use strict';

const path = require('path');
const { execFile } = require('child_process');
const http = require('./http');
const util = require('./util');

const CALENDAR_URL = 'https://www.forexfactory.com/calendar';
const CACHE_TTL_MS = 60 * 1000;
const FF_SCRIPT = path.join(__dirname, '..', 'scripts', 'ff_fetch.py');

// Факты берём из TradingView: FF HTML закрыт Cloudflare (403 и с домашнего IP, и с сервера).
// Формат TradingView — обычный JSON, факты приходят с задержкой ~5–15 минут.
const TV_URL = 'https://economic-calendar.tradingview.com/events';
const TV_COUNTRIES = 'US,EU,GB,FR,DE,IT,ES,JP,AU,CA,CH,CN,NZ';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.forexfactory.com/',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  'Upgrade-Insecure-Requests': '1'
};

const TV_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  Origin: 'https://www.tradingview.com',
  Referer: 'https://www.tradingview.com/'
};

const MONTH_TOKENS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const COUNTRY_TO_CURRENCY = {
  US: 'USD',
  EU: 'EUR',
  UK: 'GBP',
  GB: 'GBP',
  JN: 'JPY',
  JP: 'JPY',
  AU: 'AUD',
  CA: 'CAD',
  CH: 'CHF',
  CN: 'CNY',
  NZ: 'NZD'
};

const cache = {}; // dateStr -> { at, data }
// Бэкофф при ошибках HTML (403 Cloudflare, смена вёрстки и т.п.),
// чтобы не дёргать FF каждые 30 секунд.
const failures = { count: 0, until: 0, message: '' };

function findMatching(text, openIndex, openChar, closeChar) {
  let depth = 0;
  let inString = null;
  let escaped = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") inString = ch;
    else if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error('Не найден закрывающий символ ' + closeChar);
}

// Превращает JS-объект (одинарные кавычки, ключи без кавычек, висячие запятые)
// в валидный JSON. Нужен, потому что FF может отдавать не строгий JSON.
function jsToJson(text) {
  let out = '';
  let i = 0;
  let inDouble = false;
  let escaped = false;

  while (i < text.length) {
    const ch = text[i];
    if (inDouble) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i++;
      continue;
    }
    if (ch !== "'") {
      out += ch;
      i++;
      continue;
    }
    // одинарная строка -> двойная
    i++;
    let chars = '';
    let esc = false;
    while (i < text.length) {
      const c = text[i];
      if (esc) {
        chars += c;
        esc = false;
      } else if (c === '\\') {
        esc = true;
      } else if (c === "'") {
        break;
      } else {
        chars += c;
      }
      i++;
    }
    out += JSON.stringify(chars);
    if (i < text.length && text[i] === "'") i++;
  }

  out = out.replace(/([,{]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
  out = out.replace(/,\s*([}\]])/g, '$1');
  return out;
}

function parseStateObject(raw) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    // пробуем как JS-объект
  }
  try {
    return JSON.parse(jsToJson(raw));
  } catch (e) {
    throw new Error('Не удалось разобрать состояние календаря: ' + e.message);
  }
}

function pickDays(state) {
  if (!state) return [];
  if (Array.isArray(state)) {
    let best = [];
    for (let i = 0; i < state.length; i++) {
      const days = pickDays(state[i]);
      if (days.length > best.length) best = days;
    }
    return best;
  }
  if (typeof state === 'object' && Array.isArray(state.days)) {
    return state.days;
  }
  // иногда состояние лежит в числовых ключах: {"0": {"days": [...]}, "1": ...}
  if (typeof state === 'object') {
    let best = [];
    const keys = Object.keys(state);
    for (let i = 0; i < keys.length; i++) {
      const days = pickDays(state[keys[i]]);
      if (days.length > best.length) best = days;
    }
    return best;
  }
  return [];
}

// В реальном HTML FF пишет: window.calendarComponentStates[1] = { days: [ ... ] }
// Ключ days — без кавычек, но сам массив — валидный JSON.
// Поэтому вырезаем массив по скобкам и парсим напрямую (без конвертации всего JS-объекта).
function parseDaysRaw(raw) {
  const m = /([,{]\s*)days\s*:/.exec(raw);
  if (!m) return null;
  const start = raw.indexOf('[', m.index + m[0].length);
  if (start === -1) return null;
  try {
    const end = findMatching(raw, start, '[', ']');
    const arrText = raw.slice(start, end + 1);
    try {
      return JSON.parse(arrText);
    } catch (e) {
      return JSON.parse(jsToJson(arrText));
    }
  } catch (e) {
    return null;
  }
}

function extractDaysFromRaw(raw) {
  const direct = parseDaysRaw(raw);
  if (direct && direct.length && countEvents(direct) > 0) return direct;
  try {
    const state = parseStateObject(raw);
    return pickDays(state);
  } catch (e) {
    return [];
  }
}

function countEvents(days) {
  let n = 0;
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    if (day && Array.isArray(day.events)) n += day.events.length;
  }
  return n;
}

// Ищет window.calendarComponentStates = {...} (или [n] = {...}) и достаёт days.
function extractDays(html) {
  const marker = 'window.calendarComponentStates';
  let searchFrom = 0;

  while (true) {
    const markerIndex = html.indexOf(marker, searchFrom);
    if (markerIndex === -1) break;
    const equalsIndex = html.indexOf('=', markerIndex + marker.length);
    if (equalsIndex === -1) break;
    const between = html.slice(markerIndex + marker.length, equalsIndex).trim();
    if (between === '') {
      const openIndex = html.indexOf('{', equalsIndex);
      if (openIndex !== -1) {
        try {
          const closeIndex = findMatching(html, openIndex, '{', '}');
          const raw = html.slice(openIndex, closeIndex + 1);
          const days = extractDaysFromRaw(raw);
          if (days.length && countEvents(days) > 0) return days;
        } catch (e) {
          // пробуем следующий вариант/следующее вхождение
        }
      }
    }
    searchFrom = equalsIndex + 1;
  }

  // Вариант: window.calendarComponentStates[1] = {...}; берём вариант с максимумом событий.
  const re = /window\.calendarComponentStates\[([^\]]+)\]\s*=/g;
  let match;
  let best = [];
  let bestCount = 0;
  while ((match = re.exec(html))) {
    const openIndex = html.indexOf('{', match.index + match[0].length);
    if (openIndex === -1) continue;
    try {
      const closeIndex = findMatching(html, openIndex, '{', '}');
      const days = extractDaysFromRaw(html.slice(openIndex, closeIndex + 1));
      const count = countEvents(days);
      if (count > bestCount) {
        best = days;
        bestCount = count;
      }
    } catch (e) {
      // пропускаем битый кусок
    }
  }
  return best;
}

function toEpochMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!isFinite(value)) return null;
    return value > 1e12 ? value : value * 1000;
  }
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!isFinite(n)) return null;
    return n > 1e12 ? n : n * 1000;
  }
  const parsed = Date.parse(s);
  return isFinite(parsed) ? parsed : null;
}

function countryToCurrency(code) {
  const s = String(code || '').toUpperCase();
  if (s.length === 3) return s;
  return COUNTRY_TO_CURRENCY[s] || s;
}

function cleanTitle(raw) {
  let title = util.normalizeTitle(raw);
  // prefixedName иногда начинается с кода валюты: "USD Core CPI m/m".
  // Снимаем только известные коды валют, иначе от "CPI m/m" останется "m/m".
  title = title.replace(/^(USD|EUR|GBP|JPY|AUD|CAD|CHF|CNY|NZD)\s+/i, '');
  return title;
}

function flattenDays(days) {
  const list = [];
  const byKey = {};

  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    if (!day || !Array.isArray(day.events)) continue;
    for (let j = 0; j < day.events.length; j++) {
      const raw = day.events[j];
      if (!raw || typeof raw !== 'object') continue;

      const ms = toEpochMs(raw.dateline || raw.date || raw.datetime || raw.timestamp);
      const title = cleanTitle(raw.name || raw.prefixedName || '');
      const currency = countryToCurrency(raw.currency || raw.country || '');
      if (ms === null || !title || !currency) continue;

      const ev = {
        key: util.hashKey(currency, title, ms),
        id: raw.id == null ? null : raw.id,
        currency: currency,
        title: title,
        ms: ms,
        impact: String(raw.impactName || raw.impactTitle || raw.impact || ''),
        actual: String(raw.actual == null ? '' : raw.actual).trim(),
        previous: String(raw.previous == null ? '' : raw.previous).trim(),
        forecast: String(raw.forecast == null ? '' : raw.forecast).trim(),
        revision: String(raw.revision == null ? '' : raw.revision).trim(),
        betterWorse: raw.actualBetterWorse,
        leaked: raw.leaked === true,
        source: 'html'
      };

      if (byKey[ev.key]) continue;
      byKey[ev.key] = ev;
      list.push(ev);
    }
  }

  list.sort(function (a, b) {
    return a.ms - b.ms;
  });
  return { list: list, byKey: byKey };
}

function parseHtml(html) {
  const days = extractDays(html);
  return flattenDays(days);
}

function dayToken(dateStr) {
  // "2026-11-25" -> "nov25.2026"
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return MONTH_TOKENS[month - 1] + day + '.' + year;
}

function trimNumber(value) {
  const n = Number(value);
  const rounded = Math.round(n * 100) / 100;
  return String(rounded);
}

// Значение из TradingView -> строка в стиле FF ("0.3%", "189K", "104.91").
function tvValue(raw, value, unit) {
  let v = raw;
  if (v === null || v === undefined) v = value;
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string') return v.trim();
  const n = Number(v);
  if (!isFinite(n)) return '';
  if (unit === '%') return trimNumber(n) + '%';
  if (unit === '$') return '$' + trimNumber(n);
  const abs = Math.abs(n);
  if (abs >= 1e9) return trimNumber(n / 1e9) + 'B';
  if (abs >= 1e6) return trimNumber(n / 1e6) + 'M';
  if (abs >= 1e3) return trimNumber(n / 1e3) + 'K';
  return trimNumber(n);
}

function normalizeTvItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ms = Date.parse(String(raw.date || ''));
  const currency = countryToCurrency(raw.currency || raw.country || '');
  const title = util.normalizeTitle(raw.title || '');
  if (!isFinite(ms) || !currency || !title) return null;

  const imp = Number(raw.importance);
  const impact = imp >= 1 ? 'High' : imp === 0 ? 'Medium' : 'Low';

  return {
    key: util.hashKey(currency, title, ms),
    id: raw.id == null ? null : raw.id,
    currency: currency,
    title: title,
    ms: ms,
    impact: impact,
    actual: tvValue(raw.actualRaw, raw.actual, raw.unit),
    previous: tvValue(raw.previousRaw, raw.previous, raw.unit),
    forecast: tvValue(raw.forecastRaw, raw.forecast, raw.unit),
    revision: '',
    betterWorse: undefined,
    source: 'tv'
  };
}

function parseTv(body) {
  let data;
  try {
    data = typeof body === 'string' ? JSON.parse(body) : body;
  } catch (e) {
    throw new Error('TradingView: не удалось разобрать JSON — ' + e.message);
  }
  const arr = data && Array.isArray(data.result) ? data.result : [];
  const list = [];
  const byKey = {};
  for (let i = 0; i < arr.length; i++) {
    const ev = normalizeTvItem(arr[i]);
    if (!ev) continue;
    if (byKey[ev.key]) continue;
    byKey[ev.key] = ev;
    list.push(ev);
  }
  list.sort(function (a, b) {
    return a.ms - b.ms;
  });
  return { list: list, byKey: byKey };
}

async function fetchTradingView(dateStr) {
  const fromMs = util.parseMskDateTime(dateStr, '00:00');
  if (fromMs === null) throw new Error('Некорректная дата: ' + dateStr);
  const toMs = fromMs + 24 * 60 * 60 * 1000;
  const target =
    TV_URL +
    '?from=' +
    encodeURIComponent(new Date(fromMs).toISOString()) +
    '&to=' +
    encodeURIComponent(new Date(toMs).toISOString()) +
    '&countries=' +
    TV_COUNTRIES;

  const res = await http.request(target, { headers: TV_HEADERS, timeoutMs: 25000 });
  if (res.status !== 200) {
    throw new Error('TradingView: HTTP ' + res.status);
  }
  const parsed = parseTv(res.body);
  if (!parsed.list.length) {
    throw new Error('TradingView: нет событий за ' + dateStr);
  }
  return parsed;
}

async function fetchForexFactory(dateStr) {
  const todayStr = util.mskDateStr(Date.now());
  const token = dateStr === todayStr ? 'today' : dayToken(dateStr);
  if (!token) throw new Error('Некорректная дата: ' + dateStr);

  const target = CALENDAR_URL + '?day=' + encodeURIComponent(token);
  const html = await fetchHtmlViaPython(target);
  const parsed = parseHtml(html);
  if (!parsed.list.length) {
    throw new Error('FF HTML: события не найдены');
  }
  return parsed;
}

// Cloudflare пропускает только браузерный TLS-отпечаток, поэтому HTML тянет Python + curl_cffi.
function fetchHtmlViaPython(url) {
  return new Promise(function (resolve, reject) {
    execFile(
      'python3',
      [FF_SCRIPT, url],
      { maxBuffer: 30 * 1024 * 1024, timeout: 45000 },
      function (err, stdout, stderr) {
        if (err) {
          const detail = stderr ? String(stderr).trim() : err.message;
          reject(new Error('FF Python: ' + detail));
          return;
        }
        const html = Buffer.isBuffer(stdout) ? stdout.toString('utf8') : String(stdout || '');
        if (html.length < 1000) {
          reject(new Error('FF Python: пустой ответ'));
          return;
        }
        resolve(html);
      }
    );
  });
}

// Факты: сначала TradingView (JSON, работает), при ошибке — HTML Forex Factory.
async function getActuals(dateStr, options) {
  const force = options && options.force;
  const now = Date.now();

  const cached = cache[dateStr];
  if (!force && cached && now - cached.at < CACHE_TTL_MS) {
    return {
      byKey: cached.data.byKey,
      list: cached.data.list,
      source: cached.data.source,
      fetchedAt: cached.at,
      fromCache: true
    };
  }

  if (!force && now < failures.until) {
    throw new Error('Факты: пауза после ошибки (' + failures.message + ')');
  }

  let ffError = null;
  try {
    const html = await fetchForexFactory(dateStr);
    cache[dateStr] = { at: now, data: { list: html.list, byKey: html.byKey, source: 'html' } };
    failures.count = 0;
    failures.until = 0;
    failures.message = '';
    return { byKey: html.byKey, list: html.list, source: 'html', fetchedAt: now, fromCache: false };
  } catch (e) {
    ffError = e.message;
  }

  try {
    const tv = await fetchTradingView(dateStr);
    cache[dateStr] = { at: now, data: { list: tv.list, byKey: tv.byKey, source: 'tv' } };
    failures.count = 0;
    failures.until = 0;
    failures.message = '';
    return { byKey: tv.byKey, list: tv.list, source: 'tv', fetchedAt: now, fromCache: false };
  } catch (e2) {
    failures.count++;
    const delay = Math.min(15 * 60 * 1000, 60 * 1000 * Math.pow(2, failures.count - 1));
    failures.until = Date.now() + delay;
    failures.message = 'FF: ' + ffError + ' | TV: ' + e2.message;
    throw new Error(failures.message);
  }
}

function clearCache() {
  Object.keys(cache).forEach(function (k) {
    delete cache[k];
  });
  failures.count = 0;
  failures.until = 0;
  failures.message = '';
}

module.exports = {
  CALENDAR_URL: CALENDAR_URL,
  TV_URL: TV_URL,
  extractDays: extractDays,
  parseHtml: parseHtml,
  parseTv: parseTv,
  tvValue: tvValue,
  dayToken: dayToken,
  getActuals: getActuals,
  clearCache: clearCache
};
