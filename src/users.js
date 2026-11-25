'use strict';

// Настройки пользователей бота (личные чаты): часовой пояс и тип новостей.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const USERS_FILE = path.join(ROOT, 'data', 'users.json');

const DEFAULT_USER = {
  utcOffsetMinutes: 0,
  newsType: 'all', // all = High + Medium + праздники; high = только High
  lastDaily: ''
};

let cache = null;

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

function load() {
  if (cache) return cache;
  try {
    if (!fs.existsSync(USERS_FILE)) {
      cache = {};
      return cache;
    }
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    cache = raw.trim() ? JSON.parse(raw) : {};
  } catch (e) {
    cache = {};
  }
  return cache;
}

function save() {
  ensureDir(path.dirname(USERS_FILE));
  const tmp = USERS_FILE + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(load(), null, 2), 'utf8');
  fs.renameSync(tmp, USERS_FILE);
}

function get(id) {
  const users = load();
  const key = String(id);
  const raw = users[key] || {};
  return {
    id: key,
    utcOffsetMinutes:
      raw.utcOffsetMinutes == null ? DEFAULT_USER.utcOffsetMinutes : Number(raw.utcOffsetMinutes),
    newsType: raw.newsType === 'high' ? 'high' : 'all',
    lastDaily: String(raw.lastDaily || '')
  };
}

function update(id, patch) {
  const users = load();
  const key = String(id);
  const user = get(key);
  const next = Object.assign({}, user, patch || {});
  users[key] = {
    utcOffsetMinutes: Number(next.utcOffsetMinutes) || 0,
    newsType: next.newsType === 'high' ? 'high' : 'all',
    lastDaily: String(next.lastDaily || '')
  };
  save();
  return get(key);
}

function all() {
  const users = load();
  return Object.keys(users).map(function (id) {
    return get(id);
  });
}

function resetCache() {
  cache = null;
}

module.exports = {
  USERS_FILE: USERS_FILE,
  DEFAULT_USER: DEFAULT_USER,
  get: get,
  update: update,
  all: all,
  resetCache: resetCache
};
