'use strict';

// Что бот отправит в ближайшее время: следующие High/Medium события.
// Запуск: node scripts/upcoming.js [сколько_показать]

const calendar = require('../src/calendar');
const util = require('../src/util');

(async function () {
  const limit = Number(process.argv[2]) || 12;
  const feed = await calendar.getEvents({ force: true });
  console.log('источник=' + (feed.source || '—') + ' событий=' + feed.events.length + ' ошибка=' + (feed.error || 'нет'));

  const now = Date.now();
  const list = feed.events
    .filter(function (ev) {
      return (ev.impact === 'High' || ev.impact === 'Medium') && ev.ms > now;
    })
    .slice(0, limit);

  if (!list.length) {
    console.log('впереди нет High/Medium событий');
    return;
  }

  list.forEach(function (ev) {
    console.log(
      util.formatDateRu(ev.ms) +
        ' ' +
        util.mskParts(ev.ms).timeStr +
        ' | ' +
        ev.currency +
        ' | ' +
        ev.impact +
        ' | ' +
        ev.title
    );
  });
})().catch(function (e) {
  console.error('FATAL: ' + e.message);
  process.exit(1);
});
