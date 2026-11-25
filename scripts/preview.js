'use strict';

// Предпросмотр сообщений без отправки в Telegram.
// Запуск: node scripts/preview.js

const calendar = require('../src/calendar');
const config = require('../src/config');
const format = require('../src/format');

(async function () {
  const settings = config.loadSettings();
  const feed = await calendar.getEvents({ force: true });
  console.log('источник=' + (feed.source || '—') + ' событий=' + feed.events.length + ' ошибка=' + (feed.error || 'нет'));
  console.log('\n=== ДНЕВНОЙ ДАЙДЖЕСТ ===\n');
  console.log(format.formatDigest(feed.events, Date.now(), settings) || '(нет событий)');
  console.log('\n=== НЕДЕЛЬНЫЙ ДАЙДЖЕСТ ===\n');
  console.log(format.formatWeeklyDigest(feed.events, Date.now(), settings) || '(нет событий)');
})().catch(function (e) {
  console.error('FATAL: ' + e.message);
  process.exit(1);
});
