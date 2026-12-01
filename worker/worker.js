/**
 * Cloudflare Worker: приём заявок с сайта → уведомление в Telegram.
 *
 * Секреты (Settings → Variables and Secrets):
 *   TG_BOT_TOKEN  — токен бота от @BotFather
 *   TG_CHAT_ID    — id чата/канала, куда падают заявки
 *
 * Необязательная переменная:
 *   ALLOWED_ORIGIN — источник, которому разрешены запросы
 *                    (по умолчанию https://arthurshamota-cloud.github.io)
 */

const DEFAULT_ORIGIN = 'https://arthurshamota-cloud.github.io';
const PACKS = ['Ещё не решили', 'Камерный', 'Классический', 'Премиум', 'Другое мероприятие'];
const TG_API = 'https://api.telegram.org';

const hits = new Map(); // best-effort лимит в пределах одного изолята
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 10;

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
  const ok = origin === allowed || origin === DEFAULT_ORIGIN || origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1');
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function reply(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
  });
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function moscowTime(date) {
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
  return fmt.format(date).replace(',', '');
}

function isLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  hits.set(ip, list);
  return list.length >= MAX_HITS;
}

function recordHit(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method === 'GET') return reply({ ok: true, service: 'lead-worker', hint: 'POST JSON here' }, 200, cors);
    if (request.method !== 'POST') return reply({ ok: false, error: 'method_not_allowed' }, 405, cors);
    if (url.pathname !== '/' && url.pathname !== '') return reply({ ok: false, error: 'not_found' }, 404, cors);

    if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) {
      return reply({ ok: false, error: 'server_not_configured' }, 500, cors);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isLimited(ip)) return reply({ ok: false, error: 'too_many_requests' }, 429, cors);

    let data;
    try {
      data = await request.json();
    } catch {
      return reply({ ok: false, error: 'bad_json' }, 400, cors);
    }
    if (!data || typeof data !== 'object') return reply({ ok: false, error: 'bad_payload' }, 400, cors);

    // ловушка для ботов: поле должно остаться пустым
    if (data.website) return reply({ ok: true }, 200, cors);

    const name = String(data.name || '').trim().slice(0, 80);
    const phone = String(data.phone || '').trim().slice(0, 30);
    const date = String(data.date || '').trim().slice(0, 10);
    const pack = String(data.pack || '').trim().slice(0, 40);
    const comment = String(data.comment || '').trim().slice(0, 500);
    const digits = phone.replace(/\D/g, '');

    if (name.length < 2) return reply({ ok: false, error: 'bad_name' }, 422, cors);
    if (digits.length < 10 || digits.length > 15) return reply({ ok: false, error: 'bad_phone' }, 422, cors);
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return reply({ ok: false, error: 'bad_date' }, 422, cors);

    const prettyDate = date
      ? date.split('-').reverse().join('.')
      : 'не выбрана';

    const lines = [
      '🎉 <b>Новая заявка с сайта</b>',
      '',
      `👤 <b>Имя:</b> ${esc(name)}`,
      `📞 <b>Телефон:</b> ${esc(phone)}`,
      `📅 <b>Дата свадьбы:</b> ${esc(prettyDate)}`,
      `💍 <b>Пакет:</b> ${esc(PACKS.includes(pack) ? pack : pack || 'не указан')}`,
    ];
    if (comment) lines.push(`💬 <b>Комментарий:</b> ${esc(comment)}`);
    lines.push('', `🕒 ${moscowTime(new Date())} (МСК)`);

    const waNumber = digits.length === 11 && digits.startsWith('7') ? digits : digits.length === 11 && digits.startsWith('8') ? '7' + digits.slice(1) : digits;
    // Telegram разрешает в inline-кнопках только http(s)/tg-ссылки, поэтому tel: не годится.
    const keyboard = {
      inline_keyboard: [[
        { text: '💬 Написать в WhatsApp', url: `https://wa.me/${waNumber}` },
      ]],
    };

    let tg;
    try {
      tg = await fetch(`${TG_API}/bot${env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TG_CHAT_ID,
          text: lines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: keyboard,
        }),
      });
    } catch {
      return reply({ ok: false, error: 'telegram_unreachable' }, 502, cors);
    }

    if (!tg.ok) {
      const detail = await tg.text().catch(() => '');
      return reply({ ok: false, error: 'telegram_error', detail: detail.slice(0, 300) }, 502, cors);
    }

    recordHit(ip);
    return reply({ ok: true }, 200, cors);
  },
};
