// ABOUTME: /admin の申請行が状態に応じた操作だけを出すことを固定する。
// ABOUTME: 配布の操作は Allowlist 追加済みになるまで表示しない(Issue #112)。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminApplicationRow } from "@/components/AdminApplicationRow";
import type { Address, ApplicationWithMember, SafeTransactionLink } from "@/lib/domain/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/admin/actions", () => ({ transitionApplication: vi.fn() }));
vi.mock("@/app/admin/safeActions", () => ({
  confirmSafeStep: vi.fn(),
  linkSafeTransaction: vi.fn(),
  refreshSafeTransaction: vi.fn(),
}));

function application(overrides: Partial<ApplicationWithMember> = {}): ApplicationWithMember {
  return {
    id: "a1",
    memberId: "m1",
    reviewStatus: "approved",
    allowlistStatus: "pending",
    distributionStatus: "pending",
    distributionTxId: null,
    reason: null,
    createdAt: "2026-09-15T00:00:00Z",
    updatedAt: "2026-09-15T00:00:00Z",
    walletAddress: `0x${"11".repeat(20)}` as Address,
    displayName: null,
    discordUsername: null,
    ...overrides,
  };
}
type SafeLinks = Partial<Record<SafeTransactionLink["step"], SafeTransactionLink>>;
const render = (app: ApplicationWithMember, safeLinks?: SafeLinks) =>
  renderToStaticMarkup(
    createElement("table", null, createElement("tbody", null, createElement(AdminApplicationRow, { application: app, safeLinks }))),
  );

