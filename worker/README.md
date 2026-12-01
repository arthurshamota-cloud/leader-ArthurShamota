# Прокси для заявок: Cloudflare Worker → Telegram

Сайт статический (GitHub Pages), поэтому форма не может напрямую безопасно слать в Telegram —
токен бота был бы виден в коде страницы. Этот воркер принимает POST с формы и пересылает
заявку в Telegram, а токен хранится только в секретах Cloudflare.

## Что делает

- `POST /` с JSON `{name, phone, date, pack, comment, website}`
- проверяет поля (имя ≥ 2 символов, в телефоне 10–15 цифр, дата в формате `YYYY-MM-DD`)
- поле-ловушка `website` (его заполняют только боты) — такие запросы молча отбрасываются
- лимит: 5 заявок с одного IP за 10 минут
- шлёт сообщение в Telegram с кнопками «WhatsApp» и «Позвонить»

## Переменные окружения

| Имя | Тип | Значение |
|---|---|---|
| `TG_BOT_TOKEN` | Secret | токен от @BotFather |
| `TG_CHAT_ID` | Secret | id чата, куда приходят заявки |
| `ALLOWED_ORIGIN` | Variable (необязательно) | по умолчанию `https://arthurshamota-cloud.github.io` |

## Деплой через дашборд (без CLI)

1. https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Worker**.
2. Имя воркера, например `lead-proxy` → **Deploy**.
3. **Edit code** → удалить шаблон → вставить содержимое `worker.js` → **Deploy**.
4. **Settings → Variables and Secrets** → добавить `TG_BOT_TOKEN` и `TG_CHAT_ID` как **Secret** → **Deploy**.
5. URL вида `https://lead-proxy.<субадрес>.workers.dev` — вписать в `LEAD_ENDPOINT` в `index.html`.

## Деплой через CLI

```bash
npx wrangler deploy worker.js --name lead-proxy
npx wrangler secret put TG_BOT_TOKEN
npx wrangler secret put TG_CHAT_ID
```

## Проверка

```bash
curl -X POST https://lead-proxy.<субадрес>.workers.dev/ \
  -H "Content-Type: application/json" \
  -d '{"name":"Тест","phone":"+79001112233","date":"2026-06-20","pack":"Классический"}'
```

Ожидаемый ответ: `{"ok":true}` и сообщение в Telegram.
