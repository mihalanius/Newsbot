'use strict';

// Москва — UTC+3 круглый год (перехода на летнее время нет с 2014).
const MSK_OFFSET_MINUTES = 180;
const MSK_OFFSET_MS = MSK_OFFSET_MINUTES * 60 * 1000;

const WEEKDAYS_RU = [
  'Воскресенье',
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота'
];

function pad2(n) {
  n = Number(n);
  return n < 10 ? '0' + n : String(n);
}

// Разбирает момент времени (мс) в компоненты по заданному смещению от UTC (в минутах).
function partsAt(ms, offsetMinutes) {
  const d = new Date(Number(ms) + Number(offsetMinutes) * 60 * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  return {
    year: year,
    month: month,
    day: day,
    hours: hours,
    minutes: minutes,
    dayOfWeek: d.getUTCDay(),
    dateStr: year + '-' + pad2(month) + '-' + pad2(day),
    timeStr: pad2(hours) + ':' + pad2(minutes),
    minutesOfDay: hours * 60 + minutes
  };
}

function mskParts(ms) {
  return partsAt(ms, MSK_OFFSET_MINUTES);
}

function dateStrAt(ms, offsetMinutes) {
  return partsAt(ms, offsetMinutes).dateStr;
}

function mskDateStr(ms) {
  return dateStrAt(ms, MSK_OFFSET_MINUTES);
}

function dayStartAt(ms, offsetMinutes) {
  const p = partsAt(ms, offsetMinutes);
  return Date.UTC(p.year, p.month - 1, p.day) - offsetMinutes * 60 * 1000;
}

function mskDayStartMs(ms) {
  return dayStartAt(ms, MSK_OFFSET_MINUTES);
}

// Начало недели (понедельник 00:00) для момента ms в заданном часовом поясе.
function weekStartAt(ms, offsetMinutes) {
  const p = partsAt(ms, offsetMinutes);
  const daysSinceMonday = (p.dayOfWeek + 6) % 7;
  return dayStartAt(ms, offsetMinutes) - daysSinceMonday * 24 * 60 * 60 * 1000;
}

function mskWeekStartMs(ms) {
  return weekStartAt(ms, MSK_OFFSET_MINUTES);
}

// "HH:MM" + дата "YYYY-MM-DD" -> мс UTC (время локальное для offsetMinutes).
function parseDateTimeAt(dateStr, hhmm, offsetMinutes) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm));
  if (!m || !t) return null;
  const h = Number(t[1]);
  const min = Number(t[2]);
  if (h > 23 || min > 59) return null;
  return (
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, min) -
    Number(offsetMinutes) * 60 * 1000
  );
}

function parseMskDateTime(dateStr, hhmm) {
  return parseDateTimeAt(dateStr, hhmm, MSK_OFFSET_MINUTES);
}

function weekdayAt(ms, offsetMinutes) {
  return WEEKDAYS_RU[partsAt(ms, offsetMinutes).dayOfWeek];
}

function weekdayRu(ms) {
  return weekdayAt(ms, MSK_OFFSET_MINUTES);
}

function formatDateAt(ms, offsetMinutes) {
  const p = partsAt(ms, offsetMinutes);
  return pad2(p.day) + '.' + pad2(p.month) + '.' + p.year;
}

function formatDateRu(ms) {
  return formatDateAt(ms, MSK_OFFSET_MINUTES);
}

// Подпись пояса: 180 -> "UTC +3", -300 -> "UTC -5", 330 -> "UTC +5:30".
function tzLabel(offsetMinutes) {
  const n = Number(offsetMinutes);
  const sign = n >= 0 ? '+' : '-';
  const abs = Math.abs(n);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return 'UTC ' + sign + hours + (minutes ? ':' + pad2(minutes) : '');
}

// Разбор пользовательского ввода: "UTC+3", "+3", "3", "-5", "5:30", "UTC-05:00".
function parseUtcOffset(input) {
  let s = String(input == null ? '' : input).trim().toUpperCase();
  s = s.replace(/^UTC\s*/, '').replace(/\s+/g, '');
  const m = /^([+-]?)(\d{1,2})(?::?(\d{2}))?$/.exec(s);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const hours = Number(m[2]);
  const minutes = Number(m[3] || 0);
  if (hours > 14 || minutes > 59) return null;
  const total = sign * (hours * 60 + minutes);
  if (total < -12 * 60 || total > 14 * 60) return null;
  return total;
}

