// Отправка напоминаний. Вызывается расписанием Supabase каждые 10 минут (заголовок x-cron-secret)
// или приложением для проверки: POST {"code": "<код синхронизации>"} — тестовое уведомление себе.
// Подписка, время и ключи VAPID лежат в строке sync «код:push», их сохраняет приложение.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { shouldSend, summarize, buildMessage, localParts, isPushEndpoint } from './remind-core.mjs';

const APP_URL = 'https://slimmmmy.github.io/espanol-benidorm/';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, apikey, authorization' };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// deno-lint-ignore no-explicit-any
async function getRow(code: string): Promise<any> {
  const { data, error } = await db.from('sync').select('data').eq('code', code).maybeSingle();
  if (error) throw new Error(`чтение: ${error.message}`);
  return data ? data.data : null;
}

// deno-lint-ignore no-explicit-any
async function remind(code: string, push: any, force: string | null) {
  if (!push?.subscription || !push?.vapid) return { ok: false, error: 'Подписки нет.' };
  if (!isPushEndpoint(push.subscription.endpoint)) return { ok: false, error: 'Неизвестный адрес уведомлений.' };
  const now = Date.now();
  const state = (await getRow(`${code}:push-state`)) || {};
  const kinds = force ? [force] : ['morning', 'evening'].filter((k) => shouldSend(k, push, state, now));
  if (!kinds.length) return { ok: true, sent: [] };

  const summary = summarize((await getRow(code)) || {}, now, push.tz);
  const { date } = localParts(now, push.tz);
  const sent: string[] = [];
  let error = '';
  for (const kind of kinds) {
    const msg = buildMessage(kind, summary, Math.floor(now / 86400000));
    if (msg) {
      try {
        await webpush.sendNotification(push.subscription, JSON.stringify(msg), {
          TTL: 4 * 3600, urgency: 'normal',
          vapidDetails: { subject: APP_URL, publicKey: push.vapid.publicKey, privateKey: push.vapid.privateKey },
        });
        sent.push(kind);
        state.lastSent = new Date(now).toISOString();
        state.lastKind = kind;
        delete state.expired;
      } catch (e) {
        // deno-lint-ignore no-explicit-any
        const err = e as any;
        error = `Служба уведомлений ответила ${err.statusCode || ''} ${String(err.body || err.message).slice(0, 200)}`;
        console.error(kind, error);
        if (err.statusCode === 404 || err.statusCode === 410) state.expired = date;
        continue; // следующий запуск попробует ещё раз, пока не закрылось окно
      }
    }
    if (kind !== 'test') state[`last_${kind}`] = date;
  }
  const { error: we } = await db.from('sync').upsert({ code: `${code}:push-state`, data: state, updated_at: new Date(now).toISOString() });
  if (we) throw new Error(`запись: ${we.message}`);
  return error ? { ok: false, sent, error } : { ok: true, sent };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Нужен POST.' });
  try {
    const secret = req.headers.get('x-cron-secret');
    if (secret) {
      const { data: valid } = await db.rpc('check_remind_secret', { s: secret });
      if (valid !== true) return reply(401, { ok: false, error: 'Нет доступа.' });
      const { data: rows, error } = await db.from('sync').select('code, data').like('code', '%:push');
      if (error) throw new Error(error.message);
      let sent = 0, failed = 0;
      for (const r of rows || []) {
        try {
          const res = await remind(r.code.slice(0, -':push'.length), r.data, null);
          sent += res.sent?.length || 0;
          if (!res.ok) failed++;
        } catch (e) { failed++; console.error((e as Error).message); }
      }
      return reply(200, { ok: true, subscriptions: rows?.length || 0, sent, failed });
    }
    const body = await req.json().catch(() => ({}));
    const code = typeof body.code === 'string' ? body.code : '';
    if (!code) return reply(401, { ok: false, error: 'Нет доступа.' });
    const res = await remind(code, await getRow(`${code}:push`), 'test');
    return reply(res.ok ? 200 : 422, res);
  } catch (e) {
    console.error((e as Error).message);
    return reply(500, { ok: false, error: 'Внутренняя ошибка.' });
  }
});
