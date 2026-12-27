-- 015 다음에 실행. SQL Editor 새 쿼리 창에 붙여넣고 Run
-- 감자링고 건축사 학원: 가입한 순서로 100명까지 교실에 앉힌다. 읽기만 하고 아무것도 저장하지 않는다. 여러 번 실행해도 괜찮다
--
-- 누구나 부를 수 있으므로 별명은 첫 글자만 내보낸다. 별명은 로그인 아이디라서 전체를 공개하면 숫자 4자리를 찍어 볼 수 있다.
-- a 감자 모양, n 푼 문제 수(훈장 확인용), k 별명 첫 글자, me 내 자리

create or replace function public.gamza_class(p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select public.gamza__uid(p_token) as id),
  s as (select u.id, u.nick, u.avatar, u.created_at from public.gamza_users u order by u.created_at, u.id limit 100)
  select pg_catalog.jsonb_build_object(
    'seats', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'a', s.avatar,
      'n', (select count(*) from public.gamza_answers x where x.user_id = s.id and x.ok is not null and x.q < 160),
      'k', pg_catalog.left(s.nick, 1) || '○○',
      'me', coalesce(s.id = (select me.id from me), false)) order by s.created_at, s.id) from s), '[]'::jsonb))
$$;

revoke all on function public.gamza_class(text) from public;
grant execute on function public.gamza_class(text) to anon, authenticated;

notify pgrst, 'reload schema';
