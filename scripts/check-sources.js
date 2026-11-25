'use strict';

// Проверка источников на сервере: фид FF и HTML с фактами.
// Запуск: node scripts/check-sources.js [YYYY-MM-DD]

const calendar = require('../src/calendar');
const details = require('../src/details');
const util = require('../src/util');

(async function () {
  const dateArg = process.argv[2] || util.mskDateStr(Date.now());

  const feed = await calendar.getEvents({ force: true });
  console.log('feed: events=' + feed.events.length + ' error=' + (feed.error || 'нет'));

  try {
    const actuals = await details.getActuals(dateArg);
    console.log(
      'факты [' + actuals.source + '] ' + dateArg + ': events=' + actuals.list.length + ' — доступны'
    );
    const withActual = actuals.list.filter(function (e) { return e.actual; });
    console.log('с фактом=' + withActual.length);
  } catch (e) {
    console.log('факты ' + dateArg + ': ОШИБКА — ' + e.message);
  }
})().catch(function (e) {
  console.error('FATAL: ' + e.message);
  process.exit(1);
});
