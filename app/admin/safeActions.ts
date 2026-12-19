// ABOUTME: Safeの取引を申請の工程へ紐付けるServer Actionと、その状況を再取得するServer Action(Issue #137)。
// ABOUTME: 外部の取得と照合はサーバー側で行い、照合できない取引や二重の操作になりうる取引は保存しない。申請の状態は変えない。
"use server";

import { ForbiddenError, requireAdmin, UnauthenticatedError } from "@/lib/auth/guards";
import { consumeRateLimit, RateLimitedError } from "@/lib/auth/rateLimit";
import { rateLimitMessage, rateLimitRules } from "@/lib/domain/rateLimits";
import { handoffStage } from "@/lib/domain/safeHandoff";
import { currentSafeLinks, relinkBlock } from "@/lib/domain/safeObservation";
import { parseSafeTxUrl, type SafeStep } from "@/lib/domain/safeTransaction";
import type { Address, ApplicationWithMember } from "@/lib/domain/types";
import { DuplicateSafeTransactionError, getRepositories, SafeLinkConflictError } from "@/lib/repositories";
import { observeLinkedSafeTx } from "@/lib/safe/observe";
import { createSafeReader } from "@/lib/safe/reader";
import { proposalFieldLabel, relinkBlockMessage, safeTxUrlErrorMessage } from "@/lib/safeTransactionLabels";

type ActionResult = { ok: boolean; error?: string };

const DUPLICATE_MESSAGE = "この取引は、すでに申請に紐付いています。別の申請や別の工程へは紐付けられません";

function isSafeStep(step: unknown): step is SafeStep {
  return step === "allowlist" || step === "distribution";
}

/**
 * 認可・レート制限の後、申請がその工程にあることを確かめる。
 * 済んだ工程や、まだ始められない工程(Allowlist追加前の配布)の取引は扱わない(Issue #112)。
 */
async function resolveStep(
  params: { applicationId: string; step: SafeStep },
): Promise<{ ok: true; admin: Address; application: ApplicationWithMember } | { ok: false; error: string }> {
  const { address } = await requireAdmin();
  // 外部の取得より前に数える。検証に弾かれる呼び出しも数に入れる。
  await consumeRateLimit(rateLimitRules.safeTransactionLookup, address);

  if (!isSafeStep(params.step)) return { ok: false, error: "工程の指定が正しくありません" };
  const applications = await getRepositories().applications.listAll();
  const application = applications.find((item) => item.id === params.applicationId);
  if (!application) return { ok: false, error: "申請が見つかりません" };
  if (handoffStage(application) !== params.step) {
    return { ok: false, error: "この申請は、いまこの工程にありません。画面を再読み込みして最新の状態を確認してください" };
  }
  return { ok: true, admin: address, application };
}

function guardError(error: unknown): ActionResult | null {
  if (error instanceof ForbiddenError || error instanceof UnauthenticatedError) {
    return { ok: false, error: "権限がありません" };
  }
  if (error instanceof RateLimitedError) return { ok: false, error: rateLimitMessage(error.rule) };
  return null;
}

