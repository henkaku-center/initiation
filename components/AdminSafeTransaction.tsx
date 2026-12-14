// ABOUTME: 申請の現在の工程に、Safeの取引詳細URLを紐付ける欄と、最後に取得できた状況を表示する(Issue #137)。
// ABOUTME: 表示するのは保存済みの状態で、取得はボタンを押したときだけ。照合済みの取引に限り、工程の完了を確定する操作を出す。
"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmSafeStep, linkSafeTransaction, refreshSafeTransaction } from "@/app/admin/safeActions";
import { CopyButton } from "@/components/CopyButton";
import { formatJst } from "@/lib/datetime";
import { safeTxUrl } from "@/lib/domain/safeHandoff";
import { NEW_PROPOSAL_STATUSES, RELINK_STATUSES } from "@/lib/domain/safeObservation";
import type { ApplicationWithMember, SafeTransactionLink, SafeTxStatus } from "@/lib/domain/types";
import { safeTxStatusView } from "@/lib/safeTransactionLabels";
import { buttonStyles, inputStyles } from "@/lib/ui";

const STEP_TEXT = {
  allowlist: { title: "2. 追加結果を確認", confirm: "追加済みにして次へ" },
  // 下の手入力の「配布済みにする」と区別できる名前にする。
  distribution: { title: "4. 配布結果を確認", confirm: "照合結果で配布済みにする" },
} as const;

/** まだSafeで署名・実行の続きがある状態。それ以外は結果を見に行くだけになる。 */
const IN_PROGRESS: readonly SafeTxStatus[] = ["awaiting_confirmations", "awaiting_execution", "replacement_unconfirmed", "unknown"];

export function AdminSafeTransaction({
  application,
  step,
  link,
}: {
  application: ApplicationWithMember;
  step: SafeTransactionLink["step"];
  link?: SafeTransactionLink;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const text = STEP_TEXT[step];

  function run(action: () => Promise<{ ok: boolean; error?: string; notice?: string }>, onSuccess?: () => void) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        onSuccess?.();
        setNotice(result.notice ?? null);
      } else {
        setError(result.error ?? "操作に失敗しました");
      }
      // 完了にできなかった場合も、取り直した状況が保存されていることがある。
      router.refresh();
    });
  }

  const linkForm = (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => linkSafeTransaction({ applicationId: application.id, step, url }), () => setUrl(""));
      }}
    >
      <label className="min-w-0 grow">
        <span className="sr-only">Safeの取引詳細のURL</span>
        <input
          className={`${inputStyles} text-sm`}
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="Safeの取引詳細のURL（https://app.safe.global/transactions/tx?…）"
        />
      </label>
      <button className={buttonStyles.secondary} type="submit" disabled={pending || url.trim() === ""}>
        取引を紐付ける
      </button>
    </form>
  );

  const view = link ? safeTxStatusView[link.observedStatus] : null;

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <p className="font-semibold text-foreground">{text.title}</p>
      {!link || !view ? (
        <>
          <p className="leading-6 text-muted">
            Safeで提案を作成したら、その取引の詳細を開いたときのURLを貼り付けてください。内容が申請と一致する取引だけを紐付けます。紐付けただけでは、申請の状態は変わりません。
          </p>
          {linkForm}
        </>
      ) : (
        <>
          <dl className="space-y-1">
            <div className="grid gap-1 sm:grid-cols-[7rem_1fr] sm:gap-3">
              <dt className="font-semibold text-muted">状況</dt>
              <dd className="text-foreground">
                <strong>{view.label}</strong>
                <small className="ml-2 text-muted">（最終取得 {formatJst(link.observedAt)}）</small>
              </dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[7rem_1fr] sm:gap-3">
              <dt className="font-semibold text-muted">Safeの取引</dt>
              <dd className="break-all font-mono text-xs text-foreground">{link.safeTxHash}</dd>
            </div>
            {link.txHash && (
              <div className="grid gap-1 sm:grid-cols-[7rem_1fr] sm:items-center sm:gap-3">
                <dt className="font-semibold text-muted">tx hash</dt>
                <dd className="text-foreground">
                  <span className="break-all font-mono text-xs">{link.txHash}</span>
                  <span className="ml-1">
                    <CopyButton label="tx hashをコピー" value={link.txHash} />
                  </span>
                </dd>
              </div>
            )}
          </dl>
          <p className="leading-6 text-foreground">
            {view.next}
            {link.observedStatus === "verified" &&
              ` 「${text.confirm}」を押すと、状況を取り直し、照合できた場合だけこのtx hashで完了として記録します。`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {link.observedStatus === "verified" && (
              <button
                className={buttonStyles.primary}
                type="button"
                disabled={pending}
                onClick={() => run(() => confirmSafeStep({ applicationId: application.id, step }))}
              >
                {text.confirm}
              </button>
            )}
            <a
              className={buttonStyles.secondary}
              href={safeTxUrl(link.safeAddress, link.safeTxHash)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {IN_PROGRESS.includes(link.observedStatus) ? "Safeで続きを開く" : "Safeで取引を開く"}
            </a>
            <button
              className={buttonStyles.quiet}
              type="button"
              disabled={pending}
              onClick={() => run(() => refreshSafeTransaction({ applicationId: application.id, step }))}
            >
              状況を再取得する
            </button>
          </div>
          {/* 再試行や置換のときは、元の行を残したまま新しい取引を紐付ける。紐付いた提案がまだ実行されうる間は出さない。
              表示は保存済みの状態によるもので、紐付けるときにサーバーが取得し直して確かめる。 */}
          {NEW_PROPOSAL_STATUSES.includes(link.observedStatus) ? (
            <details>
              <summary className="cursor-pointer text-muted">別の取引を紐付け直す</summary>
              <div className="mt-2 space-y-2">
                <p className="leading-6 text-muted">
                  提案を作り直した場合に使います。紐付けるときに、これまでの取引が実行されず、結果も出ていないことを確かめます。これまでの紐付けは記録として残ります。
                </p>
                {linkForm}
              </div>
            </details>
          ) : RELINK_STATUSES.includes(link.observedStatus) ? (
            <details>
              <summary className="cursor-pointer text-muted">置換先の取引を紐付ける</summary>
              <div className="mt-2 space-y-2">
                <p className="leading-6 text-muted">
                  Safeで、この提案と同じnonceで実行された取引の詳細を開き、そのURLを貼り付けてください。それ以外の取引は紐付けられません。これまでの紐付けは記録として残ります。
                </p>
                {linkForm}
              </div>
            </details>
          ) : null}
        </>
      )}
      {notice && (
        <p className="leading-6 text-foreground" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="font-semibold text-rose-600 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
