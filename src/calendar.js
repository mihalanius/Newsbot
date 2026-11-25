'use strict';

const http = require('./http');
const util = require('./util');

const FEED_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const FEED_XML_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.xml';
const FEED_TTL_MS = 5 * 60 * 1000;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.forexfactory.com/'
};

const XML_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/xml,text/xml,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.forexfactory.com/'
};

let cache = { at: 0, events: [], error: null, source: '' };
// Бэкофф при ошибках: не долбим FF каждые 30 секунд (429 и т.п.).
let backoff = { failures: 0, until: 0 };
// JSON-фид иногда отвечает 429 с retry-after — тогда работаем на XML.
let jsonRetryAt = 0;

function normalizeImpact(impact) {
  const s = String(impact || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'high') return 'High';
  if (low === 'medium') return 'Medium';
  if (low === 'low') return 'Low';
  if (low === 'holiday') return 'Holiday';
  return s;
}

function normalizeEvent(raw) {
  if (!raw) return null;
  const title = util.normalizeTitle(raw.title);
  const currency = String(raw.country || '').toUpperCase();
  const ms = raw.ms != null ? Number(raw.ms) : Date.parse(String(raw.date || ''));
  if (!title || !currency || !isFinite(ms)) return null;
  return {
    key: util.hashKey(currency, title, ms),
    currency: currency,
    title: title,
    ms: ms,
    impact: normalizeImpact(raw.impact),
    forecast: String(raw.forecast == null ? '' : raw.forecast).trim(),
    previous: String(raw.previous == null ? '' : raw.previous).trim(),
    source: raw.source || 'feed'
  };
}

function dedupeSorted(events) {
  const seen = {};
  const out = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || seen[ev.key]) continue;
    seen[ev.key] = true;
    out.push(ev);
  }
  out.sort(function (a, b) {
    return a.ms - b.ms;
  });
  return out;
}

function parseFeed(body) {
  let arr;
  try {
    arr = JSON.parse(body);
  } catch (e) {
    throw new Error('FF JSON: не удалось разобрать ответ — ' + e.message);
  }
  if (!Array.isArray(arr)) throw new Error('FF JSON: ожидался массив событий');
  return dedupeSorted(
    arr.map(function (raw) {
      return normalizeEvent(raw);
    })
  );
}

function xmlText(block, tag) {
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>');
  const m = block.match(re);
  if (!m) return '';
  let value = m[1].trim();
  value = value.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
  value = value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return value.trim();
}

// В XML время указано в UTC (проверено: 8:15am = 08:15Z).
function parseXmlDateTime(dateStr, timeStr) {
  const dm = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(dateStr || '').trim());
  const tm = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(String(timeStr || '').trim());
  if (!dm || !tm) return null;
  let hours = Number(tm[1]) % 12;
  if (/pm/i.test(tm[3])) hours += 12;
  return Date.UTC(Number(dm[3]), Number(dm[1]) - 1, Number(dm[2]), hours, Number(tm[2]));
}

function parseXmlFeed(body) {
  const blocks = String(body || '').match(/<event>[\s\S]*?<\/event>/g) || [];
  const events = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const title = xmlText(block, 'title');
    const country = xmlText(block, 'country');
    const date = xmlText(block, 'date');
    const time = xmlText(block, 'time');
    const ms = parseXmlDateTime(date, time);
    if (!title || !country || ms === null) continue;
    events.push(
      normalizeEvent({
        title: title,
        country: country,
        ms: ms,
        impact: xmlText(block, 'impact'),
        forecast: xmlText(block, 'forecast'),
        previous: xmlText(block, 'previous'),
        source: 'xml'
      })
    );
  }
  if (!events.length) throw new Error('FF XML: события не найдены');
  return dedupeSorted(events);
}

async function fetchJson() {
  const res = await http.request(FEED_URL, { headers: HEADERS, timeoutMs: 15000 });
  if (res.status === 429) {
    const retryAfter = Number(res.headers['retry-after']);
    const err = new Error('FF JSON: HTTP 429');
    err.retryAfterMs = isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60000;
    throw err;
  }
  if (res.status !== 200) throw new Error('FF JSON: HTTP ' + res.status);
  const events = parseFeed(res.body);
  if (!events.length) throw new Error('FF JSON: пустой список событий');
  return events;
}

async function fetchXml() {
  const res = await http.request(FEED_XML_URL, { headers: XML_HEADERS, timeoutMs: 15000 });
  if (res.status !== 200) throw new Error('FF XML: HTTP ' + res.status);
  return parseXmlFeed(res.body);
}

// Возвращает { events, fetchedAt, error, fromCache, attempted, source }.
// Сначала JSON (лёгкий), при 429/ошибке — XML; при ошибке сети отдаём прошлый кэш.
async function getEvents(options) {
  const force = options && options.force;
  const now = Date.now();

  if (!force && now < backoff.until) {
    return {
      events: cache.events,
      fetchedAt: cache.at,
      error: cache.error || 'бэкофф после ошибки',
      fromCache: true,
      attempted: false,
      source: cache.source
    };
  }

  if (!force && cache.events.length && now - cache.at < FEED_TTL_MS) {
    return {
      events: cache.events,
      fetchedAt: cache.at,
      error: null,
      fromCache: true,
      attempted: false,
      source: cache.source
    };
  }

  const errors = [];
  let retryAfterMs = 0;

  if (now >= jsonRetryAt) {
    try {
      const events = await fetchJson();
      cache = { at: now, events: events, error: null, source: 'json' };
      backoff = { failures: 0, until: 0 };
      jsonRetryAt = 0;
      return { events: events, fetchedAt: now, error: null, fromCache: false, attempted: true, source: 'json' };
    } catch (e) {
      errors.push(e.message);
      if (e.retryAfterMs) {
        retryAfterMs = e.retryAfterMs;
        jsonRetryAt = Date.now() + e.retryAfterMs;
      }
    }
  }

  try {
    const events = await fetchXml();
    cache = { at: now, events: events, error: null, source: 'xml' };
    backoff = { failures: 0, until: 0 };
    return { events: events, fetchedAt: now, error: null, fromCache: false, attempted: true, source: 'xml' };
  } catch (e) {
    errors.push('XML: ' + e.message);
  }

  backoff.failures++;
  const delay = Math.min(
    15 * 60 * 1000,
    Math.max(retryAfterMs || 0, 60 * 1000 * Math.pow(2, backoff.failures - 1))
  );
  backoff.until = Date.now() + delay;
  const message = errors.join(' | ');
  cache.error = message;

  if (cache.events.length) {
    return {
      events: cache.events,
      fetchedAt: cache.at,
      error: message,
      fromCache: true,
      attempted: true,
      source: cache.source
    };
  }
  return { events: [], fetchedAt: 0, error: message, fromCache: false, attempted: true, source: '' };
}

function resetCache() {
  cache = { at: 0, events: [], error: null, source: '' };
  backoff = { failures: 0, until: 0 };
  jsonRetryAt = 0;
}

module.exports = {
  FEED_URL: FEED_URL,
  FEED_XML_URL: FEED_XML_URL,
  parseFeed: parseFeed,
  parseXmlFeed: parseXmlFeed,
  parseXmlDateTime: parseXmlDateTime,
  getEvents: getEvents,
  resetCache: resetCache
};
