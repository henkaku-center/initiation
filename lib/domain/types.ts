// ABOUTME: Initiation MVP-1の永続化モデルと状態値を定義する。
// ABOUTME: Repositoryと画面の間で使うDB非依存のドメイン型を提供する。
export type Address = `0x${string}`;
export type ReviewStatus = "pending" | "needs_info" | "approved" | "rejected";
export type AllowlistStatus = "pending" | "added" | "failed";
export type DistributionStatus = "pending" | "sent" | "failed";
export type StatusField = "review" | "allowlist" | "distribution";

export type Member = {
  id: string;
  walletAddress: Address;
  displayName: string | null;
  /** 承認後に運営が連絡するための参加の前提。未登録は null(Issue #117)。 */
  discordUsername: string | null;
  firstAuthenticatedAt: string;
};

export type ProgressEntry = {
  stepId: string;
  answer: string | null;
  completedAt: string;
};

export type Application = {
  id: string;
  memberId: string;
  reviewStatus: ReviewStatus;
  allowlistStatus: AllowlistStatus;
  distributionStatus: DistributionStatus;
  distributionTxId: string | null;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * 状態遷移1回の記録。`applications.reason` は直近の理由で上書きされるため、
 * 「どの操作にどの理由が付いたか」はこちらが正本になる(Issue #19)。
 */
export type ApplicationEvent = {
  id: string;
  applicationId: string;
  field: StatusField;
  fromStatus: string | null;
  toStatus: string;
  actorAddress: Address;
  reason: string | null;
  txId: string | null;
  createdAt: string;
};

/**
 * 工程に紐付けた取引の、最後に取得できた状態。決め方は lib/domain/safeObservation.ts。
 * 「取得できない」は取引の状態ではなく取得の失敗なので、ここには含めない。
 */
export type SafeTxStatus =
  | "awaiting_confirmations"
  | "awaiting_execution"
  /** サービスは実行済みと返したが、Polygon上でまだ確かめられていない。再取得すれば進む。 */
  | "awaiting_finality"
  /** 完了を反映できる条件をすべて満たした。 */
  | "verified"
  /** 実行済みだが、申請のその工程の結果としては確かめられなかった。 */
  | "unverified"
  | "failed"
  | "replacement_unconfirmed"
  /** 同じnonceで別の取引の実行が確定し、その工程の結果は出ていない。新しい提案を作成できる。 */
  | "replaced"
  /** 同じnonceで別の取引の実行が確定し、置換先などでその工程の結果がすでに出ている。 */
  | "replaced_executed"
  | "unknown";

/**
 * 申請の工程に紐付けたSafeの取引。紐付けただけでは申請の状態を変えない(Issue #137)。
 * `safeTxHash` はSafeの提案IDで実行前からあり、`txHash` は実行後に決まるオンチェーンのtx hash。
 */
export type SafeTransactionLink = {
  id: string;
  applicationId: string;
  step: "allowlist" | "distribution";
  safeAddress: Address;
  safeTxHash: string;
  safeNonce: number;
  txHash: string | null;
  /** 最後に取得できた状態。取得に失敗したときは書き換えない。 */
  observedStatus: SafeTxStatus;
  observedAt: string;
  linkedBy: Address;
  createdAt: string;
};

export type ApplicationWithMember = Application & {
  walletAddress: Address;
  displayName: string | null;
  discordUsername: string | null;
};

export type Checkin = {
  id: string;
  memberId: string;
  checkinDate: string;
  /** その日のSignal。書いていなければ null(Issue #119)。 */
  note: string | null;
  createdAt: string;
};
