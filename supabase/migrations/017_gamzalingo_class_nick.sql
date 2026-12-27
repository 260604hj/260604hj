-- 016 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고 건축사 학원: 교실에 별명 전체를 보여 준다. 읽기만 하고 아무것도 저장하지 않는다. 여러 번 실행해도 괜찮다
--
-- 별명은 로그인 아이디이기도 하다. 숫자 4자리는 5번 틀릴 때마다 10분에서 최대 하루까지 잠기므로(012) 찍어 맞히기 어렵다.
-- a 감자 모양, n 푼 문제 수, k 별명, me 내 자리

create or replace function public.gamza_class(p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select public.gamza__uid(p_token) as id),
  s as (select u.id, u.nick, u.avatar, u.created_at from public.gamza_users u order by u.created_at, u.id limit 100)
  select pg_catalog.jsonb_build_object(
    'seats', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'a', s.avatar,
      'n', (select count(*) from public.gamza_answers x where x.user_id = s.id and x.ok is not null and x.q < 160),
      'k', s.nick,
      'me', coalesce(s.id = (select me.id from me), false)) order by s.created_at, s.id) from s), '[]'::jsonb))
$$;

revoke all on function public.gamza_class(text) from public;
grant execute on function public.gamza_class(text) to anon, authenticated;

notify pgrst, 'reload schema';
