// ABOUTME: Safe Transaction ServiceとPolygonから取得した結果を、申請の工程に表示・保存する1つの状態へまとめる(Issue #137)。
// ABOUTME: 外部の取得は行わない。確認できない間は「照合済み」にも「不一致」にもせず、待つ側の状態にする。
import type { SafeTransactionLink, SafeTxStatus } from "./types";
import {
  safeTxPhase,
  verifyExecution,
  type ExecutedSafeTx,
  type ExecutionProblem,
  type SafeOperations,
  type SafeReceipt,
  type SafeServiceTx,
  type SafeStep,
} from "./safeTransaction";

/** DBの check 制約(application_safe_transactions.observed_status)と同じ並び。 */
export const SAFE_TX_STATUSES = [
  "awaiting_confirmations",
  "awaiting_execution",
  "awaiting_finality",
  "verified",
  "unverified",
  "failed",
  "replacement_unconfirmed",
  "replaced",
  "unknown",
] as const satisfies readonly SafeTxStatus[];

/** 1回の取得で集めた結果。取得していない・できなかった項目は null。 */
export type SafeTxSnapshot = {
  tx: SafeServiceTx;
  /** 実行済みの取引の `transactionHash` のレシート。 */
  receipt: SafeReceipt | null;
  /** `finalized` のブロック番号。 */
  finalizedBlock: bigint | null;
  /** Allowlistの工程で読んだ isAllowed(申請者)。 */
  allowed: boolean | null;
  /** 未実行の取引について読んだ、Safeの現在のnonce。 */
  safeNonce: number | null;
  /** 未実行のままnonceが進んでいた場合に取得した、同じnonceの実行済み取引。 */
  executedAtNonce: readonly ExecutedSafeTx[] | null;
};

/** 再取得すれば解消しうる問題。これだけが残っている間は「不一致」と表示しない。 */
function isTransient(problem: ExecutionProblem, snapshot: SafeTxSnapshot): boolean {
  if (problem === "not_finalized") return true;
  // isAllowed を読めなかった場合、verifyExecution は安全側で not_allowed を返す。未追加と確かめたわけではない。
  return problem === "not_allowed" && snapshot.allowed === null;
}

/**
 * 取得した結果から取引の状態を決める。取引の内容が申請と一致することは、
 * 呼び出し側が proposalMismatches で先に確かめておくこと。
 */
export function observeSafeTx(input: {
  step: SafeStep;
  applicant: string;
  snapshot: SafeTxSnapshot;
  operations?: SafeOperations;
}): { status: SafeTxStatus; problems: ExecutionProblem[] } {
  const { snapshot } = input;
  const { tx } = snapshot;

  if (!tx.isExecuted) {
    if (snapshot.safeNonce === null) return { status: "unknown", problems: [] };
    const phase = safeTxPhase(tx, {
      safeNonce: snapshot.safeNonce,
      executedAtNonce: snapshot.executedAtNonce,
      finalizedBlock: snapshot.finalizedBlock,
    });
    // 未実行の取引なので executed にはならない。型の上でだけ残る値は unknown へ寄せる。
    return { status: phase === "executed" ? "unknown" : phase, problems: [] };
  }

  if (tx.isSuccessful === false) return { status: "failed", problems: [] };
  if (tx.isSuccessful !== true) return { status: "unknown", problems: [] };
  if (snapshot.receipt === null) return { status: "awaiting_finality", problems: [] };

  const problems = verifyExecution({
    step: input.step,
    applicant: input.applicant,
    tx,
    receipt: snapshot.receipt,
    finalizedBlock: snapshot.finalizedBlock,
    allowed: snapshot.allowed,
    operations: input.operations,
  });
  if (problems.length === 0) return { status: "verified", problems };
  if (problems.every((problem) => isTransient(problem, snapshot))) return { status: "awaiting_finality", problems };
  return { status: "unverified", problems };
}

/** 工程ごとの現在の取引。その工程で最後に紐付けた行とする(再試行と置換は行を追加する)。 */
export function currentSafeLinks(links: readonly SafeTransactionLink[]): Partial<Record<SafeStep, SafeTransactionLink>> {
  const current: Partial<Record<SafeStep, SafeTransactionLink>> = {};
  for (const link of links) {
    const existing = current[link.step];
    if (!existing || existing.createdAt < link.createdAt) current[link.step] = link;
  }
  return current;
}