function normalizeTitle(title) {
  return String(title == null ? '' : title)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ключ события: md5(валюта + название + время UTC с точностью до секунды).
function hashKey(currency, title, ms) {
  const s =
    String(currency || '').toUpperCase() +
    '|' +
    normalizeTitle(title) +
    '|' +
    new Date(Number(ms)).toISOString().slice(0, 19) +
    'Z';
  const crypto = require('crypto');
  return crypto.createHash('md5').update(s, 'utf8').digest('hex');
}

// "0.5%" -> 0.5, "201K" -> 201000, "-135.9B" -> -1.359e11, "1.34|2.6" -> null.
function parseValue(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return null;
  const m = /^([+-]?\d+(?:\.\d+)?)\s*([KMBT])?%?$/i.exec(s);
  if (!m) return null;
  let num = parseFloat(m[1]);
  if (!isFinite(num)) return null;
  const suffix = (m[2] || '').toUpperCase();
  if (suffix === 'K') num *= 1e3;
  else if (suffix === 'M') num *= 1e6;
  else if (suffix === 'B') num *= 1e9;
  else if (suffix === 'T') num *= 1e12;
  return num;
}

// Сравнение факта с прогнозом.
// Приоритет — флаг Forex Factory actualBetterWorse (1 лучше, 2 хуже, 0 нейтрально),
// потому что «больше = лучше» верно не для всех индикаторов (безработица — наоборот).
// direction = -1 означает «меньше = лучше» (инфляция, безработица, заявки);
// используется, когда флага FF нет (например, факты пришли из TradingView).
// Если флага нет — сравниваем числа как есть.
function comparisonMark(actual, forecast, betterWorse, direction) {
  const bw = Number(betterWorse);
  if (bw === 1) return { mark: '✅', verdict: 1, source: 'ff' };
  if (bw === 2 || bw === -1) return { mark: '❌', verdict: -1, source: 'ff' };
  if (betterWorse !== undefined && betterWorse !== null && bw === 0) {
    return { mark: '⚪', verdict: 0, source: 'ff' };
  }
  const a = parseValue(actual);
  const f = parseValue(forecast);
  if (a !== null && f !== null) {
    const dir = direction === -1 ? -1 : 1;
    if (a > f) {
      return dir > 0
        ? { mark: '✅', verdict: 1, source: 'numeric' }
        : { mark: '❌', verdict: -1, source: 'numeric' };
    }
    if (a < f) {
      return dir > 0
        ? { mark: '❌', verdict: -1, source: 'numeric' }
        : { mark: '✅', verdict: 1, source: 'numeric' };
    }
    return { mark: '⚪', verdict: 0, source: 'numeric' };
  }
  return { mark: '⚪', verdict: 0, source: 'none' };
}

// Направление «лучше» для индикатора без флага FF.
// -1: рост показателя — плохо (инфляция, безработица, заявки, увольнения).
// +1: рост — хорошо (ВВП, продажи, занятость, PMI и т.п.).
function inferDirection(title) {
  const t = String(title || '').toLowerCase();
  if (/(cpi|ppi|pce|inflation|consumer price|producer price|wage|earnings)/.test(t)) return -1;
  if (/(unemployment|jobless|claims|layoffs|job cuts)/.test(t)) return -1;
  return 1;
}

function formatValue(value) {
  const s = String(value == null ? '' : value).trim();
  return s ? s : '—';
}

// Экранирование для Telegram HTML parse_mode.
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

module.exports = {
  MSK_OFFSET_MINUTES: MSK_OFFSET_MINUTES,
  MSK_OFFSET_MS: MSK_OFFSET_MS,
  WEEKDAYS_RU: WEEKDAYS_RU,
  pad2: pad2,
  partsAt: partsAt,
  dateStrAt: dateStrAt,
  dayStartAt: dayStartAt,
  weekStartAt: weekStartAt,
  parseDateTimeAt: parseDateTimeAt,
  weekdayAt: weekdayAt,
  formatDateAt: formatDateAt,
  tzLabel: tzLabel,
  parseUtcOffset: parseUtcOffset,
  mskParts: mskParts,
  mskDateStr: mskDateStr,
  mskDayStartMs: mskDayStartMs,
  mskWeekStartMs: mskWeekStartMs,
  parseMskDateTime: parseMskDateTime,
  weekdayRu: weekdayRu,
  formatDateRu: formatDateRu,
  normalizeTitle: normalizeTitle,
  hashKey: hashKey,
  parseValue: parseValue,
  comparisonMark: comparisonMark,
  inferDirection: inferDirection,
  formatValue: formatValue,
  escapeHtml: escapeHtml,
  sleep: sleep
};
