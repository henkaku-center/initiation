-- ABOUTME: 申請の工程(Allowlist追加・配布)に紐付けたSafeの取引と、最後に取得できた状態を保存する(Issue #137)。
-- ABOUTME: 既存のテーブルと transition_application 関数は変更しない。行があるだけでは申請の状態は変わらない。

-- 設計は docs/decisions/2026-11-26-safe-handoff-and-status.md の「保存構造」。
-- テーブルの追加だけなので、アプリを前のデプロイへ戻しても、前の版はこのテーブルを読まずに動作する。
create table application_safe_transactions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id),
  step text not null check (step in ('allowlist', 'distribution')),
  -- 紐付けた時点の正式なSafe。
  safe_address text not null
    check (safe_address = lower(safe_address)),
  -- Safeの提案ID。実行前から存在する。同じ提案を別の申請・別の工程へ紐付けさせない。
  safe_tx_hash text not null unique
    check (safe_tx_hash = lower(safe_tx_hash)),
  safe_nonce bigint not null check (safe_nonce >= 0),
  -- 実行後のオンチェーンtx hash。未実行の間は空。1つのトランザクションで複数のSafe取引が
  -- 実行されることがあるため、一意制約は置かない。
  tx_hash text
    check (tx_hash = lower(tx_hash)),
  -- 最後に取得できた状態。値は lib/domain/safeObservation.ts の SAFE_TX_STATUSES と揃える。
  -- 取得に失敗したときは observed_status と observed_at を書き換えない。
  observed_status text not null
    check (observed_status in (
      'awaiting_confirmations',
      'awaiting_execution',
      'awaiting_finality',
      'verified',
      'unverified',
      'failed',
      'replacement_unconfirmed',
      'replaced',
      'replaced_executed',
      'unknown'
    )),
  observed_at timestamptz not null default now(),
  linked_by text not null
    check (linked_by = lower(linked_by)),
  created_at timestamptz not null default now()
);

-- 再試行と置換は行を追加する。工程の現在の取引は、その工程で最後に紐付けた行。
create index application_safe_transactions_by_application
  on application_safe_transactions (application_id, step, created_at desc);

-- アプリはサーバー側のservice_role経由でのみDBへアクセスする。
alter table application_safe_transactions enable row level security;

grant all on table application_safe_transactions to service_role;

-- 工程へ取引を紐付ける。アプリは、その工程に紐付いた既存の取引がどれも二度と実行されず
-- 結果も出ていないことを外部から確かめてから呼ぶ(二重の提案を防ぐ。lib/domain/safeObservation.ts の relinkBlock)。
-- 確かめた後に別の管理者が紐付けていた場合に備え、確かめた時点の件数(p_expected_count)と
-- 現在の件数が異なれば保存せずに0行を返す。行は削除しないため、件数が変われば別の紐付けがあったことになる。
-- 申請の行をロックして工程の状態も確認し、すでに完了していれば同じく0行を返す。
create function public.link_application_safe_transaction(
  p_application_id uuid,
  p_step text,
  p_safe_address text,
  p_safe_tx_hash text,
  p_safe_nonce bigint,
  p_tx_hash text,
  p_observed_status text,
  p_linked_by text,
  p_expected_count integer
) returns setof public.application_safe_transactions
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_step_completed boolean;
  v_count integer;
begin
  select (p_step = 'allowlist' and allowlist_status = 'added')
      or (p_step = 'distribution' and distribution_status = 'sent')
  into v_step_completed
  from public.applications
  where id = p_application_id
  for update;

  if v_step_completed then
    return;
  end if;

  select count(*) into v_count
  from public.application_safe_transactions
  where application_id = p_application_id and step = p_step;

  if v_count <> p_expected_count then
    return;
  end if;

  return query
  with inserted as (
    insert into public.application_safe_transactions (
      application_id, step, safe_address, safe_tx_hash, safe_nonce, tx_hash, observed_status, linked_by
    ) values (
      p_application_id, p_step, p_safe_address, p_safe_tx_hash, p_safe_nonce, p_tx_hash, p_observed_status, p_linked_by
    )
    returning *
  )
  select * from inserted;
end;
$$;

revoke execute on function public.link_application_safe_transaction(
  uuid, text, text, text, bigint, text, text, text, integer
) from public, anon, authenticated;

grant execute on function public.link_application_safe_transaction(
  uuid, text, text, text, bigint, text, text, text, integer
) to service_role;
