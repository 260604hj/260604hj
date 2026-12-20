-- 011 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고: 별명 + 숫자 4자리 회원, 학습 기록, 감자 아바타
--
-- 이메일 로그인(auth.users)과 상관없는 별도 회원이다.
-- 표는 아무도 직접 읽거나 쓸 수 없고, 아래 gamza_ 함수로만 쓴다.
-- 숫자 4자리와 복구 코드는 암호화(bcrypt)해서 저장하므로 관리자도 볼 수 없다.

create extension if not exists pgcrypto with schema extensions;

-- ===== 1. 표 =====
create table public.gamza_users (
  id uuid primary key default gen_random_uuid(),
  nick text not null,
  nick_key text not null unique,              -- 대소문자 구분 없이 겹침 확인
  pin_hash text not null,
  recovery_hash text not null,
  avatar jsonb not null default '{}',
  fails int not null default 0,               -- 번호를 연달아 틀린 횟수
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create index gamza_users_created on public.gamza_users (created_at);

create table public.gamza_sessions (
  token_hash text primary key,                -- 로그인 표(토큰)도 원문은 저장하지 않음
  user_id uuid not null references public.gamza_users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index gamza_sessions_user on public.gamza_sessions (user_id);

-- 한 줄 = 한 사람의 문제 1개. 문제를 다시 풀면 같은 줄을 고친다 (줄이 끝없이 늘지 않음)
create table public.gamza_answers (
  user_id uuid not null references public.gamza_users (id) on delete cascade,
  q smallint not null check (q between 0 and 299),
  ok boolean,                                 -- 마지막 결과. null = 처음부터 새로 하기로 지움
  tries int not null default 0,
  rights int not null default 0,
  last_at timestamptz not null default now(),
  primary key (user_id, q)
);

alter table public.gamza_users enable row level security;
alter table public.gamza_sessions enable row level security;
alter table public.gamza_answers enable row level security;
revoke all on public.gamza_users, public.gamza_sessions, public.gamza_answers from public, anon, authenticated;

-- ===== 2. 안에서만 쓰는 함수 (gamza__ 밑줄 2개) =====

create function public.gamza__avatar(j jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_object_agg(k, case when j ->> k ~ '^[0-9]{1,2}$' then (j ->> k)::int else 0 end)
  from pg_catalog.unnest(array['s','o','c','m']) as k
$$;

create function public.gamza__open(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from public.gamza_sessions where expires_at < pg_catalog.now();
  delete from public.gamza_sessions where token_hash in (   -- 기기는 5대까지
    select token_hash from public.gamza_sessions where user_id = p_user order by created_at desc offset 4);
  insert into public.gamza_sessions (token_hash, user_id, expires_at)
  values (pg_catalog.encode(extensions.digest(t, 'sha256'), 'hex'), p_user, pg_catalog.now() + interval '180 days');
  return t;
end $$;

create function public.gamza__uid(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.gamza_sessions
  where token_hash = pg_catalog.encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and expires_at > pg_catalog.now()
$$;

create function public.gamza__me(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('nick', u.nick, 'avatar', u.avatar, 'rec', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('q', a.q, 'ok', a.ok, 'tries', a.tries, 'rights', a.rights, 'last', a.last_at) order by a.q)
    from public.gamza_answers a where a.user_id = u.id), '[]'::jsonb))
  from public.gamza_users u where u.id = p_user
$$;

-- 번호 확인. 5번 틀릴 때마다 잠금: 10분 → 30분 → 90분 … 최대 하루
create function public.gamza__check(p_user uuid, p_pin text) returns text
language plpgsql security definer set search_path = '' as $$
declare u public.gamza_users; n int;
begin
  select * into u from public.gamza_users where id = p_user for update;
  if u.locked_until > pg_catalog.now() then return 'locked'; end if;
  if u.pin_hash = extensions.crypt(coalesce(p_pin, ''), u.pin_hash) then
    update public.gamza_users set fails = 0, locked_until = null where id = p_user;
    return 'ok';
  end if;
  n := u.fails + 1;
  update public.gamza_users set fails = n, locked_until = case when n % 5 = 0
    then pg_catalog.now() + interval '10 minutes' * least(power(3, least(n / 5 - 1, 5)), 144) end
  where id = p_user;
  return case when n % 5 = 0 then 'locked' else 'bad' end;
end $$;

-- ===== 3. 앱이 부르는 함수 =====
-- 실패해도 오류를 내지 않고 {"error": "..."} 를 돌려준다 (오류를 내면 틀린 횟수가 저장되지 않음)

create function public.gamza_signup(p_nick text, p_pin text, p_avatar jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n text := pg_catalog.btrim(normalize(coalesce(p_nick, ''), NFC)); uid uuid;
  code text := pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(5), 'hex'));
begin
  if n !~ '^[가-힣A-Za-z0-9_]{2,10}$' then return '{"error":"nick"}'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return '{"error":"pin"}'; end if;
  -- 장난 가입으로 무료 용량이 차는 것을 막음: 1시간에 60명, 모두 5000명
  if (select count(*) from public.gamza_users where created_at > pg_catalog.now() - interval '1 hour') >= 60
     or (select count(*) from public.gamza_users) >= 5000 then return '{"error":"busy"}'; end if;
  insert into public.gamza_users (nick, nick_key, pin_hash, recovery_hash, avatar)
  values (n, pg_catalog.lower(n), extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
          extensions.crypt(code, extensions.gen_salt('bf', 8)), public.gamza__avatar(p_avatar))
  returning id into uid;
  return public.gamza__me(uid) || pg_catalog.jsonb_build_object('token', public.gamza__open(uid), 'code', code);
exception when unique_violation then return '{"error":"taken"}';
end $$;

create function public.gamza_login(p_nick text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; r text;
begin
  select id into uid from public.gamza_users where nick_key = pg_catalog.lower(pg_catalog.btrim(normalize(coalesce(p_nick, ''), NFC)));
  if uid is null then return '{"error":"bad"}'; end if;
  r := public.gamza__check(uid, p_pin);
  if r <> 'ok' then return pg_catalog.jsonb_build_object('error', r); end if;
  return public.gamza__me(uid) || pg_catalog.jsonb_build_object('token', public.gamza__open(uid));
end $$;

-- 번호를 잊었을 때: 가입할 때 받은 복구 코드로 새 번호 정하기 (모든 기기에서 로그아웃됨)
create function public.gamza_recover(p_nick text, p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.gamza_users; code text := pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(5), 'hex'));
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return '{"error":"pin"}'; end if;
  select * into u from public.gamza_users where nick_key = pg_catalog.lower(pg_catalog.btrim(normalize(coalesce(p_nick, ''), NFC))) for update;
  if u.id is null or u.recovery_hash <> extensions.crypt(pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')), u.recovery_hash)
    then return '{"error":"code"}'; end if;
  update public.gamza_users set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
    recovery_hash = extensions.crypt(code, extensions.gen_salt('bf', 8)), fails = 0, locked_until = null where id = u.id;
  delete from public.gamza_sessions where user_id = u.id;
  return public.gamza__me(u.id) || pg_catalog.jsonb_build_object('token', public.gamza__open(u.id), 'code', code);
end $$;

create function public.gamza_load(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token);
begin
  if uid is null then return '{"error":"session"}'; end if;
  return public.gamza__me(uid);
end $$;

-- p_items: [{"q": 0, "ok": true}, ...]  지하철에서 끊겨 밀린 기록을 한꺼번에 보낼 수 있음
create function public.gamza_save(p_token text, p_items jsonb default '[]', p_avatar jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); it jsonb;
begin
  if uid is null then return '{"error":"session"}'; end if;
  if pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) > 200 then return '{"error":"items"}'; end if;
  for it in select * from pg_catalog.jsonb_array_elements(p_items) loop
    if it ->> 'q' ~ '^[0-9]{1,2}$' and it ->> 'ok' in ('true', 'false') then
      insert into public.gamza_answers as a (user_id, q, ok, tries, rights)
      values (uid, (it ->> 'q')::smallint, (it ->> 'ok')::boolean, 1, (it ->> 'ok')::boolean::int)
      on conflict (user_id, q) do update set ok = excluded.ok, tries = a.tries + 1, rights = a.rights + excluded.rights, last_at = pg_catalog.now();
    end if;
  end loop;
  if p_avatar is not null then update public.gamza_users set avatar = public.gamza__avatar(p_avatar) where id = uid; end if;
  return '{"ok":true}';
end $$;

-- 처음부터 새로: 맞고 틀린 표시만 지우고 푼 횟수는 남김
create function public.gamza_reset(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token);
begin
  if uid is null then return '{"error":"session"}'; end if;
  update public.gamza_answers set ok = null where user_id = uid;
  return '{"ok":true}';
end $$;

create function public.gamza_logout(p_token text) returns jsonb
language sql security definer set search_path = '' as $$
  delete from public.gamza_sessions where token_hash = pg_catalog.encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  select '{"ok":true}'::jsonb
$$;

-- 탈퇴: 번호를 한 번 더 확인하고 기록까지 모두 지움
create function public.gamza_delete(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); r text;
begin
  if uid is null then return '{"error":"session"}'; end if;
  r := public.gamza__check(uid, p_pin);
  if r <> 'ok' then return pg_catalog.jsonb_build_object('error', r); end if;
  delete from public.gamza_users where id = uid;
  return '{"ok":true}';
end $$;

-- ===== 4. 권한: 앱이 부르는 함수만 열어 둠 =====
revoke all on function public.gamza__avatar(jsonb), public.gamza__open(uuid), public.gamza__uid(text), public.gamza__me(uuid), public.gamza__check(uuid, text)
  from public, anon, authenticated;
revoke all on function public.gamza_signup(text, text, jsonb), public.gamza_login(text, text), public.gamza_recover(text, text, text), public.gamza_load(text),
  public.gamza_save(text, jsonb, jsonb), public.gamza_reset(text), public.gamza_logout(text), public.gamza_delete(text, text) from public;
grant execute on function public.gamza_signup(text, text, jsonb), public.gamza_login(text, text), public.gamza_recover(text, text, text), public.gamza_load(text),
  public.gamza_save(text, jsonb, jsonb), public.gamza_reset(text), public.gamza_logout(text), public.gamza_delete(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
