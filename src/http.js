'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const url = require('url');

// Простой GET без зависимостей: редиректы, таймаут, распаковка gzip/deflate.
// Возвращает { status, headers, body } — body строка.
function request(rawUrl, options) {
  const opts = options || {};
  const headers = opts.headers || {};
  const timeoutMs = opts.timeoutMs || 20000;
  const maxRedirects = opts.maxRedirects == null ? 3 : opts.maxRedirects;
  const redirectsLeft = maxRedirects;

  return new Promise(function (resolve, reject) {
    function go(currentUrl, left) {
      let parsed;
      try {
        parsed = url.parse(currentUrl);
      } catch (e) {
        reject(new Error('Некорректный URL: ' + currentUrl));
        return;
      }
      const lib = parsed.protocol === 'http:' ? http : https;
      const req = lib.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
          path: parsed.path,
          method: 'GET',
          headers: headers,
          timeout: timeoutMs
        },
        function (res) {
          const status = res.statusCode || 0;
          if (status >= 300 && status < 400 && res.headers.location && left > 0) {
            const next = url.resolve(currentUrl, res.headers.location);
            res.resume();
            go(next, left - 1);
            return;
          }
          const chunks = [];
          res.on('data', function (chunk) {
            chunks.push(chunk);
          });
          res.on('end', function () {
            let buf = Buffer.concat(chunks);
            const enc = String(res.headers['content-encoding'] || '').toLowerCase();
            try {
              if (enc === 'gzip') buf = zlib.gunzipSync(buf);
              else if (enc === 'deflate') buf = zlib.inflateSync(buf);
            } catch (e) {
              // оставим как есть — пусть вызывающий код увидит мусор и пожалуется
            }
            resolve({
              status: status,
              headers: res.headers,
              body: buf.toString('utf8')
            });
          });
        }
      );

      req.on('timeout', function () {
        req.destroy(new Error('Таймаут запроса (' + timeoutMs + ' мс): ' + currentUrl));
      });
      req.on('error', function (err) {
        reject(err);
      });
      req.end();
    }

    go(rawUrl, redirectsLeft);
  });
}

module.exports = {
  request: request
};
