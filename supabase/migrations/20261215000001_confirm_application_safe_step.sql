-- ABOUTME: 照合したSafeの取引を根拠に、申請の工程の完了を記録する関数(Issue #137)。
-- ABOUTME: 取引がいまも工程の現在の紐付けであることの確認と、状態更新・監査記録を1トランザクションで行う。

-- アプリ(confirmSafeStep)は外部で照合してからこの関数を呼ぶ。照合している間に別の管理者が
-- 紐付け直していた場合、照合した取引はもう現在の取引ではないため、完了を記録しない。
-- 紐付けの関数(link_application_safe_transaction)と同じく申請の行をロックするため、
-- 同じ申請への確定と紐付けは1つずつ処理される。
--
-- 戻り値:
--   'ok'           完了を記録した
--   'link_changed' 取引が工程の現在の紐付けでない、照合済みでない、またはtx hashが一致しない
--   'conflict'     申請の状態が p_expected_status でなくなっていた(transition_application が0行)
create function public.confirm_application_safe_step(
  p_application_id uuid,
  p_field text,
  p_to_status text,
  p_expected_status text,
  p_actor_address text,
  p_tx_id text,
  p_safe_transaction_id uuid
) returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_link public.application_safe_transactions%rowtype;
begin
  if p_field not in ('allowlist', 'distribution') then
    raise exception 'invalid safe step: %', p_field;
  end if;

  perform 1 from public.applications where id = p_application_id for update;

  select * into v_link
  from public.application_safe_transactions
  where id = p_safe_transaction_id
    and application_id = p_application_id
    and step = p_field;

  -- 工程の現在の取引は、その工程で最後に紐付けた行(lib/domain/safeObservation.ts の currentSafeLinks)。
  -- 同じ時刻の行があれば、どちらが現在か決められないため記録しない。
  if v_link.id is null
    or v_link.observed_status <> 'verified'
    or v_link.tx_hash is distinct from lower(p_tx_id)
    or exists (
      select 1 from public.application_safe_transactions
      where application_id = p_application_id
        and step = p_field
        and id <> v_link.id
        and created_at >= v_link.created_at
    )
  then
    return 'link_changed';
  end if;

  if public.transition_application(
    p_application_id, p_field, p_to_status, p_expected_status, p_actor_address, null, p_tx_id
  ) is null then
    return 'conflict';
  end if;

  return 'ok';
end;
$$;

revoke execute on function public.confirm_application_safe_step(
  uuid, text, text, text, text, text, uuid
) from public, anon, authenticated;

grant execute on function public.confirm_application_safe_step(
  uuid, text, text, text, text, text, uuid
) to service_role;
