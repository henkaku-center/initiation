// ABOUTME: DB非依存のRepository契約と実装選択の入口を定義する。
// ABOUTME: 各機能はこの契約だけを使い、Supabase依存を一箇所に隔離する。
import { supabaseRepositories } from "./supabase";
import type {
  Address,
  Application,
  ApplicationEvent,
  ApplicationWithMember,
  Checkin,
  Member,
  ProgressEntry,
  SafeTransactionLink,
  SafeTxStatus,
  StatusField,
} from "@/lib/domain/types";
import type { CommunityField } from "@/lib/domain/communityField";

export interface MemberRepository {
  findByAddress(address: Address): Promise<Member | null>;
  upsertByAddress(address: Address): Promise<Member>;
  updateDisplayName(memberId: string, displayName: string): Promise<void>;
  updateDiscordUsername(memberId: string, discordUsername: string): Promise<void>;
}

export interface ProgressRepository {
  listByMember(memberId: string): Promise<ProgressEntry[]>;
  save(memberId: string, stepId: string, answer: string | null): Promise<void>;
}

export interface ApplicationRepository {
  /**
   * 却下済みも含めた直近の申請。申請者へ却下の結果を伝えるために使う。
   * 重複申請の判定はここではなく、`create` が返す DuplicateApplicationError
   * (DBの一意インデックス applications_active_per_member)が担う。
   */
  findLatestByMember(memberId: string): Promise<Application | null>;
  create(memberId: string): Promise<Application>;
  listAll(): Promise<ApplicationWithMember[]>;
  /** 指定した申請の遷移履歴を新しい順で返す。理由の表示に使う。 */
  listEvents(applicationIds: string[]): Promise<ApplicationEvent[]>;
  /**
   * 状態を遷移させる。`expectedStatus` は呼び出し側が遷移ルールを検証した時点の値で、
   * 実装はこれを条件にした条件付き更新を行う。DB上の値が変わっていた場合は
   * 何も書き換えずに ConcurrentTransitionError を投げる。
   */
  transition(params: {
    applicationId: string;
    field: StatusField;
    toStatus: string;
    expectedStatus: string;
    actorAddress: Address;
    reason?: string;
    txId?: string;
  }): Promise<void>;
}

/** 申請の工程に紐付けたSafeの取引(Issue #137)。ここへの書き込みは申請の状態を変えない。 */
export interface SafeTransactionRepository {
  /**
   * 取引を工程へ紐付ける。再試行と置換は行を追加し、既存の行は書き換えない。
   * 同じ提案ID(safeTxHash)がすでに紐付いている場合は DuplicateSafeTransactionError を投げる。
   * その工程に紐付いた行の数が expectedLinkCount と異なる場合(確かめた後に別の紐付けがあった場合)は、
   * 保存せずに SafeLinkConflictError を投げる。
   */
  link(params: {
    applicationId: string;
    step: SafeTransactionLink["step"];
    safeAddress: string;
    safeTxHash: string;
    safeNonce: number;
    txHash: string | null;
    observedStatus: SafeTxStatus;
    linkedBy: Address;
    expectedLinkCount: number;
  }): Promise<SafeTransactionLink>;
  /** 指定した申請に紐付いた取引を、紐付けた時刻の新しい順で返す。 */
  listByApplications(applicationIds: string[]): Promise<SafeTransactionLink[]>;
  /**
   * 照合した取引 `safeTransactionId` を根拠に、工程の完了を記録する(状態更新と監査記録)。
   * 取引がいまも工程の現在の紐付けで、照合済み・tx hashが一致することを、同じDBトランザクションで確かめる。
   * 確かめられなければ SafeLinkChangedError、申請の状態が expectedStatus でなければ ConcurrentTransitionError を投げ、何も書き換えない。
   */
  confirmStep(params: {
    applicationId: string;
    field: SafeTransactionLink["step"];
    toStatus: string;
    expectedStatus: string;
    actorAddress: Address;
    txId: string;
    safeTransactionId: string;
  }): Promise<void>;
  /** 取得できた状態を記録する。取得に失敗したときは呼ばない(最後に確認できた状態と時刻を残す)。 */
  recordObservation(params: { id: string; observedStatus: SafeTxStatus; txHash: string | null }): Promise<void>;
}

export interface CheckinRepository {
  checkinToday(memberId: string): Promise<{ created: boolean; checkin: Checkin }>;
  /** その日の行の一言を上書きする。本人の行だけを対象にするため memberId も絞り込む。 */
  updateNote(memberId: string, checkinId: string, note: string | null): Promise<void>;
  listByMember(memberId: string): Promise<Checkin[]>;
}

export interface RateLimitRepository {
  /**
   * 1回分を数えて、上限内なら true、越えていれば false を返す。
   * 数え上げと判定はDB側の関数が1文で行う(同時呼び出しで上限を越えないため)。
   */
  consume(params: {
    bucket: string;
    subject: Address;
    limit: number;
    windowSeconds: number;
  }): Promise<boolean>;
}

export interface CommunityFieldRepository {
  /**
   * メンバーをまたいだ集計。`sinceDate`(JSTの日付、YYYY-MM-DD)以降のチェックインと、
   * Initiationの「気になること」の回答を数える。返すのは件数とタグ名だけで、
   * メンバーID・ウォレットアドレス・呼び名・回答本文はこの境界の外へ出さない(Issue #132)。
   */
  summary(sinceDate: string): Promise<CommunityField>;
}

export interface HealthRepository {
  /** 実DBへ読み取り専用の軽量な問い合わせを1回行う。失敗・中断時は例外を投げる。 */
  ping(signal: AbortSignal): Promise<void>;
}

export class DuplicateApplicationError extends Error {
  constructor(message = "active application already exists") {
    super(message);
    this.name = "DuplicateApplicationError";
  }
}

/** 完了を確定しようとした取引が、記録の時点で工程の現在の紐付けでなかった(照合中に紐付け直された等)ことを示す。 */
export class SafeLinkChangedError extends Error {
  constructor(message = "the verified safe transaction is no longer the step's current link") {
    super(message);
    this.name = "SafeLinkChangedError";
  }
}

/** 紐付けを確かめた後、保存するまでの間に、同じ申請・工程へ別の取引が紐付けられたことを示す。 */
export class SafeLinkConflictError extends Error {
  constructor(message = "another safe transaction was linked to the step") {
    super(message);
    this.name = "SafeLinkConflictError";
  }
}

/** その提案ID(safeTxHash)が、すでにいずれかの申請・工程に紐付いていることを示す。 */
export class DuplicateSafeTransactionError extends Error {
  constructor(message = "safe transaction is already linked") {
    super(message);
    this.name = "DuplicateSafeTransactionError";
  }
}

/** 検証時のステータスから変わっていたため、遷移を適用しなかったことを示す。 */
export class ConcurrentTransitionError extends Error {
  constructor(message = "application status changed since validation") {
    super(message);
    this.name = "ConcurrentTransitionError";
  }
}

export type Repositories = {
  members: MemberRepository;
  progress: ProgressRepository;
  applications: ApplicationRepository;
  safeTransactions: SafeTransactionRepository;
  checkins: CheckinRepository;
  rateLimits: RateLimitRepository;
  communityField: CommunityFieldRepository;
  health: HealthRepository;
};

export function getRepositories(): Repositories {
  return supabaseRepositories;
}
