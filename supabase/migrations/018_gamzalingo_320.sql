-- 017 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고가 320문제로 늘어서, 300번이 넘는 문제의 기록도 저장되고 교실의 푼 문제 수에도 들어가게 함. 여러 번 실행해도 괜찮다 (기존 유저의 감자·기록은 그대로)

-- 문제 번호 한도: 0~299 → 0~999
alter table public.gamza_answers drop constraint if exists gamza_answers_q_check;
alter table public.gamza_answers add constraint gamza_answers_q_check check (q between 0 and 999);

-- 015 와 같고, 받는 번호만 세 자리 전체로 넓힌다. v 3 = 화면이 300번 넘는 답을 지워도 된다는 표시
create or replace function public.gamza_save(p_token text, p_items jsonb default '[]', p_avatar jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); it jsonb;
begin
  if uid is null then return '{"error":"session"}'; end if;
  if pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) > 200 then return '{"error":"items"}'; end if;
  for it in select * from pg_catalog.jsonb_array_elements(p_items) loop
    if it ->> 'q' ~ '^[0-9]{1,3}$' and it ->> 'ok' in ('true', 'false') then
      insert into public.gamza_answers as a (user_id, q, ok, tries, rights)
      values (uid, (it ->> 'q')::smallint, (it ->> 'ok')::boolean, 1, (it ->> 'ok')::boolean::int)
      on conflict (user_id, q) do update set ok = excluded.ok, tries = a.tries + 1, rights = a.rights + excluded.rights, last_at = pg_catalog.now();
    end if;
  end loop;
  if p_avatar is not null then update public.gamza_users set avatar = avatar || public.gamza__avatar(p_avatar) where id = uid; end if;
  return '{"ok":true,"v":3}';
end $$;

-- 017 과 같고, 160번까지만 세던 제한만 없앤다
create or replace function public.gamza_class(p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select public.gamza__uid(p_token) as id),
  s as (select u.id, u.nick, u.avatar, u.created_at from public.gamza_users u order by u.created_at, u.id limit 100)
  select pg_catalog.jsonb_build_object(
    'seats', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'a', s.avatar,
      'n', (select count(*) from public.gamza_answers x where x.user_id = s.id and x.ok is not null),
      'k', s.nick,
      'me', coalesce(s.id = (select me.id from me), false)) order by s.created_at, s.id) from s), '[]'::jsonb))
$$;

notify pgrst, 'reload schema';
