'use strict';

const util = require('./util');
const tr = require('./translate');

// Telegram HTML: жирным — заголовки, дни недели, даты и время событий.

function bold(text) {
  return '<b>' + text + '</b>';
}

function esc(text) {
  return util.escapeHtml(text);
}

function resolveOptions(options) {
  const o = options || {};
  const offsetMinutes =
    o.offsetMinutes == null ? util.MSK_OFFSET_MINUTES : Number(o.offsetMinutes);
  return {
    offsetMinutes: offsetMinutes,
    label: util.tzLabel(offsetMinutes),
    includeHolidays: o.includeHolidays === true
  };
}

function impactAllowed(impact, settings) {
  const list = Array.isArray(settings.impacts) ? settings.impacts : ['High'];
  const norm = String(impact || '').toLowerCase();
  for (let i = 0; i < list.length; i++) {
    if (String(list[i]).toLowerCase() === norm) return true;
  }
  return false;
}

function currencyAllowed(currency, settings) {
  const list = Array.isArray(settings.currencies) ? settings.currencies : [];
  if (!list.length) return true;
  return list.indexOf(String(currency || '').toUpperCase()) !== -1;
}

function filterAllowed(events, settings) {
  return events.filter(function (ev) {
    return impactAllowed(ev.impact, settings) && currencyAllowed(ev.currency, settings);
  });
}

function eventsForMskDay(events, ms, options) {
  const o = resolveOptions(options);
  const dateStr = util.dateStrAt(ms, o.offsetMinutes);
  return events.filter(function (ev) {
    return util.dateStrAt(ev.ms, o.offsetMinutes) === dateStr;
  });
}

function sortByTime(events) {
  return events.slice().sort(function (a, b) {
    return a.ms - b.ms;
  });
}

function eventName(ev) {
  const c = tr.countryInfo(ev.currency);
  return c.flag + ' ' + esc(c.name) + ' - ' + esc(tr.translateTitle(ev.title));
}

function eventTime(ev, options) {
  const o = resolveOptions(options);
  return util.partsAt(ev.ms, o.offsetMinutes).timeStr;
}

// Дата и время события — оба жирным (для напоминаний и результатов).
function eventWhen(ev, options) {
  const o = resolveOptions(options);
  return bold(util.formatDateAt(ev.ms, o.offsetMinutes) + ' ' + eventTime(ev, o));
}

function pluralMinutes(n) {
  const abs = Math.abs(Number(n)) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return 'минут';
  if (last === 1) return 'минуту';
  if (last >= 2 && last <= 4) return 'минуты';
  return 'минут';
}

function isHoliday(ev) {
  return String(ev.impact || '').toLowerCase() === 'holiday' || /holiday/i.test(String(ev.title || ''));
}

function holidayLine(ev) {
  const c = tr.countryInfo(ev.currency);
  return (
    tr.impactIcon('holiday') +
    ' ' +
    c.flag +
    ' ' +
    esc(c.name) +
    ' - Праздничный день - ' +
    bold('All Day')
  );
}

function formatDigest(events, nowMs, settings, options) {
  const o = resolveOptions(options);
  const dayStr = util.dateStrAt(nowMs, o.offsetMinutes);

  let list = filterAllowed(events, settings).filter(function (ev) {
    return util.dateStrAt(ev.ms, o.offsetMinutes) === dayStr;
  });

  if (o.includeHolidays) {
    const extra = events.filter(function (ev) {
      return (
        isHoliday(ev) &&
        util.dateStrAt(ev.ms, o.offsetMinutes) === dayStr &&
        list.indexOf(ev) === -1
      );
    });
    list = list.concat(extra);
  }

  if (!list.length) return null;
  list = sortByTime(list);

  const lines = list.map(function (ev) {
    if (isHoliday(ev)) return holidayLine(ev);
    return tr.impactIcon(ev.impact) + ' ' + eventName(ev) + ' - ' + bold(eventTime(ev, o));
  });

  let text =
    bold(
      'Ключевые события ' +
        util.weekdayAt(nowMs, o.offsetMinutes) +
        ' - ' +
        util.formatDateAt(nowMs, o.offsetMinutes) +
        ' (' +
        o.label +
        '):'
    ) +
    '\n\n' +
    lines.join('\n');

  const footer = String(settings.footer == null ? '' : settings.footer).trim();
  if (footer) text += '\n\n' + esc(footer);
  return text;
}

function formatHolidayDigest(events, nowMs, settings, options) {
  const o = resolveOptions(options);
  const dayStr = util.dateStrAt(nowMs, o.offsetMinutes);
  const holidays = events.filter(function (ev) {
    return isHoliday(ev) && util.dateStrAt(ev.ms, o.offsetMinutes) === dayStr;
  });
  if (!holidays.length) return null;

  const lines = sortByTime(holidays).map(function (ev) {
    return holidayLine(ev);
  });
  return (
    bold(
      'Ключевые события ' +
        util.weekdayAt(nowMs, o.offsetMinutes) +
        ' - ' +
        util.formatDateAt(nowMs, o.offsetMinutes) +
        ' (' +
        o.label +
        '):'
    ) +
    '\n\n' +
    lines.join('\n')
  );
}

