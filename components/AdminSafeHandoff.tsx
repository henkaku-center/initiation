// ABOUTME: 承認済み申請の現在の工程について、開くSafe・入力する値・確認すること・次の操作を案内する(Issue #137)。
// ABOUTME: アプリはSafeの提案登録・署名・実行を行わない。値を渡し、済んだ工程のSafeは出さない。
"use client";

import { getAddress } from "viem";
import { handoffStage, SAFE_OPERATIONS, safeHomeUrl } from "@/lib/domain/safeHandoff";
import { AdminSafeTransaction } from "@/components/AdminSafeTransaction";
import { NEW_PROPOSAL_STATUSES } from "@/lib/domain/safeObservation";
import { CopyButton } from "@/components/CopyButton";
import type { ApplicationWithMember, SafeTransactionLink } from "@/lib/domain/types";
import { buttonStyles } from "@/lib/ui";

function HandoffValue({ name, value, copyLabel, mono = true }: { name: string; value: string; copyLabel: string; mono?: boolean }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[7rem_1fr] sm:items-center sm:gap-3">
      <dt className="font-semibold text-muted">{name}</dt>
      <dd className="text-foreground">
        <span className={mono ? "break-all font-mono text-xs" : undefined}>{value}</span>
        <span className="ml-1">
          <CopyButton label={copyLabel} value={value} />
        </span>
      </dd>
    </div>
  );
}

