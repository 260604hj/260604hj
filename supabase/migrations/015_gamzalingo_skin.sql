-- 014 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고 피부색(p)과 훈장(b)도 계정에 저장. 여러 번 실행해도 괜찮다 (기존 유저의 감자·기록은 그대로)

-- p, b 는 보낸 경우에만 담는다. b 는 붙인 훈장을 비트로 적은 수(0~65535). 싹·옷·옷 색·중안부는 전과 같다
create or replace function public.gamza__avatar(j jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_object_agg(k, case when j ->> k ~ (case when k = 'b' then '^[0-9]{1,5}$' else '^[0-9]{1,2}$' end) then (j ->> k)::int else 0 end)
  from pg_catalog.unnest(array['s','o','c','m','p','b']) as k
  where k not in ('p','b') or j ->> k is not null
$$;

-- 옛 화면을 열어 둔 기기가 피부색·훈장 없이 저장해도 저장된 것이 지워지지 않도록 덮지 않고 합친다
create or replace function public.gamza_save(p_token text, p_items jsonb default '[]', p_avatar jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); it jsonb;
begin
  if uid is null then return '{"error":"session"}'; end if;
  if pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) > 200 then return '{"error":"items"}'; end if;
  for it in select * from pg_catalog.jsonb_array_elements(p_items) loop
    if it ->> 'q' ~ '^[0-2]?[0-9]{1,2}$' and it ->> 'ok' in ('true', 'false') then
      insert into public.gamza_answers as a (user_id, q, ok, tries, rights)
      values (uid, (it ->> 'q')::smallint, (it ->> 'ok')::boolean, 1, (it ->> 'ok')::boolean::int)
      on conflict (user_id, q) do update set ok = excluded.ok, tries = a.tries + 1, rights = a.rights + excluded.rights, last_at = pg_catalog.now();
    end if;
  end loop;
  if p_avatar is not null then update public.gamza_users set avatar = avatar || public.gamza__avatar(p_avatar) where id = uid; end if;
  return '{"ok":true,"v":2}';
end $$;

notify pgrst, 'reload schema';