function formatReminder(events, settings, options) {
  const o = resolveOptions(options);
  const list = sortByTime(events);
  if (!list.length) return null;

  const minutes = Number(settings.reminderMinutes) || 15;
  const blocks = list.map(function (ev) {
    return (
      tr.impactIcon(ev.impact) +
      ' ' +
      eventName(ev) +
      ' - ' +
      eventWhen(ev, o) +
      ' (' +
      o.label +
      ')\n' +
      'Предыдущее: ' +
      esc(util.formatValue(ev.previous)) +
      '\n' +
      'Прогноз: ' +
      esc(util.formatValue(ev.forecast))
    );
  });

  return (
    bold('❗ Напоминаю, менее чем через ' + minutes + ' ' + pluralMinutes(minutes) + ':') +
    '\n\n' +
    blocks.join('\n\n')
  );
}

function formatResults(events, options) {
  const o = resolveOptions(options);
  const releaseTime = options && options.releaseTime ? String(options.releaseTime) : '';
  const list = sortByTime(events);
  if (!list.length) return null;

  const blocks = list.map(function (ev) {
    const cmp = util.comparisonMark(ev.actual, ev.forecast, ev.betterWorse, util.inferDirection(ev.title));
    return (
      eventName(ev) +
      ' - ' +
      eventWhen(ev, o) +
      ' (' +
      o.label +
      '):\n' +
      'Предыдущее: ' +
      esc(util.formatValue(ev.previous)) +
      '\n' +
      'Прогноз: ' +
      esc(util.formatValue(ev.forecast)) +
      '\n' +
      'Факт: ' +
      esc(util.formatValue(ev.actual)) +
      ' ' +
      cmp.mark
    );
  });

  return (
    bold('❗ Результаты событий' + (releaseTime ? ' на ' + releaseTime : '') + ':') +
    '\n\n' +
    blocks.join('\n\n')
  );
}

function formatMissing(events, options) {
  const o = resolveOptions(options);
  const list = sortByTime(events);
  if (!list.length) return null;
  const lines = list.map(function (ev) {
    return tr.impactIcon(ev.impact) + ' ' + eventName(ev) + ' - ' + eventWhen(ev, o);
  });
  return bold('❗ Факт не опубликован:') + '\n\n' + lines.join('\n');
}

function formatWeeklyDigest(events, nowMs, settings, options) {
  const o = resolveOptions(options);
  const start = util.weekStartAt(nowMs, o.offsetMinutes);
  const end = start + 7 * 24 * 60 * 60 * 1000;

  const impacts = Array.isArray(settings.impacts) ? settings.impacts.slice() : ['High'];
  if (settings.weeklyIncludeHolidays !== false) impacts.push('Holiday');

  const inWeek = events
    .filter(function (ev) {
      return ev.ms >= start && ev.ms < end;
    })
    .filter(function (ev) {
      return impactAllowed(ev.impact, { impacts: impacts }) && currencyAllowed(ev.currency, settings);
    });

  if (!inWeek.length) return null;

  const byDay = {};
  inWeek.forEach(function (ev) {
    const day = util.dateStrAt(ev.ms, o.offsetMinutes);
    if (!byDay[day]) byDay[day] = [];
    byDay[day].push(ev);
  });

  const days = Object.keys(byDay).sort();
  const parts = [];
  days.forEach(function (day) {
    const dayMs = util.parseDateTimeAt(day, '00:00', o.offsetMinutes);
    const lines = sortByTime(byDay[day]).map(function (ev) {
      if (isHoliday(ev)) return holidayLine(ev);
      return tr.impactIcon(ev.impact) + ' ' + eventName(ev) + ' - ' + bold(eventTime(ev, o));
    });
    parts.push(
      bold(
        util.weekdayAt(dayMs, o.offsetMinutes) +
          ' - ' +
          util.formatDateAt(dayMs, o.offsetMinutes) +
          ' (' +
          o.label +
          '):'
      ) +
        '\n' +
        lines.join('\n')
    );
  });

  return (
    bold('📆 #календарь') +
    '\n' +
    bold('Ключевые события недели:') +
    '\n\n' +
    parts.join('\n\n')
  );
}

// Telegram: не больше 4096 символов на сообщение. Режем по строкам.
function splitMessage(text, limit) {
  const max = limit || 3800;
  if (text.length <= max) return [text];
  const parts = [];
  const lines = text.split('\n');
  let current = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if ((current + '\n' + line).length > max && current) {
      parts.push(current);
      current = line;
    } else {
      current = current ? current + '\n' + line : line;
    }
  }
  if (current) parts.push(current);
  return parts;
}

module.exports = {
  impactAllowed: impactAllowed,
  currencyAllowed: currencyAllowed,
  filterAllowed: filterAllowed,
  eventsForMskDay: eventsForMskDay,
  sortByTime: sortByTime,
  eventName: eventName,
  formatDigest: formatDigest,
  formatHolidayDigest: formatHolidayDigest,
  formatReminder: formatReminder,
  formatResults: formatResults,
  formatMissing: formatMissing,
  formatWeeklyDigest: formatWeeklyDigest,
  isHoliday: isHoliday,
  splitMessage: splitMessage,
  pluralMinutes: pluralMinutes
};
