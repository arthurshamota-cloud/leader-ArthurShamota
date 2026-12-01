/**
 * Деплой Cloudflare Worker без wrangler — напрямую через API v4.
 *
 * Использование (PowerShell):
 *   $env:CF_API_TOKEN = "..."; $env:CF_SUBDOMAIN = "arthurshamota"
 *   node deploy.mjs
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const API = 'https://api.cloudflare.com/client/v4';
const SCRIPT_NAME = process.env.CF_SCRIPT_NAME || 'lead-proxy';
const SUBDOMAIN = process.env.CF_SUBDOMAIN || 'arthurshamota';
const TOKEN = process.env.CF_API_TOKEN;
const TG_TOKEN = process.env.TG_BOT_TOKEN;
const TG_CHAT = process.env.TG_CHAT_ID;

if (!TOKEN) {
  console.error('Нет CF_API_TOKEN');
  process.exit(1);
}
if (!TG_TOKEN || !TG_CHAT) {
  console.error('Нет TG_BOT_TOKEN / TG_CHAT_ID');
  process.exit(1);
}

const headers = { Authorization: `Bearer ${TOKEN}` };

async function api(pathname, init = {}) {
  const res = await fetch(API + pathname, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok || json.success === false) {
    const err = new Error(`API ${pathname} -> ${res.status}`);
    err.detail = json;
    throw err;
  }
  return json.result;
}

const step = (msg) => console.log('  ' + msg);

// 1. аккаунт
const accounts = await api('/accounts?per_page=50');
if (!accounts.length) throw new Error('Токен не видит ни одного аккаунта');
const account = accounts[0];
step(`аккаунт: ${account.name} (${account.id})`);

// 2. workers.dev-субадрес
let sub;
try {
  sub = await api(`/accounts/${account.id}/workers/subdomain`);
} catch (e) {
  sub = null;
}
if (!sub || !sub.subdomain) {
  step(`создаю workers.dev субадрес: ${SUBDOMAIN}`);
  try {
    sub = await api(`/accounts/${account.id}/workers/subdomain`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subdomain: SUBDOMAIN }),
    });
  } catch (e) {
    step('не удалось задать субадрес: ' + JSON.stringify(e.detail?.errors || e.message));
  }
}
const accountSub = sub?.subdomain || SUBDOMAIN;
step(`субадрес: ${accountSub}.workers.dev`);

// 3. загрузка кода
const here = path.dirname(fileURLToPath(import.meta.url));
const code = await readFile(path.join(here, 'worker.js'), 'utf8');

const form = new FormData();
const metadata = JSON.stringify({
  main_module: 'worker.js',
  compatibility_date: '2025-11-01',
  bindings: [],
});
form.append('metadata', new Blob([metadata], { type: 'application/json' }), 'metadata.json');
form.append(
  'worker.js',
  new Blob([code], { type: 'application/javascript+module' }),
  'worker.js',
);

await api(`/accounts/${account.id}/workers/scripts/${SCRIPT_NAME}`, {
  method: 'PUT',
  body: form,
});
step(`код загружен: ${SCRIPT_NAME}`);

// 4. секреты
for (const [name, text] of [['TG_BOT_TOKEN', TG_TOKEN], ['TG_CHAT_ID', TG_CHAT]]) {
  await api(`/accounts/${account.id}/workers/scripts/${SCRIPT_NAME}/secrets`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, text, type: 'secret_text' }),
  });
  step(`секрет установлен: ${name}`);
}

// 5. включаем workers.dev
try {
  await api(`/accounts/${account.id}/workers/scripts/${SCRIPT_NAME}/subdomain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, previews_enabled: false }),
  });
  step('workers.dev включён');
} catch (e) {
  step('subdomain API: ' + JSON.stringify(e.detail?.errors || e.message));
}

const url = `https://${SCRIPT_NAME}.${accountSub}.workers.dev`;
console.log('\nURL: ' + url);
console.log('ACCOUNT_ID: ' + account.id);

// 6. самопроверка
await new Promise((r) => setTimeout(r, 3000));
try {
  const res = await fetch(url);
  console.log(`проверка: HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
} catch (e) {
  console.log('проверка не прошла сразу (нормально, DNS может обновиться): ' + e.message);
}
