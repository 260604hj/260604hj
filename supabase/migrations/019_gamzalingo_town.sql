-- 018 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고 MAP 모드: 필지별 퀴즈 결과와 건물·주차 계획을 계정에 저장. 여러 번 실행해도 괜찮다 (기존 유저의 감자·기록·건물은 그대로)

alter table public.gamza_users add column if not exists town jsonb not null default '{}';

-- 저장된 것(p_old)에 새로 온 것(p_new)을 필지별로 합친다. 모양이 맞지 않는 필지는 버린다
-- z 퀴즈 3개의 결과: 처음 저장된 것을 지킨다(코인을 두 번 벌 수 없게). f 층별 매스, p 주차, d 완성: 새것으로 바꾼다
create or replace function public.gamza__town(p_old jsonb, p_new jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select p_old || coalesce((
    select pg_catalog.jsonb_object_agg(e.key, pg_catalog.jsonb_build_object(
      'z', coalesce(p_old -> e.key -> 'z', e.value -> 'z'), 'f', e.value -> 'f', 'p', e.value -> 'p', 'd', e.value -> 'd'))
    from pg_catalog.jsonb_each(p_new) e
    where e.key ~ '^(0|[1-9][0-9]{0,2})$'
      and (e.value -> 'z')::text ~ '^\[[01], [01], [01]\]$'
      and (e.value -> 'd')::text ~ '^[01]$'
      and (e.value -> 'f')::text ~ '^\[((0|\[[0-9]{1,2}(, [0-9]{1,2}){3}\])(, (0|\[[0-9]{1,2}(, [0-9]{1,2}){3}\])){0,29})?\]$'
      and (e.value -> 'p')::text ~ '^\[(\[[0-9]{1,2}, [0-9]{1,2}, [01]\](, \[[0-9]{1,2}, [0-9]{1,2}, [01]\]){0,19})?\]$'
  ), '{}'::jsonb)
$$;

-- p_town: {"11": {"z": [1,1,0], "f": [0,[0,4,16,10]], "p": [[1,9,0]], "d": 1}, ...}  보낸 것을 합친 뒤 계정의 것을 모두 돌려준다
create or replace function public.gamza_town(p_token text, p_town jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.gamza__uid(p_token); j jsonb;
begin
  if uid is null then return '{"error":"session"}'; end if;
  if pg_catalog.jsonb_typeof(p_town) is distinct from 'object' or pg_catalog.length(p_town::text) > 60000 then return '{"error":"items"}'; end if;
  select u.town into j from public.gamza_users u where u.id = uid for update;
  if p_town <> '{}'::jsonb then
    j := public.gamza__town(j, p_town);
    if pg_catalog.length(j::text) > 100000 then return '{"error":"items"}'; end if;
    update public.gamza_users set town = j where id = uid;
  end if;
  return pg_catalog.jsonb_build_object('town', j);
end $$;

revoke all on function public.gamza__town(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.gamza_town(text, jsonb) from public;
grant execute on function public.gamza_town(text, jsonb) to anon, authenticated;

-- 스스로 검사: 유저 데이터는 건드리지 않는다. 틀리면 오류를 내고 위의 것도 모두 취소된다
do $$
declare a jsonb := '{"11":{"z":[1,1,0],"f":[0,[0,4,16,10]],"p":[[1,9,0],[4,9,1]],"d":1}}'; r jsonb;
begin
  if public.gamza__town('{}', a) <> a then raise exception '검사 1 실패'; end if;
  r := public.gamza__town(a, '{"11":{"z":[1,1,1],"f":[],"p":[],"d":0},"3":{"z":[0,0,1],"f":[[1,2,3,4]],"p":[],"d":0}}');
  if r <> '{"11":{"z":[1,1,0],"f":[],"p":[],"d":0},"3":{"z":[0,0,1],"f":[[1,2,3,4]],"p":[],"d":0}}' then raise exception '검사 2 실패'; end if;
  r := public.gamza__town(a, '{"x":1,"01":{"z":[1,1,1],"f":[],"p":[],"d":0},"4":{"z":[2,0,0],"f":[],"p":[],"d":0},"5":{"z":[1,0,0],"f":["a"],"p":[],"d":0},"6":{"z":[1,0,0]},"7":[1]}');
  if r <> a then raise exception '검사 3 실패'; end if;
  if public.gamza_town('없는 로그인') <> '{"error":"session"}' then raise exception '검사 4 실패'; end if;
end $$;

notify pgrst, 'reload schema';
