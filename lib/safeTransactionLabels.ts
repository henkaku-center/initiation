// ABOUTME: Safeの取引の状態・照合結果を、/admin の運営向けの文言にする(Issue #137)。
// ABOUTME: 状態ごとの「次の操作」は docs/decisions/2026-11-26-safe-handoff-and-status.md の表に合わせる。
import type { ExecutionProblem, ProposalField, SafeTxUrlError } from "@/lib/domain/safeTransaction";
import type { SafeTxStatus } from "@/lib/domain/types";

/** 状態の表示名と、次に行うこと。取消・置換では新しい提案の作成を案内しない(二重実行を防ぐ)。 */
export const safeTxStatusView: Record<SafeTxStatus, { label: string; next: string }> = {
  awaiting_confirmations: {
    label: "署名待ち",
    next: "Safeで署名状況を確認してください。必要な人数の署名が集まると実行できます。",
  },
  awaiting_execution: {
    label: "実行待ち",
    next: "必要な署名が集まっています。Safeで実行してください。",
  },
  awaiting_finality: {
    label: "実行結果の確定待ち",
    next: "Safeは実行済みと返しています。Polygon上での確定を確認できていないため、少し待ってから状況を再取得してください。",
  },
  verified: {
    label: "照合済み（未反映）",
    next: "実行結果を申請の内容と照合できました。申請の状態はまだ変わっていません。",
  },
  unverified: {
    label: "実行済み・照合できません",
    next: "実行はされていますが、この申請の結果として確かめられませんでした。完了として記録せず、Safeとエクスプローラーで内容を確認してください。",
  },
  failed: {
    label: "実行に失敗",
    next: "Safeでの実行が失敗しています。Safeで理由を確認し、同じ提案を再実行するか、新しく提案を作成して紐付け直してください。",
  },
  replacement_unconfirmed: {
    label: "取消・置換を確認中",
    next: "Safeのnonceが先へ進んでいます。この提案が取消・置換されたかはまだ確定していません。Safeで状況を確認し、再取得してください。新しい提案は作成しないでください。",
  },
  replaced: {
    label: "取消・置換済み",
    next: "同じnonceで別の取引が実行されています。その取引がこの申請の操作であれば、その取引のURLを紐付け直してください。確認できるまで、新しい提案は作成しないでください。",
  },
  unknown: {
    label: "状態を判定できません",
    next: "Safeで取引の状態を確認し、状況を再取得してください。",
  },
};

export const safeTxUrlErrorMessage: Record<SafeTxUrlError, string> = {
  not_url: "Safeの取引詳細のURLを貼り付けてください",
  not_safe_app: "app.safe.global の取引詳細のURLを貼り付けてください",
  not_transaction_link: "取引の詳細を開いたときのURL(…/transactions/tx?…)を貼り付けてください",
  wrong_network: "Polygon上の取引ではありません",
  wrong_safe: "この工程の正式なSafeの取引ではありません。開いているSafeを確認してください",
  bad_id: "URLから取引を特定できません。取引の詳細を開き直してURLをコピーしてください",
};

export const proposalFieldLabel: Record<ProposalField, string> = {
  safeTxHash: "取引のID",
  safe: "Safe",
  to: "宛先のコントラクト",
  value: "送付するPOLの量",
  operation: "呼び出しの種類",
  data: "操作内容(メソッドと引数)",
};

export const executionProblemLabel: Record<ExecutionProblem, string> = {
  not_executed: "実行済みと確認できない",
  receipt_failed: "トランザクションが失敗している",
  block_mismatch: "ブロック番号がSafeの報告と一致しない",
  no_execution_success: "Safeの実行成功の記録がレシートにない",
  transfer_missing: "申請者への所定の数量の送付がレシートにない",
  not_allowed: "申請者がAllowlistに追加されていない",
  not_finalized: "まだ確定していない",
};
