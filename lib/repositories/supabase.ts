// ABOUTME: RepositoriesのSupabase実装。snake_case行をcamelCaseドメイン型に変換する。
// ABOUTME: サーバー専用のservice_role接続でMVP-1の永続化操作を提供する。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeAddress } from "@/lib/domain/address";
import type {
  Address,
  Application,
  ApplicationEvent,
  ApplicationWithMember,
  Checkin,
  Member,
  ProgressEntry,
  SafeTransactionLink,
  StatusField,
} from "@/lib/domain/types";
import { FIELD_WINDOW_DAYS, summarizeInterests } from "@/lib/domain/communityField";
import {
  ConcurrentTransitionError,
  DuplicateApplicationError,
  DuplicateSafeTransactionError,
  SafeLinkChangedError,
  SafeLinkConflictError,
  type ApplicationRepository,
  type CheckinRepository,
  type CommunityFieldRepository,
  type HealthRepository,
  type MemberRepository,
  type ProgressRepository,
  type RateLimitRepository,
  type Repositories,
  type SafeTransactionRepository,
} from "./index";

type Row = Record<string, unknown>;

function client(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  }
  return createClient(url, key);
}

function toMember(row: Row): Member {
  return {
    id: row.id as string,
    walletAddress: row.wallet_address as Address,
    displayName: (row.display_name as string) ?? null,
    discordUsername: (row.discord_username as string) ?? null,
    firstAuthenticatedAt: row.first_authenticated_at as string,
  };
}

const members: MemberRepository = {
  async findByAddress(address) {
    const normalizedAddress = normalizeAddress(address);
    const { data, error } = await client()
      .from("members")
      .select("*")
      .eq("wallet_address", normalizedAddress)
      .maybeSingle();
    if (error) throw error;
    return data ? toMember(data as Row) : null;
  },

  async upsertByAddress(address) {
    const normalizedAddress = normalizeAddress(address);
    const { data, error } = await client()
      .from("members")
      .upsert({ wallet_address: normalizedAddress }, { onConflict: "wallet_address" })
      .select()
      .single();
    if (error) throw error;
    return toMember(data as Row);
  },

  async updateDisplayName(memberId, displayName) {
    const { error } = await client()
      .from("members")
      .update({ display_name: displayName })
      .eq("id", memberId);
    if (error) throw error;
  },

  async updateDiscordUsername(memberId, discordUsername) {
    const { error } = await client()
      .from("members")
      .update({ discord_username: discordUsername })
      .eq("id", memberId);
    if (error) throw error;
  },
};

