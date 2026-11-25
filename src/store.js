'use strict';

// Лёгкая версия сохраняемого состояния.
//
// Отличие от ТЗ: вместо массивов reminded/reported — объекты {ключ: время_ms}.
// Так можно чистить старые записи и не терять события около полуночи.
// digestSent/digestDay — дайджест ровно один раз за календарный день МСК.

const fs = require('fs');
const path = require('path');

const KEEP_MS = 3 * 24 * 60 * 60 * 1000; // храним отметки 3 суток

function emptyState() {
  return {
    digestDay: '',
    digestSent: false,
    weeklyDigestWeek: '',
    weeklyDigestSent: false,
    reminded: {},
    reported: {},
    lastError: '',
    watchdogSentAt: 0
  };
}

function normalize(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  state.digestDay = String(raw.digestDay || '');
  state.digestSent = raw.digestSent === true;
  state.weeklyDigestWeek = String(raw.weeklyDigestWeek || '');
  state.weeklyDigestSent = raw.weeklyDigestSent === true;
  state.reminded = raw.reminded && typeof raw.reminded === 'object' ? raw.reminded : {};
  state.reported = raw.reported && typeof raw.reported === 'object' ? raw.reported : {};
  state.lastError = String(raw.lastError || '');
  state.watchdogSentAt = Number(raw.watchdogSentAt) || 0;
  return state;
}

function prune(state, now) {
  const limit = now - KEEP_MS;
  ['reminded', 'reported'].forEach(function (kind) {
    const map = state[kind];
    Object.keys(map).forEach(function (key) {
      if (!(Number(map[key]) > limit)) delete map[key];
    });
  });
  return state;
}

function load(file) {
  try {
    if (!fs.existsSync(file)) return emptyState();
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return emptyState();
    return prune(normalize(JSON.parse(raw)), Date.now());
  } catch (e) {
    return emptyState();
  }
}

function ensureDir(dir) {
  if (!dir || fs.existsSync(dir)) return;
  const parent = path.dirname(dir);
  if (parent && parent !== dir) ensureDir(parent);
  try {
    fs.mkdirSync(dir);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}

function save(file, state) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(prune(state, Date.now()), null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function mark(state, kind, key, now) {
  if (!state[kind] || typeof state[kind] !== 'object') state[kind] = {};
  state[kind][key] = Number(now) || Date.now();
}

function isMarked(state, kind, key) {
  return !!(state[kind] && state[kind][key]);
}

module.exports = {
  emptyState: emptyState,
  load: load,
  save: save,
  mark: mark,
  isMarked: isMarked,
  prune: prune
};