function SafeLink({ safeAddress, label }: { safeAddress: string; label: string }) {
  return (
    <a className={buttonStyles.secondary} href={safeHomeUrl(safeAddress)} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
}

const stepList = "list-decimal space-y-1 pl-5 leading-6 text-foreground";

export function AdminSafeHandoff({
  application,
  safeLinks = {},
}: {
  application: ApplicationWithMember;
  /** 工程ごとの現在の取引(その工程で最後に紐付けたもの)。 */
  safeLinks?: Partial<Record<SafeTransactionLink["step"], SafeTransactionLink>>;
}) {
  const stage = handoffStage(application);
  if (!stage) return null;

  // コピーする値はチェックサム付きにして、貼り付け先で桁の欠落や取り違えに気づけるようにする。
  const applicant = getAddress(application.walletAddress);
  const allowlistDone = stage !== "allowlist";
  // 提案済みの工程では、新しい提案の作成手順を出さない(二重の提案を防ぐ)。
  // 紐付けた提案が失敗した、または置換されて結果が出ていない場合だけ、作成手順を出し直す。
  const link = stage === "allowlist" || stage === "distribution" ? safeLinks[stage] : undefined;
  const canPropose = !link || NEW_PROPOSAL_STATUSES.includes(link.observedStatus);
  const proposedNote = (
    <p className="leading-6 text-foreground">
      この工程の提案は作成済みです。二重に実行されるのを防ぐため、新しい提案は作成しないでください。紐付けた取引の状況と次の操作は、下の欄で確認してください。署名の前に、提案の内容が上の値と一致することを二者で確認してください。
    </p>
  );

  return (
    <section className="mb-4 space-y-3 rounded-xl border border-border bg-surface-hover p-4 text-sm" aria-label="Safeでの処理">
      <p className="font-semibold text-foreground">
        Safeでの処理
        <small className="ml-2 font-normal text-muted">提案・署名・実行はSafeで行います。このアプリは実行しません。</small>
      </p>
      <ol className="space-y-1 text-muted">
        <li className={stage === "allowlist" ? "font-semibold text-foreground" : undefined} aria-current={stage === "allowlist" ? "step" : undefined}>
          1. Allowlistへ追加 → 2. 追加結果を確認{allowlistDone ? "（完了）" : "（いまここ）"}
        </li>
        <li className={stage === "distribution" ? "font-semibold text-foreground" : undefined} aria-current={stage === "distribution" ? "step" : undefined}>
          3. HENKAKUを配布 → 4. 配布結果を確認
          {stage === "done" ? "（完了）" : stage === "distribution" ? "（いまここ）" : "（Allowlist追加の後）"}
        </li>
      </ol>

      {stage === "allowlist" && (
        <>
          {canPropose && <SafeLink safeAddress={SAFE_OPERATIONS.allowlistSafe} label="Allowlist用Safeを開く" />}
          <dl className="space-y-1">
            <HandoffValue name="コントラクト" value={SAFE_OPERATIONS.tokenAddress} copyLabel="コントラクトをコピー" />
            <HandoffValue name="申請者アドレス" value={applicant} copyLabel="申請者アドレスをコピー" />
          </dl>
          {canPropose ? (
            <ol className={stepList}>
              <li>上のボタンでSafeを開き、ネットワークがPolygonであることを確認する。</li>
              <li>Apps から Transaction Builder を開き、コントラクトのアドレスを貼り付ける。</li>
              <li>
                メソッドに <code className="font-mono text-xs">{SAFE_OPERATIONS.allowlistMethod}</code> を選び、<code className="font-mono text-xs">user</code> に申請者アドレスを貼り付ける。
              </li>
              <li>コントラクトと申請者アドレスが上の値と全桁一致することを二者で確認してから、提案を作成する。</li>
              <li>作成した取引の詳細をSafeで開き、そのURLを下の「追加結果を確認」に貼り付けて紐付ける。</li>
              <li>Safeで署名・実行し、「状況を再取得する」で結果を確認する。</li>
              <li>照合済みになったら「追加済みにして次へ」を選ぶ。アプリが状況を取り直し、照合できた場合だけ完了として記録する。</li>
            </ol>
          ) : (
            proposedNote
          )}
          <AdminSafeTransaction application={application} step="allowlist" link={safeLinks.allowlist} />
        </>
      )}

      {stage === "distribution" && (
        <>
          {canPropose && <SafeLink safeAddress={SAFE_OPERATIONS.distributionSafe} label="配布用Safeを開く" />}
          <dl className="space-y-1">
            <HandoffValue name="送付先" value={applicant} copyLabel="送付先をコピー" />
            <HandoffValue name="トークン" value={SAFE_OPERATIONS.tokenAddress} copyLabel="トークンをコピー" />
            <HandoffValue
              name="数量"
              value={SAFE_OPERATIONS.distributionAmount}
              copyLabel="数量をコピー"
              mono={false}
            />
          </dl>
          {canPropose ? (
            <ol className={stepList}>
              <li>上のボタンでSafeを開き、ネットワークがPolygonであることを確認する。</li>
              <li>Send tokens で HENKAKU を選ぶ。同名の別トークンではなく、上のトークンのアドレスと一致するものを選ぶ。</li>
              <li>宛先に送付先を貼り付け、数量に {SAFE_OPERATIONS.distributionAmount} を入力する（{SAFE_OPERATIONS.distributionAmount} HENKAKU。weiの桁数にしない）。</li>
              <li>送付先・トークン・数量が上の値と一致し、この申請へ送付済みでないことを二者で確認してから、提案を作成する。</li>
              <li>作成した取引の詳細をSafeで開き、そのURLを下の「配布結果を確認」に貼り付けて紐付ける。</li>
              <li>Safeで署名・実行し、「状況を再取得する」で結果を確認する。</li>
              <li>照合済みになったら「照合結果で配布済みにする」を選ぶ。アプリが状況を取り直し、照合できた場合だけ完了として記録する。</li>
            </ol>
          ) : (
            proposedNote
          )}
          <AdminSafeTransaction application={application} step="distribution" link={safeLinks.distribution} />
        </>
      )}

      {stage === "done" && (
        <p className="leading-6 text-foreground">
          Allowlist追加と配布の記録が済んでいます。申請者の <code className="font-mono text-xs">/passport</code> の表示を確認し、
          {application.discordUsername ? `Discord（${application.discordUsername}）で` : "Discordで"}
          申請者へ完了を連絡してください。
        </p>
      )}
    </section>
  );
}