const progress: ProgressRepository = {
  async listByMember(memberId) {
    const { data, error } = await client()
      .from("initiation_progress")
      .select("*")
      .eq("member_id", memberId)
      .order("completed_at", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((row) => {
      const r = row as Row;
      return {
        stepId: r.step_id as string,
        answer: (r.answer as string) ?? null,
        completedAt: r.completed_at as string,
      } satisfies ProgressEntry;
    });
  },

  async save(memberId, stepId, answer) {
    const { error } = await client()
      .from("initiation_progress")
      .upsert(
        {
          member_id: memberId,
          step_id: stepId,
          answer,
          completed_at: new Date().toISOString(),
        },
        { onConflict: "member_id,step_id" },
      );
    if (error) throw error;
  },
};

function toApplication(row: Row): Application {
  return {
    id: row.id as string,
    memberId: row.member_id as string,
    reviewStatus: row.review_status as Application["reviewStatus"],
    allowlistStatus: row.allowlist_status as Application["allowlistStatus"],
    distributionStatus: row.distribution_status as Application["distributionStatus"],
    distributionTxId: (row.distribution_tx_id as string) ?? null,
    reason: (row.reason as string) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function toApplicationEvent(row: Row): ApplicationEvent {
  return {
    id: row.id as string,
    applicationId: row.application_id as string,
    field: row.field as StatusField,
    fromStatus: (row.from_status as string) ?? null,
    toStatus: row.to_status as string,
    actorAddress: row.actor_address as Address,
    reason: (row.reason as string) ?? null,
    txId: (row.tx_id as string) ?? null,
    createdAt: row.created_at as string,
  };
}

// どのフィールドがどの列に対応するかは transition_application 関数が持つ。
// ここは受け付ける値の網羅性だけをRecordで担保する(StatusFieldを増やすと型エラーになる)。
const VALID_STATUS_FIELDS: Record<StatusField, true> = {
  review: true,
  allowlist: true,
  distribution: true,
};

const applications: ApplicationRepository = {
  async findLatestByMember(memberId) {
    // 却下済みは member あたり複数行あり得る(applications_active_per_member は
    // rejected を対象外にしている)ため、maybeSingle ではなく最新の1件を取る。
    const { data, error } = await client()
      .from("applications")
      .select("*")
      .eq("member_id", memberId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? toApplication(data as Row) : null;
  },

  async create(memberId) {
    const { data, error } = await client()
      .from("applications")
      .insert({ member_id: memberId })
      .select()
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new DuplicateApplicationError();
      }
      throw error;
    }
    return toApplication(data as Row);
  },

  async listAll() {
    const { data, error } = await client()
      .from("applications")
      .select("*, members(wallet_address, display_name, discord_username)")
      .order("created_at", { ascending: false });
    if (error) throw error;

    return (data ?? []).map((row) => {
      const r = row as Row;
      const relatedMember = Array.isArray(r.members) ? r.members[0] : r.members;
      if (!relatedMember || typeof relatedMember !== "object") {
        throw new Error(`member relation missing for application ${String(r.id)}`);
      }
      const member = relatedMember as Row;
      return {
        ...toApplication(r),
        walletAddress: member.wallet_address as Address,
        displayName: (member.display_name as string) ?? null,
        discordUsername: (member.discord_username as string) ?? null,
      } satisfies ApplicationWithMember;
    });
  },

  async listEvents(applicationIds) {
    if (applicationIds.length === 0) return [];
    const { data, error } = await client()
      .from("application_events")
      .select("*")
      .in("application_id", applicationIds)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map((row) => toApplicationEvent(row as Row));
  },

  async transition({ applicationId, field, toStatus, expectedStatus, actorAddress, reason, txId }) {
    if (!VALID_STATUS_FIELDS[field]) throw new Error(`invalid application field: ${field}`);

    // 条件付きUPDATEと監査イベントのINSERTをPostgres関数側で1トランザクションにする。
    // 別々に発行すると、UPDATE成功後にINSERTが失敗したときUPDATEが巻き戻らず、
    // 状態だけが変わって監査ログが残らない(Issue #21)。
    const { data, error } = await client().rpc("transition_application", {
      p_application_id: applicationId,
      p_field: field,
      p_to_status: toStatus,
      p_expected_status: expectedStatus,
      p_actor_address: normalizeAddress(actorAddress),
      p_reason: reason ?? null,
      p_tx_id: txId ?? null,
    });
    if (error) throw error;
    // 0行更新のとき関数はNULLを返す。検証時から状態が変わっていたことを意味する。
    if (!data) throw new ConcurrentTransitionError();
  },
};

function toSafeTransactionLink(row: Row): SafeTransactionLink {
  return {
    id: row.id as string,
    applicationId: row.application_id as string,
    step: row.step as SafeTransactionLink["step"],
    safeAddress: row.safe_address as Address,
    safeTxHash: row.safe_tx_hash as string,
    safeNonce: Number(row.safe_nonce),
    txHash: (row.tx_hash as string) ?? null,
    observedStatus: row.observed_status as SafeTransactionLink["observedStatus"],
    observedAt: row.observed_at as string,
    linkedBy: row.linked_by as Address,
    createdAt: row.created_at as string,
  };
}

const safeTransactions: SafeTransactionRepository = {
  async link({ applicationId, step, safeAddress, safeTxHash, safeNonce, txHash, observedStatus, linkedBy, expectedLinkCount }) {
    const { data, error } = await client().rpc("link_application_safe_transaction", {
      p_application_id: applicationId,
      p_step: step,
      p_safe_address: safeAddress.toLowerCase(),
      p_safe_tx_hash: safeTxHash.toLowerCase(),
      p_safe_nonce: safeNonce,
      p_tx_hash: txHash?.toLowerCase() ?? null,
      p_observed_status: observedStatus,
      p_linked_by: normalizeAddress(linkedBy),
      p_expected_count: expectedLinkCount,
    });
    if (error) {
      // 一意制約は safe_tx_hash だけ。同じ提案を別の申請・別の工程へ紐付けようとした場合に当たる。
      if (error.code === "23505") throw new DuplicateSafeTransactionError();
      throw error;
    }
    const [row] = (data ?? []) as Row[];
    // 確かめた時点から、その工程の紐付けの件数が変わっていた。
    if (!row) throw new SafeLinkConflictError();
    return toSafeTransactionLink(row);
  },

  async listByApplications(applicationIds) {
    if (applicationIds.length === 0) return [];
    const { data, error } = await client()
      .from("application_safe_transactions")
      .select("*")
      .in("application_id", applicationIds)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map((row) => toSafeTransactionLink(row as Row));
  },

  async confirmStep({ applicationId, field, toStatus, expectedStatus, actorAddress, txId, safeTransactionId }) {
    const { data, error } = await client().rpc("confirm_application_safe_step", {
      p_application_id: applicationId,
      p_field: field,
      p_to_status: toStatus,
      p_expected_status: expectedStatus,
      p_actor_address: normalizeAddress(actorAddress),
      p_tx_id: txId.toLowerCase(),
      p_safe_transaction_id: safeTransactionId,
    });
    if (error) throw error;
    if (data === "link_changed") throw new SafeLinkChangedError();
    if (data === "conflict") throw new ConcurrentTransitionError();
    if (data !== "ok") throw new Error(`unexpected result from confirm_application_safe_step: ${String(data)}`);
  },

  async recordObservation({ id, observedStatus, txHash }) {
    const { error } = await client()
      .from("application_safe_transactions")
      .update({ observed_status: observedStatus, tx_hash: txHash?.toLowerCase() ?? null, observed_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  },
};

function toCheckin(row: Row): Checkin {
  return {
    id: row.id as string,
    memberId: row.member_id as string,
    checkinDate: row.checkin_date as string,
    note: (row.note as string) ?? null,
    createdAt: row.created_at as string,
  };
}

const checkins: CheckinRepository = {
  async checkinToday(memberId) {
    const { data, error } = await client()
      .from("checkins")
      .insert({ member_id: memberId })
      .select()
      .single();
    if (error && error.code === "23505") {
      const { data: existing, error: existingError } = await client()
        .from("checkins")
        .select("*")
        .eq("member_id", memberId)
        .order("created_at", { ascending: false })
        .limit(1)
        .single();
      if (existingError) throw existingError;
      return { created: false, checkin: toCheckin(existing as Row) };
    }
    if (error) throw error;
    return { created: true, checkin: toCheckin(data as Row) };
  },

  async updateNote(memberId, checkinId, note) {
    const { error } = await client()
      .from("checkins")
      .update({ note })
      .eq("id", checkinId)
      .eq("member_id", memberId);
    if (error) throw error;
  },

  async listByMember(memberId) {
    const { data, error } = await client()
      .from("checkins")
      .select("*")
      .eq("member_id", memberId)
      .order("checkin_date", { ascending: false });
    if (error) throw error;
    return (data ?? []).map((row) => toCheckin(row as Row));
  },
};

const rateLimits: RateLimitRepository = {
  async consume({ bucket, subject, limit, windowSeconds }) {
    const { data, error } = await client().rpc("consume_rate_limit", {
      p_bucket: bucket,
      p_subject: subject,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) throw error;
    // 判定はDB側で完結している。ここで data を数値と比較し直さないのは、
    // 上限の解釈が2箇所に分かれると片方だけ直したときにずれるため。
    return data === true;
  },
};

/** PostgRESTは1回の応答の行数に上限があるため、集計の対象は区切って最後まで読む。 */
const PAGE_SIZE = 1000;

async function selectAll(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

const communityField: CommunityFieldRepository = {
  async summary(sinceDate) {
    // 人数を数えるために member_id を読むが、数えた後は捨てる。この関数の外へは出さない。
    const checkinRows = await selectAll((from, to) =>
      client().from("checkins").select("member_id").gte("checkin_date", sinceDate).order("id").range(from, to),
    );
    // 関心タグは回答の列だけを読む。誰の回答かは取得しない。
    const interestRows = await selectAll((from, to) =>
      client().from("initiation_progress").select("answer").eq("step_id", "v2-interests").order("id").range(from, to),
    );
    return {
      checkins: {
        days: FIELD_WINDOW_DAYS,
        count: checkinRows.length,
        members: new Set(checkinRows.map((row) => row.member_id)).size,
      },
      interests: summarizeInterests(interestRows.map((row) => (row.answer as string) ?? null)),
    };
  },
};

const health: HealthRepository = {
  async ping(signal) {
    // SQLを直接実行できないため、行を返さないHEAD読み取りで往復の成否だけを見る。
    // 件数は数えず、1行で打ち切る。rate_limits は小さく、本文に何も返さない。
    const { error } = await client().from("rate_limits").select("bucket", { head: true }).limit(1).abortSignal(signal);
    if (error) throw error;
  },
};

export const supabaseRepositories: Repositories = {
  members,
  progress,
  applications,
  safeTransactions,
  checkins,
  rateLimits,
  communityField,
  health,
};
