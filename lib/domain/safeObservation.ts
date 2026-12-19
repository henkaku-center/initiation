// ABOUTME: Safe Transaction ServiceとPolygonから取得した結果を、申請の工程に表示・保存する1つの状態へまとめる(Issue #137)。
// ABOUTME: 外部の取得は行わない。確認できない間は「照合済み」にも「不一致」にもせず、待つ側の状態にする。
import type { SafeTransactionLink, SafeTxStatus } from "./types";
import { SAFE_OPERATIONS } from "./safeHandoff";
import {
  isFinalizedCanonicalReceipt,
  receiptSendsToken,
  safeFailureStatus,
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
  "replaced_executed",
  "unknown",
] as const satisfies readonly SafeTxStatus[];

/** 1回の取得で集めた結果。取得していない・できなかった項目は null。 */
export type SafeTxSnapshot = {
  tx: SafeServiceTx;
  /** 実行済みの取引の `transactionHash` のレシート。 */
  receipt: SafeReceipt | null;
  /** `finalized` のブロック番号。 */
  finalizedBlock: bigint | null;
  /** 確定範囲に入ったことを確認した後に読んだレシートの高さのブロックハッシュ。 */
  canonicalBlockHash: string | null;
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
    if (phase === "executed") return { status: "unknown", problems: [] };
    if (phase === "replaced") {
      // 置換先でこの工程の結果がすでに出ていれば、新しい提案は二重の操作になる。
      // 確かめられない間は「置換済み」にせず、確認中に留める。
      const applied = replacementApplied({ ...input, operations: input.operations ?? SAFE_OPERATIONS });
      const status = applied === null ? "replacement_unconfirmed" : applied ? "replaced_executed" : "replaced";
      return { status, problems: [] };
    }
    return { status: phase, problems: [] };
  }

  if (tx.isSuccessful === false) {
    const status = safeFailureStatus({ ...snapshot, step: input.step, operations: input.operations });
    return { status, problems: [] };
  }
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

/**
 * 取消・置換された取引について、置換先(同じnonceで実行された別の取引)などで
 * この工程の結果がすでに出ているか。確かめられなければ null。
 * - Allowlist: 申請者が isAllowed であれば、どの取引で追加されたかを問わず出ているとみなす
 * - 配布: 置換先のレシートに、配布用Safeから申請者へのHENKAKUの送付があれば出ているとみなす
 */
function replacementApplied(input: {
  step: SafeStep;
  applicant: string;
  snapshot: SafeTxSnapshot;
  operations: SafeOperations;
}): boolean | null {
  const { snapshot, operations } = input;
  if (input.step === "allowlist") return snapshot.allowed;

  const replacements = (snapshot.executedAtNonce ?? []).filter(
    ({ tx }) => tx.isExecuted && tx.nonce === snapshot.tx.nonce && tx.safeTxHash.toLowerCase() !== snapshot.tx.safeTxHash.toLowerCase(),
  );
  if (replacements.length === 0 || replacements.some(({ receipt, canonicalBlockHash }) =>
    receipt === null || !isFinalizedCanonicalReceipt(receipt, snapshot.finalizedBlock, canonicalBlockHash),
  )) return null;
  return replacements.some(({ receipt }) =>
    receiptSendsToken({ receipt: receipt!, token: operations.tokenAddress, from: operations.distributionSafe, to: input.applicant }),
  );
}

/** 新しい提案を作成して紐付けてよい状態。元の提案はもう実行されず、結果も出ていない。 */
export const NEW_PROPOSAL_STATUSES: readonly SafeTxStatus[] = ["failed", "replaced"];
/** 別の取引を紐付け直せる状態。置換先の取引(同じnonceで実行された取引)の紐付けを含む。 */
export const RELINK_STATUSES: readonly SafeTxStatus[] = [...NEW_PROPOSAL_STATUSES, "replaced_executed", "replacement_unconfirmed"];

/** 別の取引の紐付けを断る理由。 */
export type RelinkBlock =
  /** 既存の提案が、まだ署名・実行されうる。 */
  | "pending"
  /** 既存の提案が実行済み(確定待ち・照合できないものを含む)。 */
  | "executed"
  /** 既存の提案は置換されたが、置換先などで結果が出ている。 */
  | "replaced_executed"
  /** 既存の提案が実行されないことを、まだ確かめられない。 */
  | "unconfirmed";

const BLOCK_BY_STATUS: Record<SafeTxStatus, RelinkBlock | null> = {
  awaiting_confirmations: "pending",
  awaiting_execution: "pending",
  awaiting_finality: "executed",
  verified: "executed",
  unverified: "executed",
  failed: null,
  replacement_unconfirmed: "unconfirmed",
  replaced: null,
  replaced_executed: "replaced_executed",
  unknown: "unconfirmed",
};

/**
 * 工程にすでに紐付いた取引(取得し直した状態)があるとき、別の取引 `next` を紐付けてよいか。
 * 紐付けてよければ null。既存の取引はすべて確かめる(最後に紐付けたものだけではない)。
 *
 * 既存の提案が失敗・置換済み(置換先で結果が出ていない)なら、新しい提案を紐付けてよい。
 * それ以外でも、`next` が既存の提案と同じSafe・同じnonceで実行が確定したなら、既存の提案は
 * もう実行できないため紐付けてよい(置換先の取引を紐付け直す場合)。
 */
export function relinkBlock(
  existing: readonly { status: SafeTxStatus; tx: SafeServiceTx }[],
  next: SafeServiceTx,
  nextStatus?: SafeTxStatus,
): RelinkBlock | null {
  const finalizedExecution =
    next.isExecuted &&
    ((nextStatus === "verified" && next.isSuccessful === true) || (nextStatus === "failed" && next.isSuccessful === false));
  for (const { status, tx } of existing) {
    const block = BLOCK_BY_STATUS[status];
    if (block === null) continue;
    const consumesNonce =
      finalizedExecution && !tx.isExecuted && next.nonce === tx.nonce && next.safe.toLowerCase() === tx.safe.toLowerCase() &&
      next.safeTxHash.toLowerCase() !== tx.safeTxHash.toLowerCase();
    if (!consumesNonce) return block;
  }
  return null;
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
