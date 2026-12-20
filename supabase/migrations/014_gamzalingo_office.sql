-- 013 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고 개업망상 모드: 완성한 건물(건축주별로 고른 디자인 번호 4개)을 계정에 저장 (기존 기록은 그대로)

alter table public.gamza_users add column if not exists office jsonb not null default '{}';

-- p_office: {"bakery": [0, 2, 1, 3], ...}  기기에 있는 것을 보내면 서버 것과 합쳐서 돌려준다
create or replace function public.gamza_office(p_token text, p_office jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); j jsonb;
begin
  if uid is null then return '{"error":"session"}'; end if;
  if pg_catalog.jsonb_typeof(p_office) is distinct from 'object' or pg_catalog.length(p_office::text) > 4000 then return '{"error":"items"}'; end if;
  -- 이름은 영문 소문자, 값은 한 자리 숫자 4개인 것만 받는다
  select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}') into j from pg_catalog.jsonb_each(p_office) e
  where e.key ~ '^[a-z]{1,12}$' and e.value::text ~ '^\[[0-9], [0-9], [0-9], [0-9]\]$';
  update public.gamza_users set office = office || j
  where id = uid and pg_catalog.length((office || j)::text) <= 4000;
  return (select pg_catalog.jsonb_build_object('office', u.office) from public.gamza_users u where u.id = uid);
end $$;

revoke all on function public.gamza_office(text, jsonb) from public;
grant execute on function public.gamza_office(text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
