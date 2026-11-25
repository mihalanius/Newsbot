'use strict';

const https = require('https');

// Отправка сообщения в Telegram без внешних библиотек.
// Токен и chat_id приходят из .env (config.getRuntime()).
function sendMessage(text, options) {
  const opts = options || {};
  const token = opts.token;
  const chatId = opts.chatId;
  if (!token) return Promise.reject(new Error('TELEGRAM_TOKEN не задан в .env'));
  if (!chatId) return Promise.reject(new Error('TELEGRAM_CHANNEL_ID не задан в .env'));

  const payload = JSON.stringify({
    chat_id: chatId,
    text: text,
    parse_mode: 'HTML',
    disable_web_page_preview: true
  });

  return new Promise(function (resolve, reject) {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: 'api.telegram.org',
        port: 443,
        path: '/bot' + token + '/sendMessage',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 20000
      },
      function (res) {
        const chunks = [];
        res.on('data', function (c) {
          chunks.push(c);
        });
        res.on('end', function () {
          const body = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = JSON.parse(body);
          } catch (e) {
            // оставим null
          }
          if (data && data.ok) {
            resolve(data.result || {});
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
    req.write(payload);
    req.end();
  });
}

module.exports = {
  sendMessage: sendMessage
};
