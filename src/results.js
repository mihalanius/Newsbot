'use strict';

// Группировка результатов по времени релиза (минуте события).

const RESULT_DELAY_MS = 5 * 60 * 1000; // результаты шлём через 5 минут после релиза
const RESULT_GRACE_MS = 2 * 60 * 1000; // +2 минуты, если не все факты ещё пришли

function groupReady(events, now, delayMs) {
  const delay = delayMs == null ? RESULT_DELAY_MS : delayMs;
  const buckets = {};

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const minute = Math.floor(ev.ms / 60000);
    if (!buckets[minute]) buckets[minute] = [];
    buckets[minute].push(ev);
  }

  // Готовность считаем от начала минуты релиза, а не от времени каждого события:
  // иначе события одной минуты (16:30:00 и 16:30:30) уходили бы двумя сообщениями.
  return Object.keys(buckets)
    .map(Number)
    .filter(function (minute) {
      return now >= minute * 60000 + delay;
    })
    .sort(function (a, b) {
      return a - b;
    })
    .map(function (minute) {
      return { minute: minute, events: buckets[minute] };
    });
}

module.exports = {
  RESULT_DELAY_MS: RESULT_DELAY_MS,
  RESULT_GRACE_MS: RESULT_GRACE_MS,
  groupReady: groupReady
};
