#!/usr/bin/env python3
"""Загружает страницу Forex Factory как браузер Chrome (curl_cffi) и печатает HTML.

Используется из Node (src/details.js) вместо обычного HTTPS-запроса:
Cloudflare отдаёт 403 на TLS-отпечаток Node/curl, а curl_cffi представляется Chrome.

Запуск: python3 scripts/ff_fetch.py "https://www.forexfactory.com/calendar?day=today"
"""

import sys

try:
    from curl_cffi import requests
except Exception as exc:  # noqa: BLE001
    sys.stderr.write("curl_cffi is not installed: %s\n" % exc)
    sys.exit(1)

HEADERS = {
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
    "cache-control": "no-cache",
    "pragma": "no-cache",
    "referer": "https://www.forexfactory.com/",
}


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write("usage: ff_fetch.py URL\n")
        return 2

    url = sys.argv[1]
    try:
        response = requests.get(url, impersonate="chrome", headers=HEADERS, timeout=30)
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write("request error: %s\n" % exc)
        return 1

    if response.status_code != 200:
        sys.stderr.write("HTTP %s\n" % response.status_code)
        return 1

    sys.stdout.buffer.write(response.content)
    return 0


if __name__ == "__main__":
    sys.exit(main())
