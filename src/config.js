'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SETTINGS_FILE = path.join(ROOT, 'config', 'settings.json');
const STATE_FILE = path.join(ROOT, 'data', 'state.json');
const ENV_FILE = path.join(ROOT, '.env');

const ALLOWED_IMPACTS = ['High', 'Medium', 'Low', 'Holiday'];
const ALLOWED_CURRENCIES = ['USD', 'EUR', 'GBP', 'AUD', 'JPY', 'CAD', 'CHF', 'CNY', 'NZD'];

const DEFAULTS = {
  digestTime: '09:00',
  timezone: 'Europe/Moscow',
  impacts: ['High', 'Medium'],
  currencies: ALLOWED_CURRENCIES.slice(),
  reminderMinutes: 15,
  sendResults: true,
  sendMissingActual: false,
  digestCatchUpHours: 3,
  weeklyDigestEnabled: true,
  weeklyDigestTime: '09:00',
  weeklyDigestCatchUpHours: 6,
  weeklyIncludeHolidays: true,
  quietHours: null,
  footer: ''
};

let envLoaded = false;

function loadEnvFile(file) {
  const target = file || ENV_FILE;
  if (!fs.existsSync(target)) return;
  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line || line.charAt(0) === '#') continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (!key) continue;
    if (
      (value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') ||
      (value.charAt(0) === "'" && value.charAt(value.length - 1) === "'")
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function loadEnv() {
  if (envLoaded) return;
  envLoaded = true;
  loadEnvFile(ENV_FILE);
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function canonicalImpact(value) {
  const s = String(value || '').trim();
  for (let i = 0; i < ALLOWED_IMPACTS.length; i++) {
    if (ALLOWED_IMPACTS[i].toLowerCase() === s.toLowerCase()) return ALLOWED_IMPACTS[i];
  }
  return null;
}

function canonicalCurrency(value) {
  const s = String(value || '').trim().toUpperCase();
  return ALLOWED_CURRENCIES.indexOf(s) === -1 ? null : s;
}

// Проверка и нормализация настроек. Бросает Error с понятным текстом.
function normalizeSettings(input, base) {
  const src = input || {};
  const out = Object.assign(clone(base || DEFAULTS), {});

  if (src.digestTime !== undefined) {
    const value = String(src.digestTime).trim();
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new Error('digestTime должен быть в формате HH:MM (например 08:00)');
    }
    out.digestTime = value.length === 4 ? '0' + value : value;
  }

  if (src.impacts !== undefined) {
    if (!Array.isArray(src.impacts)) throw new Error('impacts должен быть массивом');
    const impacts = [];
    for (let i = 0; i < src.impacts.length; i++) {
      const impact = canonicalImpact(src.impacts[i]);
      if (!impact) throw new Error('Неизвестная важность: ' + src.impacts[i]);
      if (impacts.indexOf(impact) === -1) impacts.push(impact);
    }
    if (!impacts.length) throw new Error('Выберите хотя бы одну важность (High / Medium)');
    out.impacts = impacts;
  }

  if (src.currencies !== undefined) {
    if (!Array.isArray(src.currencies)) throw new Error('currencies должен быть массивом');
    const currencies = [];
    for (let i = 0; i < src.currencies.length; i++) {
      const currency = canonicalCurrency(src.currencies[i]);
      if (!currency) throw new Error('Неизвестная валюта: ' + src.currencies[i]);
      if (currencies.indexOf(currency) === -1) currencies.push(currency);
    }
    out.currencies = currencies;
  }

  if (src.reminderMinutes !== undefined) {
    const n = Number(src.reminderMinutes);
    if (!isFinite(n) || n < 1 || n > 120) throw new Error('reminderMinutes: число от 1 до 120');
    out.reminderMinutes = Math.round(n);
  }

  if (src.sendResults !== undefined) out.sendResults = src.sendResults === true;
  if (src.sendMissingActual !== undefined) out.sendMissingActual = src.sendMissingActual === true;

  if (src.digestCatchUpHours !== undefined) {
    const n = Number(src.digestCatchUpHours);
    if (!isFinite(n) || n < 0 || n > 24) throw new Error('digestCatchUpHours: число от 0 до 24');
    out.digestCatchUpHours = Math.round(n);
  }

  if (src.weeklyDigestEnabled !== undefined) out.weeklyDigestEnabled = src.weeklyDigestEnabled === true;

  if (src.weeklyDigestTime !== undefined) {
    const value = String(src.weeklyDigestTime).trim();
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new Error('weeklyDigestTime должен быть в формате HH:MM (например 09:00)');
    }
    out.weeklyDigestTime = value.length === 4 ? '0' + value : value;
  }

  if (src.weeklyDigestCatchUpHours !== undefined) {
    const n = Number(src.weeklyDigestCatchUpHours);
    if (!isFinite(n) || n < 0 || n > 24) throw new Error('weeklyDigestCatchUpHours: число от 0 до 24');
    out.weeklyDigestCatchUpHours = Math.round(n);
  }

  if (src.weeklyIncludeHolidays !== undefined) {
    out.weeklyIncludeHolidays = src.weeklyIncludeHolidays === true;
  }

  if (src.quietHours !== undefined) {
    if (src.quietHours === null) {
      out.quietHours = null;
    } else {
      if (!Array.isArray(src.quietHours) || src.quietHours.length !== 2) {
        throw new Error('quietHours: null или [с_часа, по_час]');
      }
      const from = Number(src.quietHours[0]);
      const to = Number(src.quietHours[1]);
      if (!isFinite(from) || !isFinite(to) || from < 0 || from > 23 || to < 0 || to > 23) {
        throw new Error('quietHours: часы от 0 до 23');
      }
      out.quietHours = [Math.round(from), Math.round(to)];
    }
  }

  if (src.footer !== undefined) {
    const footer = String(src.footer).trim();
    if (footer.length > 120) throw new Error('footer: не длиннее 120 символов');
    out.footer = footer;
  }

  return out;
}

function readSettingsFile() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return {};
  }
}

function loadSettings() {
  loadEnv();
  let loaded = {};
  try {
    loaded = readSettingsFile();
  } catch (e) {
    loaded = {};
  }
  return normalizeSettings(loaded, DEFAULTS);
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

function saveSettings(input) {
  const current = loadSettings();
  const next = normalizeSettings(input, current);
  ensureDir(path.dirname(SETTINGS_FILE));
  const tmp = SETTINGS_FILE + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, SETTINGS_FILE);
  return next;
}

function getRuntime() {
  loadEnv();
  const token = String(process.env.TELEGRAM_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHANNEL_ID || '').trim();
  const port = Number(process.env.WEB_PORT) || 3005;
  const dryRunEnv = String(process.env.DRY_RUN || '').trim() === '1';
  return {
    token: token,
    chatId: chatId,
    port: port,
    dryRun: dryRunEnv || !token || !chatId
  };
}

function stateFile() {
  return STATE_FILE;
}

module.exports = {
  ROOT: ROOT,
  SETTINGS_FILE: SETTINGS_FILE,
  STATE_FILE: STATE_FILE,
  ENV_FILE: ENV_FILE,
  ALLOWED_IMPACTS: ALLOWED_IMPACTS,
  ALLOWED_CURRENCIES: ALLOWED_CURRENCIES,
  DEFAULTS: DEFAULTS,
  loadEnv: loadEnv,
  loadSettings: loadSettings,
  saveSettings: saveSettings,
  normalizeSettings: normalizeSettings,
  getRuntime: getRuntime,
  stateFile: stateFile
};
