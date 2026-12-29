-- Облачная синхронизация и напоминания.
-- Таблица закрыта для клиента целиком: строку можно прочитать или записать только функциями,
-- зная её код. Одного ключа API мало, чтобы перечислить или прочитать чужие строки.
create table public.sync (
  code text primary key,
  data jsonb,
  updated_at timestamptz not null default now()
);
alter table public.sync enable row level security;
revoke all on public.sync from anon, authenticated;

create function public.sync_get(p_code text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$ select data from public.sync where code = p_code $$;

create function public.sync_put(p_code text, p_data jsonb) returns void
  language sql security definer set search_path = ''
  as $$
    insert into public.sync (code, data, updated_at) values (p_code, p_data, now())
    on conflict (code) do update set data = excluded.data, updated_at = excluded.updated_at
  $$;
revoke all on function public.sync_get(text), public.sync_put(text, jsonb) from public, authenticated;
grant execute on function public.sync_get(text), public.sync_put(text, jsonb) to anon, service_role;

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Общий секрет расписания и функции remind; создаётся здесь и наружу не выходит.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'remind_cron');

create function public.check_remind_secret(s text) returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from vault.decrypted_secrets where name = 'remind_cron' and decrypted_secret = s) $$;
revoke all on function public.check_remind_secret(text) from public, anon, authenticated;
grant execute on function public.check_remind_secret(text) to service_role;

select cron.schedule('remind', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://rxwhgedojhkcmubbsvah.supabase.co/functions/v1/remind',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'remind_cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$$);
