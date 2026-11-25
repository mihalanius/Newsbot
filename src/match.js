'use strict';

// Сопоставление событий Forex Factory (расписание) с событиями TradingView (факты).
// Названия у источников разные: "Core PCE Price Index m/m" vs "Core PCE Price Index MoM",
// "Prelim GDP q/q" vs "GDP Growth Rate QoQ 2nd Est" и т.п.
// Нормализуем названия до токенов и сравниваем по Жаккару + совпадению прогноза/предыдущего.

const util = require('./util');

const STOP_WORDS = {
  the: 1, of: 1, and: 1, for: 1, a: 1, in: 1, to: 1,
  sa: 1, nsa: 1, prov: 1, s: 1, cb: 1
};

function tokens(title) {
  let s = String(title || '').toLowerCase();
  s = s.replace(/\b(2nd|1st|3rd)\s+est\b/g, ' prelim ');
  s = s.replace(/\bprel\b|\bprelim\b/g, ' prelim ');
  s = s.replace(/\bfed interest rate decision\b/g, ' federal funds rate ');
  s = s.replace(/\bgdp growth rate\b/g, ' gdp ');
  s = s.replace(/\binflation rate\b/g, ' cpi ');
  s = s.replace(/\bex\s+transp(ortation)?\b/g, ' core ');
  s = s.replace(/\bex\s+defense\b/g, ' defense ');
  s = s.replace(/\binitial\s+jobless\s+claims\b/g, ' unemployment claims ');
  s = s.replace(/\bjobless\s+claims\b/g, ' unemployment claims ');
  s = s.replace(/s\s*&\s*p\s+global/g, ' ');
  s = s.replace(/\bsp\s+global\b/g, ' ');
  s = s.replace(/m\/m/g, ' mm ');
  s = s.replace(/q\/q/g, ' qq ');
  s = s.replace(/y\/y/g, ' yy ');
  s = s.replace(/\bmom\b/g, ' mm ');
  s = s.replace(/\bqoq\b/g, ' qq ');
  s = s.replace(/\byoy\b/g, ' yy ');
  s = s.replace(/\brate\b|\bgrowth\b/g, ' ');
  s = s.replace(/[^a-z0-9%]+/g, ' ');

  const out = [];
  s.split(' ').forEach(function (w) {
    if (!w || STOP_WORDS[w]) return;
    if (out.indexOf(w) === -1) out.push(w);
  });
  out.sort();
  return out;
}

function similarity(a, b) {
  const setB = {};
  b.forEach(function (w) {
    setB[w] = 1;
  });
  let inter = 0;
  a.forEach(function (w) {
    if (setB[w]) inter++;
  });
  const union = a.length + b.length - inter;
  return union ? inter / union : 0;
}

function valuesEqual(a, b) {
  const x = util.parseValue(a);
  const y = util.parseValue(b);
  return x !== null && y !== null && Math.abs(x - y) < 1e-9;
}

// Возвращает { item, sim, score } лучшего кандидата или null.
function findBest(ev, list) {
  if (!ev || !Array.isArray(list)) return null;
  const et = tokens(ev.title);
  let best = null;
  let second = -1;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    if (item.currency !== ev.currency) continue;
    if (Math.abs(item.ms - ev.ms) > 120000) continue;

    const sim = similarity(et, tokens(item.title));
    if (sim < 0.5) continue;

    let valueMatches = 0;
    if (valuesEqual(item.forecast, ev.forecast)) valueMatches++;
    if (valuesEqual(item.previous, ev.previous)) valueMatches++;

    let score = sim * 3 + valueMatches;

    if (!best || score > best.score) {
      if (best) second = best.score;
      best = { item: item, sim: sim, score: score, valueMatches: valueMatches };
    } else if (score > second) {
      second = score;
    }
  }

  if (!best) return null;
  // Слабое совпадение названий принимаем только при совпавшем прогнозе/предыдущем,
  // иначе легко спутать, например, «Prelim GDP Price Index» и «GDP Growth Rate».
  if (best.sim < 0.75 && best.valueMatches === 0) return null;
  // Если второй кандидат почти так же хорош — не рискуем, лучше пропустить.
  if (second >= 0 && best.score - second < 0.1) return null;
  return best;
}

module.exports = {
  tokens: tokens,
  similarity: similarity,
  valuesEqual: valuesEqual,
  findBest: findBest
};
