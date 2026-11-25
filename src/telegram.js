'use strict';

const https = require('https');

// Обёртка над Telegram Bot API без внешних библиотек.
function api(method, payload, token, timeoutMs) {
  if (!token) return Promise.reject(new Error('TELEGRAM_TOKEN не задан в .env'));
  const body = JSON.stringify(payload || {});
  const timeout = timeoutMs || 20000;

  return new Promise(function (resolve, reject) {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: 'api.telegram.org',
        port: 443,
        path: '/bot' + token + '/' + method,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: timeout
      },
      function (res) {
        const chunks = [];
        res.on('data', function (c) {
          chunks.push(c);
        });
        res.on('end', function () {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = JSON.parse(raw);
          } catch (e) {
            // оставим null
          }
          if (data && data.ok) {
            resolve(data.result);
            return;
          }
          const desc = data && data.description ? data.description : 'HTTP ' + res.statusCode;
          reject(new Error('Telegram: ' + desc));
        });
      }
    );

    req.on('timeout', function () {
      req.destroy(new Error('Telegram: таймаут запроса'));
    });
    req.on('error', function (err) {
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

function sendMessage(text, options) {
  const opts = options || {};
  if (!opts.chatId) return Promise.reject(new Error('Не задан chat_id'));

  const payload = {
    chat_id: opts.chatId,
    text: text,
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };
  if (opts.replyMarkup) payload.reply_markup = opts.replyMarkup;
  return api('sendMessage', payload, opts.token);
}

function getUpdates(offset, timeoutSec, token) {
  return api(
    'getUpdates',
    {
      offset: offset || 0,
      timeout: timeoutSec || 25,
      allowed_updates: ['message', 'callback_query']
    },
    token,
    ((timeoutSec || 25) + 15) * 1000
  );
}

function answerCallbackQuery(id, text, token) {
  return api(
    'answerCallbackQuery',
    { callback_query_id: id, text: text || '' },
    token,
    10000
  );
}

function deleteWebhook(token) {
  return api('deleteWebhook', {}, token, 10000);
}

module.exports = {
  api: api,
  sendMessage: sendMessage,
  getUpdates: getUpdates,
  answerCallbackQuery: answerCallbackQuery,
  deleteWebhook: deleteWebhook
};
