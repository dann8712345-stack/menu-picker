-- 아무거나: 로그인 + 기기 간 동기화용 테이블 (Supabase SQL Editor 또는 마이그레이션으로 1번 실행)
--
-- 설계: 사용자 1명당 1행. 앱 상태 전체를 doc(JSON)에 담고, rev 로 "그 사이 다른 기기가 올렸는지"를 확인(낙관적 잠금).
-- 보안: 행 단위 보안(RLS)으로 "내 행만 읽기/쓰기"를 DB가 강제. 앱에는 공개용 키(anon/publishable)만 들어간다.

create table if not exists public.app_state (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  doc        jsonb       not null,
  rev        integer     not null default 1,
  updated_at timestamptz not null default now(),
  constraint app_state_doc_is_object check (jsonb_typeof(doc) = 'object'),
  constraint app_state_doc_size      check (pg_column_size(doc) < 1000000),   -- 1MB 미만 (남용 방지)
  constraint app_state_rev_positive  check (rev >= 1)
);

alter table public.app_state enable row level security;

-- (select auth.uid()) 로 감싸면 행마다 다시 계산하지 않아 빠르다
create policy "app_state: 내 행만 읽기"  on public.app_state for select to authenticated using ((select auth.uid()) = user_id);
create policy "app_state: 내 행만 만들기" on public.app_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "app_state: 내 행만 고치기" on public.app_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "app_state: 내 행만 지우기" on public.app_state for delete to authenticated using ((select auth.uid()) = user_id);

-- 로그인하지 않은 사람(anon)에게는 이 테이블 권한 자체를 주지 않는다
revoke all on public.app_state from anon;
grant select, insert, update, delete on public.app_state to authenticated;
