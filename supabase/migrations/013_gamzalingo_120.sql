-- 012 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고가 120문제로 늘어서, 100번이 넘는 문제의 기록도 저장되게 함 (기존 기록은 그대로)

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
  if p_avatar is not null then update public.gamza_users set avatar = public.gamza__avatar(p_avatar) where id = uid; end if;
  return '{"ok":true,"v":2}';
end $$;

notify pgrst, 'reload schema';
