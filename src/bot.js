'use strict';

// Команды в личке бота: /start, /weekly_news, /daily_news, /set_utc,
// /utc_help, /set_news_type, /help + ежедневная рассылка в 09:00 по времени пользователя.

const fs = require('fs');
const path = require('path');

const calendar = require('./calendar');
const format = require('./format');
const telegram = require('./telegram');
const users = require('./users');
const util = require('./util');

const ROOT = path.resolve(__dirname, '..');
const BOT_STATE_FILE = path.join(ROOT, 'data', 'bot-state.json');

let updateOffset = 0;
let polling = false;
let started = false;
const pendingUtc = {};

function log() {
  const args = Array.prototype.slice.call(arguments);
  args.unshift('[bot]');
  args.unshift(new Date().toISOString());
  console.log.apply(console, args);
}

function loadState() {
  try {
    if (!fs.existsSync(BOT_STATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(BOT_STATE_FILE, 'utf8'));
    updateOffset = Number(raw.updateOffset) || 0;
  } catch (e) {
    updateOffset = 0;
  }
}

function saveState() {
  try {
    const dir = path.dirname(BOT_STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    fs.writeFileSync(BOT_STATE_FILE, JSON.stringify({ updateOffset: updateOffset }, null, 2), 'utf8');
  } catch (e) {
    log('не удалось сохранить offset:', e.message);
  }
}

function settingsFor(user) {
  return {
    impacts: user.newsType === 'high' ? ['High'] : ['High', 'Medium'],
    currencies: [],
    weeklyIncludeHolidays: user.newsType !== 'high',
    footer: ''
  };
}

function optionsFor(user) {
  return {
    offsetMinutes: user.utcOffsetMinutes,
    includeHolidays: user.newsType !== 'high'
  };
}

function newsTypeLabel(user) {
  return user.newsType === 'high'
    ? '🔴 только высокое влияние'
    : '🔴 + 🟡 + 🟢 (высокое, среднее, праздники)';
}

function welcomeText(user) {
  return (
    '<b>Добро пожаловать в Forex News Bot!</b>\n\n' +
    'Бот будет регулярно оповещать Вас о самых важных экономических новостях недели и дня.\n\n' +
    'Можно запросить события вручную, а можно получать ежедневный дайджест в <b>09:00</b> по вашему времени. ' +
    'Часовой пояс: <b>' +
    util.tzLabel(user.utcOffsetMinutes) +
    '</b> (по умолчанию UTC +0).\n\n' +
    '<b>Обозначения:</b>\n' +
    '🔴 — новость с возможным сильным влиянием на рынок\n' +
    '🟡 — новость с возможным средним влиянием\n' +
    '🟢 — незначительные новости или объявление о выходных\n\n' +
    '🗓 /weekly_news — новости недели\n' +
    '🗓 /daily_news — новости дня\n' +
    '🕐 /set_utc — установить часовой пояс\n' +
    '🕐 /utc_help — подсказка по часовому поясу\n' +
    '❗️ /set_news_type — тип получаемых новостей\n' +
    '❓ /help — помощь'
  );
}

function newsTypeKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '🔴 + 🟡 + 🟢 — все важные', callback_data: 'news:all' }],
      [{ text: '🔴 — только высокое влияние', callback_data: 'news:high' }]
    ]
  };
}

function utcHelpText() {
  return (
    '<b>Как узнать свой часовой пояс</b>\n\n' +
    'Нужно смещение от UTC. Примеры:\n' +
    '• Москва — UTC +3\n' +
    '• Киев — UTC +2 (зимой) / +3 (летом)\n' +
    '• Лондон — UTC +0 (зимой) / +1 (летом)\n' +
    '• Нью-Йорк — UTC −5 (зимой) / −4 (летом)\n' +
    '• Дубай — UTC +4\n' +
    '• Алматы — UTC +5\n\n' +
    'Пришлите: <code>/set_utc +3</code> или <code>/set_utc -5</code>, можно получасовые: <code>/set_utc +5:30</code>.'
  );
}