/** Safeで作成した提案の取引詳細URLを、申請の工程へ紐付ける。 */
export async function linkSafeTransaction(params: {
  applicationId: string;
  step: SafeStep;
  url: string;
}): Promise<ActionResult> {
  try {
    const resolved = await resolveStep(params);
    if (!resolved.ok) return resolved;
    const { admin, application } = resolved;

    const parsed = parseSafeTxUrl(String(params.url ?? ""), params.step);
    if (!parsed.ok) return { ok: false, error: safeTxUrlErrorMessage[parsed.error] };

    const repositories = getRepositories();
    const stepLinks = (await repositories.safeTransactions.listByApplications([application.id])).filter(
      (link) => link.step === params.step,
    );
    if (stepLinks.some((link) => link.safeTxHash.toLowerCase() === parsed.safeTxHash)) {
      return { ok: false, error: DUPLICATE_MESSAGE };
    }

    const reader = createSafeReader();
    const observed = await observeLinkedSafeTx(reader, {
      step: params.step,
      applicant: application.walletAddress,
      safeTxHash: parsed.safeTxHash,
    });
    if (!observed.ok) {
      if (observed.reason === "mismatch") {
        const fields = observed.fields.map((field) => proposalFieldLabel[field]).join("、");
        return {
          ok: false,
          error: `この取引の内容が申請と一致しないため、紐付けていません（一致しない項目: ${fields}）。Safeで提案の内容を確認してください`,
        };
      }
      if (observed.reason === "not_found") {
        return {
          ok: false,
          error: "Safeのサービスでこの取引を確認できなかったため、紐付けていません。提案を作成した直後の場合は、少し待ってからもう一度お試しください",
        };
      }
      return {
        ok: false,
        error: "Safeの状況を取得できなかったため、紐付けていません。時間をおいてからもう一度お試しください",
      };
    }

    // すでに紐付いた取引があれば、すべて取得し直し、どれも二度と実行されず結果も出ていないと
    // 確かめられたときだけ紐付ける。保存済みの状態は古い可能性があるため根拠にしない。
    const existing = [];
    for (const link of stepLinks) {
      const current = await observeLinkedSafeTx(reader, {
        step: params.step,
        applicant: application.walletAddress,
        safeTxHash: link.safeTxHash,
      });
      if (!current.ok) {
        return {
          ok: false,
          error: "この工程に紐付いている取引の状況を確認できなかったため、二重の操作を防ぐために紐付けていません。時間をおいてからもう一度お試しください",
        };
      }
      existing.push({ link, status: current.status, tx: current.tx });
    }
    for (const { link, status, tx } of existing) {
      await repositories.safeTransactions.recordObservation({ id: link.id, observedStatus: status, txHash: tx.transactionHash });
    }
    const block = relinkBlock(existing, observed.tx, observed.status);
    if (block) return { ok: false, error: relinkBlockMessage[block] };

    await repositories.safeTransactions.link({
      applicationId: application.id,
      step: params.step,
      safeAddress: observed.tx.safe,
      safeTxHash: parsed.safeTxHash,
      safeNonce: observed.tx.nonce,
      txHash: observed.tx.transactionHash,
      observedStatus: observed.status,
      linkedBy: admin,
      // 確かめてから保存するまでの間に、別の管理者が紐付けていたら保存しない。
      // 行は削除しないため、件数が変わっていれば別の紐付けがあったことになる。
      expectedLinkCount: stepLinks.length,
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof DuplicateSafeTransactionError) return { ok: false, error: DUPLICATE_MESSAGE };
    if (error instanceof SafeLinkConflictError) {
      return {
        ok: false,
        error: "確認している間に、この工程が完了したか、別の取引がこの工程に紐付けられたため、保存できませんでした。画面を再読み込みして最新の状況を確認してください",
      };
    }
    const handled = guardError(error);
    if (handled) return handled;
    throw error;
  }
}

/** 工程に紐付けた現在の取引の状況を取得し直す。取得できないときは、保存済みの状態と時刻を残す。 */
export async function refreshSafeTransaction(params: { applicationId: string; step: SafeStep }): Promise<ActionResult> {
  try {
    const resolved = await resolveStep(params);
    if (!resolved.ok) return resolved;
    const { application } = resolved;

    const repositories = getRepositories();
    const links = await repositories.safeTransactions.listByApplications([application.id]);
    const link = currentSafeLinks(links)[params.step];
    if (!link) return { ok: false, error: "この工程には、まだ取引が紐付いていません" };

    const observed = await observeLinkedSafeTx(createSafeReader(), {
      step: params.step,
      applicant: application.walletAddress,
      safeTxHash: link.safeTxHash,
    });
    if (!observed.ok) {
      if (observed.reason === "mismatch") {
        return {
          ok: false,
          error: "取得した取引の内容が申請と一致しないため、状態を更新していません。Safeで取引の内容を確認してください",
        };
      }
      return {
        ok: false,
        error: "Safeの状況を取得できませんでした。表示しているのは最後に確認できた状態です。時間をおいて再取得してください",
      };
    }

    await repositories.safeTransactions.recordObservation({
      id: link.id,
      observedStatus: observed.status,
      txHash: observed.tx.transactionHash,
    });
    return { ok: true };
  } catch (error) {
    const handled = guardError(error);
    if (handled) return handled;
    throw error;
  }
}