describe("AdminApplicationRow", () => {
  it("shows the applicant's Discord name so operators can reach them", () => {
    // 承認後の連絡手段。Runbookが外部に置いていた連絡先をアプリ側に出す(Issue #117)。
    const html = render(application({ discordUsername: "traveler" }));
    expect(html).toContain("traveler");
  });

  it("marks the Discord name as missing rather than leaving the cell blank", () => {
    const html = render(application({ discordUsername: null }));
    expect(html).toContain("Discord 未登録");
  });

  it("shows only the allowlist controls right after approval", () => {
    const html = render(application());
    expect(html).toContain("Allowlist 追加済みにする");
    expect(html).toContain("Allowlist 失敗として記録");
    expect(html).not.toContain("配布済みにする");
    expect(html).not.toContain("配布 失敗として記録");
    expect(html).not.toContain('placeholder="0x…"');
    expect(html).toContain("Allowlist 追加後に配布を記録できます");
  });

  it("keeps the distribution controls hidden while the allowlist attempt has failed", () => {
    const html = render(application({ allowlistStatus: "failed" }));
    expect(html).toContain("Allowlist 追加済みにする");
    expect(html).not.toContain("配布済みにする");
    expect(html).toContain("Allowlist 追加後に配布を記録できます");
  });

  it("shows the distribution controls once the allowlist is added", () => {
    const html = render(application({ allowlistStatus: "added" }));
    expect(html).not.toContain("Allowlist 追加済みにする");
    expect(html).toContain("配布済みにする");
    expect(html).toContain("配布 失敗として記録");
    expect(html).not.toContain("Allowlist 追加後に配布を記録できます");
  });

  it("allows retrying a failed distribution after the allowlist is added", () => {
    const html = render(application({ allowlistStatus: "added", distributionStatus: "failed" }));
    expect(html).toContain("配布済みにする");
    expect(html).toContain("配布 失敗として記録");
  });

  it("shows no execution controls once distribution is sent", () => {
    const html = render(application({ allowlistStatus: "added", distributionStatus: "sent", distributionTxId: "0xabc" }));
    expect(html).not.toContain("配布済みにする");
    expect(html).not.toContain("失敗として記録");
    expect(html).not.toContain("Allowlist 追加後に配布を記録できます");
  });

  // Safeへの受け渡し(Issue #137)。値の正本はRunbookの運用入力。
  const ALLOWLIST_SAFE = "0x3F1D35bF5f182D7b4ef95a3f298f059BC33d2020";
  const DISTRIBUTION_SAFE = "0x1C9D58eBd2A9F4952C2A4a8f9906FeF133056a33";
  const TOKEN = "0x0cc91a5FFC2E9370eC565Ab42ECE33bbC08C11a2";

  it("hands the allowlist step over to the allowlist Safe after approval", () => {
    const html = render(application());
    expect(html).toContain(`href="https://app.safe.global/home?safe=matic:${ALLOWLIST_SAFE}"`);
    expect(html).toContain("Allowlist用Safeを開く");
    expect(html).toContain("addWhitelistUser");
    expect(html).toContain(TOKEN);
    expect(html).toContain("申請者アドレスをコピー");
    expect(html).toContain("コントラクトをコピー");
  });

  it("does not offer the distribution Safe before the allowlist is added", () => {
    for (const allowlistStatus of ["pending", "failed"] as const) {
      const html = render(application({ allowlistStatus }));
      expect(html).not.toContain(DISTRIBUTION_SAFE);
      expect(html).not.toContain("配布用Safeを開く");
    }
  });

  it("hands the distribution step over to the distribution Safe once the allowlist is added", () => {
    const html = render(application({ allowlistStatus: "added" }));
    expect(html).toContain(`href="https://app.safe.global/home?safe=matic:${DISTRIBUTION_SAFE}"`);
    expect(html).toContain("配布用Safeを開く");
    expect(html).toContain("10 HENKAKU");
    expect(html).toContain("送付先をコピー");
    expect(html).toContain("数量をコピー");
    // 済んだ工程のSafeは出さない(配布用Safeとの取り違えを防ぐ)。
    expect(html).not.toContain(ALLOWLIST_SAFE);
    expect(html).not.toContain("Allowlist用Safeを開く");
  });

  it("opens Safe links in a new tab without leaking the admin page as opener", () => {
    const html = render(application());
    expect(html).toMatch(/target="_blank"[^>]*rel="noopener noreferrer"|rel="noopener noreferrer"[^>]*target="_blank"/);
  });

  it("points to the completion notice once distribution is sent", () => {
    const html = render(
      application({ allowlistStatus: "added", distributionStatus: "sent", distributionTxId: "0xabc", discordUsername: "traveler" }),
    );
    expect(html).toContain("申請者へ完了を連絡");
    expect(html).not.toContain(ALLOWLIST_SAFE);
    expect(html).not.toContain(DISTRIBUTION_SAFE);
  });

  it("shows no Safe handoff before approval or after rejection", () => {
    for (const reviewStatus of ["pending", "needs_info", "rejected"] as const) {
      const html = render(application({ reviewStatus }));
      expect(html).not.toContain("app.safe.global");
      expect(html).not.toContain("addWhitelistUser");
    }
  });

  // 取引URLの紐付けと状況の表示(Issue #137)。完了の確定は、この表示とは別の操作のまま。
  const SAFE_TX = `0x${"a1".repeat(32)}`;
  const TX_HASH = `0x${"c3".repeat(32)}`;
  const safeLink = (overrides: Partial<SafeTransactionLink> = {}): SafeTransactionLink => ({
    id: "l1",
    applicationId: "a1",
    step: "allowlist",
    safeAddress: ALLOWLIST_SAFE.toLowerCase() as Address,
    safeTxHash: SAFE_TX,
    safeNonce: 381,
    txHash: null,
    observedStatus: "awaiting_confirmations",
    observedAt: "2026-12-14T03:00:00Z",
    linkedBy: `0x${"22".repeat(20)}` as Address,
    createdAt: "2026-12-14T03:00:00Z",
    ...overrides,
  });

  it("asks for the Safe transaction link while nothing is linked to the current step", () => {
    const html = render(application());
    expect(html).toContain("Safeの取引詳細のURL");
    expect(html).toContain("取引を紐付ける");
    expect(html).not.toContain("最終取得");
    expect(html).not.toContain("Safeで続きを開く");
  });

  it("shows the linked transaction's last observed status, when it was observed, and how to continue", () => {
    const html = render(application(), { allowlist: safeLink() });
    expect(html).toContain("署名待ち");
    expect(html).toContain("2026/12/14 12:00:00");
    expect(html).toContain("状況を再取得する");
    expect(html).toContain("Safeで続きを開く");
    // 提案済みなら取引の詳細へ直接戻れるようにし、作成手順を繰り返させない。
    expect(html).toContain(
      `href="https://app.safe.global/transactions/tx?safe=matic:${ALLOWLIST_SAFE}&amp;id=multisig_${ALLOWLIST_SAFE}_${SAFE_TX}"`,
    );
    expect(html).toContain(SAFE_TX);
  });

  it("offers to record the allowlist step once its transaction is verified", () => {
    const html = render(application(), { allowlist: safeLink({ observedStatus: "verified", txHash: TX_HASH }) });
    expect(html).toContain("照合済み");
    expect(html).toContain(TX_HASH);
    expect(html).toContain(">追加済みにして次へ<");
    expect(html).toContain("申請の状態はまだ変わっていません");
  });

  it("offers to record the distribution step once its transaction is verified", () => {
    const link = safeLink({ step: "distribution", safeAddress: DISTRIBUTION_SAFE.toLowerCase() as Address, observedStatus: "verified", txHash: TX_HASH });
    const html = render(application({ allowlistStatus: "added" }), { distribution: link });
    expect(html).toContain(">照合結果で配布済みにする<");
    expect(html).not.toContain(">追加済みにして次へ<");
  });

  it.each([
    "awaiting_confirmations",
    "awaiting_execution",
    "awaiting_finality",
    "unverified",
    "failed",
    "replacement_unconfirmed",
    "replaced",
    "replaced_executed",
    "unknown",
  ] as const)("does not offer to record completion while the transaction is %s", (observedStatus) => {
    const html = render(application(), { allowlist: safeLink({ observedStatus, txHash: TX_HASH }) });
    // 手順の説明にも同じ名前が出るため、ボタンそのものがないことを見る。
    expect(html).not.toContain(">追加済みにして次へ<");
    expect(html).not.toContain(">照合結果で配布済みにする<");
  });

  it("tells the operator, in the step list, to finish with the verified result rather than typing the tx hash", () => {
    const allowlist = render(application());
    expect(allowlist).toContain("照合済みになったら「追加済みにして次へ」を選ぶ");
    const distribution = render(application({ allowlistStatus: "added" }));
    expect(distribution).toContain("照合済みになったら「照合結果で配布済みにする」を選ぶ");
  });

  it("does not offer to record completion while nothing is linked", () => {
    expect(render(application())).not.toContain(">追加済みにして次へ<");
  });

  it.each([
    ["replacement_unconfirmed", "取消・置換を確認中"],
    ["replaced_executed", "置換先で処理済み"],
  ] as const)("does not suggest creating a new proposal while the transaction is %s", (observedStatus, label) => {
    const html = render(application(), { allowlist: safeLink({ observedStatus }) });
    expect(html).toContain(label);
    expect(html).toContain("新しい提案は作成しないでください");
  });

  // 二重の提案を防ぐ。提案済みの工程では、新しい提案の作成手順と紐付け直しを出さない。
  const PROPOSED = [
    "awaiting_confirmations",
    "awaiting_execution",
    "awaiting_finality",
    "verified",
    "unverified",
    "unknown",
    "replacement_unconfirmed",
    "replaced_executed",
  ] as const;

  it.each(PROPOSED)("hides the steps for creating a proposal once a proposal is %s", (observedStatus) => {
    const html = render(application(), { allowlist: safeLink({ observedStatus }) });
    expect(html).not.toContain("Allowlist用Safeを開く");
    expect(html).not.toContain("Transaction Builder");
    expect(html).toContain("提案は作成済みです");
    // 署名時に二者で照合できるよう、値は出し続ける。
    expect(html).toContain("申請者アドレスをコピー");
  });

  it("hides the steps for creating a distribution proposal once one is linked", () => {
    const html = render(application({ allowlistStatus: "added" }), {
      distribution: safeLink({ step: "distribution", safeAddress: DISTRIBUTION_SAFE.toLowerCase() as Address, observedStatus: "awaiting_execution" }),
    });
    expect(html).not.toContain("配布用Safeを開く");
    expect(html).not.toContain("Send tokens");
    expect(html).toContain("提案は作成済みです");
  });

  it.each(["awaiting_confirmations", "awaiting_execution", "awaiting_finality", "verified", "unverified", "unknown"] as const)(
    "offers no way to link another transaction while the proposal is %s",
    (observedStatus) => {
      const html = render(application(), { allowlist: safeLink({ observedStatus }) });
      expect(html).not.toContain("別の取引を紐付け直す");
      expect(html).not.toContain("取引を紐付ける");
    },
  );

  it.each(["replacement_unconfirmed", "replaced_executed"] as const)(
    "offers linking only the replacing transaction while the proposal is %s",
    (observedStatus) => {
      const html = render(application(), { allowlist: safeLink({ observedStatus }) });
      expect(html).toContain("置換先の取引を紐付ける");
      expect(html).toContain("取引を紐付ける");
    },
  );

  it.each(["failed", "replaced"] as const)("shows the steps for a new proposal again once the proposal is %s", (observedStatus) => {
    const html = render(application(), { allowlist: safeLink({ observedStatus }) });
    expect(html).toContain("Allowlist用Safeを開く");
    expect(html).toContain("Transaction Builder");
    expect(html).toContain("別の取引を紐付け直す");
    expect(html).not.toContain("提案は作成済みです");
  });

  it("shows only the current step's transaction", () => {
    const links = {
      allowlist: safeLink({ observedStatus: "verified", txHash: TX_HASH }),
      distribution: safeLink({
        id: "l2",
        step: "distribution",
        safeAddress: DISTRIBUTION_SAFE.toLowerCase() as Address,
        safeTxHash: `0x${"b2".repeat(32)}`,
        observedStatus: "awaiting_execution",
      }),
    };
    const html = render(application({ allowlistStatus: "added" }), links);
    expect(html).toContain("実行待ち");
    expect(html).toContain(`0x${"b2".repeat(32)}`);
    expect(html).not.toContain(SAFE_TX);
    expect(html).not.toContain(ALLOWLIST_SAFE);
  });

  it("lets the operator link a different transaction after a retry", () => {
    const html = render(application(), { allowlist: safeLink({ observedStatus: "failed" }) });
    expect(html).toContain("実行に失敗");
    expect(html).toContain("別の取引を紐付け直す");
    expect(html).toContain("取引を紐付ける");
  });

  it("shows no transaction controls before approval or once everything is recorded", () => {
    const before = render(application({ reviewStatus: "pending" }), { allowlist: safeLink() });
    const done = render(application({ allowlistStatus: "added", distributionStatus: "sent", distributionTxId: "0xabc" }), {
      allowlist: safeLink(),
    });
    for (const html of [before, done]) {
      expect(html).not.toContain("取引を紐付ける");
      expect(html).not.toContain("最終取得");
    }
  });

  it("shows no execution controls before approval", () => {
    const html = render(application({ reviewStatus: "pending" }));
    expect(html).toContain("承認");
    expect(html).not.toContain("Allowlist 追加済みにする");
    expect(html).not.toContain("配布済みにする");
  });
});