function parseCommand(text) {
  const m = /^\/([A-Za-z0-9_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(String(text || '').trim());
  if (!m) return null;
  return { cmd: m[1].toLowerCase(), args: (m[2] || '').trim() };
}

async function feed(ctx) {
  try {
    return await ctx.getEvents();
  } catch (e) {
    return { events: [], error: e.message };
  }
}

async function sendDaily(ctx, chatId, user) {
  const data = await feed(ctx);
  if (!data.events.length) {
    await ctx.reply(chatId, data.error ? 'Не удалось получить календарь, попробуйте позже.' : 'На сегодня событий нет.');
    return;
  }
  let text = format.formatDigest(data.events, ctx.now(), settingsFor(user), optionsFor(user));
  if (!text) text = format.formatHolidayDigest(data.events, ctx.now(), settingsFor(user), optionsFor(user));
  await ctx.reply(chatId, text || 'На сегодня событий нет.');
}

async function sendWeekly(ctx, chatId, user) {
  const data = await feed(ctx);
  if (!data.events.length) {
    await ctx.reply(chatId, data.error ? 'Не удалось получить календарь, попробуйте позже.' : 'На этой неделе событий нет.');
    return;
  }
  const text = format.formatWeeklyDigest(data.events, ctx.now(), settingsFor(user), optionsFor(user));
  await ctx.reply(chatId, text || 'На этой неделе событий нет.');
}

async function applyUtc(ctx, chatId, input) {
  const offset = util.parseUtcOffset(input);
  if (offset === null) {
    await ctx.reply(chatId, 'Не понял часовой пояс. Примеры: <code>/set_utc +3</code>, <code>/set_utc -5</code>, <code>/set_utc +5:30</code>.');
    return;
  }
  const user = ctx.users.update(chatId, { utcOffsetMinutes: offset });
  delete pendingUtc[String(chatId)];
  await ctx.reply(
    chatId,
    'Часовой пояс сохранён: <b>' +
      util.tzLabel(user.utcOffsetMinutes) +
      '</b>. Дайджест будет приходить в 09:00 по этому времени.'
  );
}

async function handleUpdate(update, ctx) {
  if (update && update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message && cb.message.chat ? cb.message.chat.id : cb.from.id;
    const data = String(cb.data || '');
    if (data === 'news:all' || data === 'news:high') {
      const user = ctx.users.update(chatId, { newsType: data === 'news:high' ? 'high' : 'all' });
      try {
        if (ctx.answerCallback) await ctx.answerCallback(cb.id, 'Сохранено');
      } catch (e) {
        /* не критично */
      }
      await ctx.reply(chatId, 'Тип новостей: <b>' + newsTypeLabel(user) + '</b>.');
    }
    return;
  }

  const msg = update && update.message;
  if (!msg || !msg.text) return;
  const chatId = msg.chat.id;
  const text = String(msg.text).trim();
  const user = ctx.users.get(chatId);
  const key = String(chatId);

  if (pendingUtc[key] && text.charAt(0) !== '/') {
    await applyUtc(ctx, chatId, text);
    return;
  }

  const parsed = parseCommand(text);
  if (!parsed) return;

  switch (parsed.cmd) {
    case 'start': {
      const today = util.partsAt(ctx.now(), user.utcOffsetMinutes).dateStr;
      const fresh = ctx.users.update(chatId, { lastDaily: today });
      await ctx.reply(chatId, welcomeText(fresh));
      return;
    }
    case 'help':
      await ctx.reply(chatId, welcomeText(user));
      return;
    case 'weekly_news':
      await sendWeekly(ctx, chatId, user);
      return;
    case 'daily_news':
      await sendDaily(ctx, chatId, user);
      return;
    case 'set_utc':
      if (parsed.args) await applyUtc(ctx, chatId, parsed.args);
      else {
        pendingUtc[key] = true;
        await ctx.reply(
          chatId,
          'Пришлите смещение от UTC: например <code>+3</code>, <code>-5</code> или <code>+5:30</code>.\n' +
            'Подсказка: /utc_help. Сейчас у вас <b>' +
            util.tzLabel(user.utcOffsetMinutes) +
            '</b>.'
        );
      }
      return;
    case 'utc_help':
      await ctx.reply(chatId, utcHelpText());
      return;
    case 'set_news_type':
      await ctx.reply(
        chatId,
        'Сейчас: <b>' +
          newsTypeLabel(user) +
          '</b>.\nВыберите, какие новости получать (и в дайджесте, и в /daily_news, /weekly_news):',
        newsTypeKeyboard()
      );
      return;
    default:
      await ctx.reply(chatId, 'Неизвестная команда. Список: /help');
  }
}

function buildContext(runtime) {
  const token = runtime.token;
  return {
    users: users,
    now: function () {
      return Date.now();
    },
    getEvents: function () {
      return calendar.getEvents();
    },
    reply: function (chatId, text, replyMarkup) {
      return telegram.sendMessage(text, { token: token, chatId: chatId, replyMarkup: replyMarkup });
    },
    answerCallback: function (id, text) {
      return telegram.answerCallbackQuery(id, text, token);
    }
  };
}

// Ежедневная рассылка: 09:00 по локальному времени каждого пользователя.
async function notifyDaily(ctx) {
  const data = await feed(ctx);
  if (!data.events.length) return;

  const list = ctx.users.all();
  for (let i = 0; i < list.length; i++) {
    const user = list[i];
    try {
      const p = util.partsAt(ctx.now(), user.utcOffsetMinutes);
      if (p.minutesOfDay < 9 * 60) continue;
      if (user.lastDaily === p.dateStr) continue;

      const text = format.formatDigest(data.events, ctx.now(), settingsFor(user), optionsFor(user));
      if (text) await ctx.reply(user.id, text);
      ctx.users.update(user.id, { lastDaily: p.dateStr });
      log('ежедневный дайджест отправлен пользователю ' + user.id);
    } catch (e) {
      log('ошибка ежедневной отправки ' + user.id + ': ' + e.message);
    }
  }
}

async function pollLoop(runtime) {
  if (polling) return;
  polling = true;
  const ctx = buildContext(runtime);
  try {
    const updates = await telegram.getUpdates(updateOffset, 25, runtime.token);
    if (Array.isArray(updates)) {
      for (let i = 0; i < updates.length; i++) {
        updateOffset = Math.max(updateOffset, updates[i].update_id + 1);
        try {
          await handleUpdate(updates[i], ctx);
        } catch (e) {
          log('ошибка обработки update: ' + e.message);
        }
      }
      if (updates.length) saveState();
    }
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (msg.indexOf('409') === -1 && msg.indexOf('timeout') === -1) {
      log('getUpdates: ' + msg);
    }
    await util.sleep(3000);
  } finally {
    polling = false;
    setTimeout(function () {
      pollLoop(runtime);
    }, 1000);
  }
}

function start(runtime) {
  if (started) return;
  if (!runtime || !runtime.token) {
    log('нет токена — команды отключены');
    return;
  }
  started = true;
  loadState();

  telegram.deleteWebhook(runtime.token).catch(function (e) {
    log('deleteWebhook: ' + e.message);
  });

  const ctx = buildContext(runtime);
  setTimeout(function () {
    pollLoop(runtime);
  }, 1000);

  setInterval(function () {
    notifyDaily(ctx).catch(function (e) {
      log('notifyDaily: ' + e.message);
    });
  }, 30 * 1000);
  setTimeout(function () {
    notifyDaily(ctx).catch(function (e) {
      log('notifyDaily: ' + e.message);
    });
  }, 4000);

  log('команды включены, опрос Telegram запущен');
}

module.exports = {
  start: start,
  handleUpdate: handleUpdate,
  notifyDaily: notifyDaily,
  buildWelcome: welcomeText,
  parseCommand: parseCommand,
  settingsFor: settingsFor,
  optionsFor: optionsFor
};
