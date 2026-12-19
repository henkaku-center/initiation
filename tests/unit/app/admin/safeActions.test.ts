// ABOUTME: Safeの取引を申請の工程へ紐付けるAction・状況を再取得するActionの、認可・検証・保存の境界を検証する(Issue #137)。
// ABOUTME: 申請と照合できない取引を保存しないこと、取得できないときに保存済みの状態を書き換えないこと、
// ABOUTME: 完了の確定が押された時点の照合結果だけを根拠にすることを確認する。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import type { SafeServiceTx } from "@/lib/domain/safeTransaction";
import type { Address, ApplicationWithMember, SafeTransactionLink } from "@/lib/domain/types";

const {
  listAllMock,
  transitionMock,
  confirmStepMock,
  linkMock,
  listLinksMock,
  recordObservationMock,
  requireAdminMock,
  consumeMock,
  observeMock,
  MockForbiddenError,
  MockUnauthenticatedError,
  MockDuplicateSafeTransactionError,
  MockSafeLinkConflictError,
  MockConcurrentTransitionError,
  MockSafeLinkChangedError,
} = vi.hoisted(() => {
  class MockForbiddenError extends Error {}
  class MockUnauthenticatedError extends Error {}
  class MockDuplicateSafeTransactionError extends Error {}
  class MockSafeLinkConflictError extends Error {}
  class MockConcurrentTransitionError extends Error {}
  class MockSafeLinkChangedError extends Error {}
  return {
    listAllMock: vi.fn(),
    transitionMock: vi.fn(),
    confirmStepMock: vi.fn(),
    linkMock: vi.fn(),
    listLinksMock: vi.fn(),
    recordObservationMock: vi.fn(),
    requireAdminMock: vi.fn(),
    consumeMock: vi.fn(),
    observeMock: vi.fn(),
    MockForbiddenError,
    MockUnauthenticatedError,
    MockDuplicateSafeTransactionError,
    MockSafeLinkConflictError,
    MockConcurrentTransitionError,
    MockSafeLinkChangedError,
  };
});

vi.mock("@/lib/repositories", () => ({
  getRepositories: () => ({
    applications: { listAll: listAllMock, transition: transitionMock },
    safeTransactions: {
      link: linkMock,
      listByApplications: listLinksMock,
      recordObservation: recordObservationMock,
      confirmStep: confirmStepMock,
    },
    rateLimits: { consume: consumeMock },
  }),
  DuplicateSafeTransactionError: MockDuplicateSafeTransactionError,
  SafeLinkConflictError: MockSafeLinkConflictError,
  ConcurrentTransitionError: MockConcurrentTransitionError,
  SafeLinkChangedError: MockSafeLinkChangedError,
}));
vi.mock("@/lib/auth/guards", () => ({
  requireAdmin: requireAdminMock,
  ForbiddenError: MockForbiddenError,
  UnauthenticatedError: MockUnauthenticatedError,
}));
vi.mock("@/lib/safe/reader", () => ({ createSafeReader: () => ({}) }));
vi.mock("@/lib/safe/observe", () => ({ observeLinkedSafeTx: observeMock }));

import { confirmSafeStep, linkSafeTransaction, refreshSafeTransaction } from "@/app/admin/safeActions";

const ADMIN = `0x${"22".repeat(20)}` as Address;
const APPLICANT = `0x${"11".repeat(20)}` as Address;
const SAFE_TX = `0x${"a1".repeat(32)}`;
const TX_HASH = `0x${"c3".repeat(32)}`;
const txUrl = (safe: string, hash = SAFE_TX) => `https://app.safe.global/transactions/tx?safe=matic:${safe}&id=multisig_${safe}_${hash}`;
const ALLOWLIST_URL = txUrl(SAFE_OPERATIONS.allowlistSafe);

function application(overrides: Partial<ApplicationWithMember> = {}): ApplicationWithMember {
  return {
    id: "a1",
    memberId: "m1",
    reviewStatus: "approved",
    allowlistStatus: "pending",
    distributionStatus: "pending",
    distributionTxId: null,
    reason: null,
    createdAt: "t",
    updatedAt: "t",
    walletAddress: APPLICANT,
    displayName: null,
    discordUsername: null,
    ...overrides,
  };
}
const serviceTx = (overrides: Partial<SafeServiceTx> = {}): SafeServiceTx => ({
  safe: SAFE_OPERATIONS.allowlistSafe,
  to: SAFE_OPERATIONS.tokenAddress,
  value: "0",
  data: "0x",
  operation: 0,
  nonce: 381,
  safeTxHash: SAFE_TX,
  transactionHash: null,
  blockNumber: null,
  isExecuted: false,
  isSuccessful: null,
  confirmationsRequired: 2,
  confirmationCount: 1,
  ...overrides,
});
const storedLink = (overrides: Partial<SafeTransactionLink> = {}): SafeTransactionLink => ({
  id: "l1",
  applicationId: "a1",
  step: "allowlist",
  safeAddress: SAFE_OPERATIONS.allowlistSafe.toLowerCase() as Address,
  safeTxHash: SAFE_TX,
  safeNonce: 381,
  txHash: null,
  observedStatus: "awaiting_confirmations",
  observedAt: "2026-12-14T00:00:00Z",
  linkedBy: ADMIN,
  createdAt: "2026-12-14T00:00:00Z",
  ...overrides,
});

beforeEach(() => {
  for (const mock of [listAllMock, transitionMock, confirmStepMock, linkMock, listLinksMock, recordObservationMock, requireAdminMock, consumeMock, observeMock]) {
    mock.mockReset();
  }
  requireAdminMock.mockResolvedValue({ address: ADMIN });
  consumeMock.mockResolvedValue(true);
  listAllMock.mockResolvedValue([application()]);
  listLinksMock.mockResolvedValue([]);
  observeMock.mockResolvedValue({ ok: true, tx: serviceTx(), status: "awaiting_confirmations", problems: [] });
});

describe("linkSafeTransaction", () => {
  const params = { applicationId: "a1", step: "allowlist" as const, url: ALLOWLIST_URL };

  it("saves the transaction with what was observed and who linked it", async () => {
    const result = await linkSafeTransaction(params);

    expect(result).toEqual({ ok: true });
    expect(observeMock).toHaveBeenCalledWith(expect.anything(), { step: "allowlist", applicant: APPLICANT, safeTxHash: SAFE_TX });
    expect(linkMock).toHaveBeenCalledWith({
      applicationId: "a1",
      step: "allowlist",
      safeAddress: SAFE_OPERATIONS.allowlistSafe,
      safeTxHash: SAFE_TX,
      safeNonce: 381,
      txHash: null,
      observedStatus: "awaiting_confirmations",
      linkedBy: ADMIN,
      expectedLinkCount: 0,
    });
  });

  it("stores the on-chain tx hash of an already executed transaction", async () => {
    observeMock.mockResolvedValue({
      ok: true,
      tx: serviceTx({ isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
      status: "verified",
      problems: [],
    });
    await linkSafeTransaction(params);
    expect(linkMock).toHaveBeenCalledWith(expect.objectContaining({ txHash: TX_HASH, observedStatus: "verified" }));
  });

  it("never changes the application's status", async () => {
    observeMock.mockResolvedValue({
      ok: true,
      tx: serviceTx({ isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
      status: "verified",
      problems: [],
    });
    await linkSafeTransaction(params);
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-admin", () => requireAdminMock.mockRejectedValue(new MockForbiddenError())],
    ["a signed-out visitor", () => requireAdminMock.mockRejectedValue(new MockUnauthenticatedError())],
  ])("refuses %s before reading anything", async (_name, arrange) => {
    arrange();
    const result = await linkSafeTransaction(params);
    expect(result).toEqual({ ok: false, error: "権限がありません" });
    expect(consumeMock).not.toHaveBeenCalled();
    expect(listAllMock).not.toHaveBeenCalled();
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("consumes the rate limit before any lookup, and stops when it is exceeded", async () => {
    consumeMock.mockResolvedValue(false);
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("多すぎます");
    expect(consumeMock).toHaveBeenCalledWith(expect.objectContaining({ bucket: "safe_transaction_lookup", subject: ADMIN }));
    expect(listAllMock).not.toHaveBeenCalled();
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown step", async () => {
    const result = await linkSafeTransaction({ ...params, step: "review" as never });
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown application", async () => {
    const result = await linkSafeTransaction({ ...params, applicationId: "missing" });
    expect(result).toEqual({ ok: false, error: "申請が見つかりません" });
    expect(observeMock).not.toHaveBeenCalled();
  });

  it.each([
    ["not approved yet", application({ reviewStatus: "pending" }), "allowlist"],
    ["rejected", application({ reviewStatus: "rejected" }), "allowlist"],
    ["still before the allowlist is added, for a distribution", application(), "distribution"],
    ["already past the allowlist step", application({ allowlistStatus: "added" }), "allowlist"],
    ["already completed", application({ allowlistStatus: "added", distributionStatus: "sent" }), "distribution"],
  ] as const)("does not link while the application is %s", async (_name, app, step) => {
    listAllMock.mockResolvedValue([app]);
    const safe = step === "allowlist" ? SAFE_OPERATIONS.allowlistSafe : SAFE_OPERATIONS.distributionSafe;
    const result = await linkSafeTransaction({ applicationId: "a1", step, url: txUrl(safe) });
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
    expect(linkMock).not.toHaveBeenCalled();
  });

  it.each([
    ["text that is not a URL", "0xabc"],
    ["a link to another site", `https://example.com/transactions/tx?safe=matic:${SAFE_OPERATIONS.allowlistSafe}&id=multisig_${SAFE_OPERATIONS.allowlistSafe}_${SAFE_TX}`],
    ["a link to the Safe's home", `https://app.safe.global/home?safe=matic:${SAFE_OPERATIONS.allowlistSafe}`],
    ["a transaction on another network", ALLOWLIST_URL.replace("matic:", "eth:")],
    ["a transaction of the other official Safe", txUrl(SAFE_OPERATIONS.distributionSafe)],
  ])("rejects %s without asking the service", async (_name, url) => {
    const result = await linkSafeTransaction({ ...params, url });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(observeMock).not.toHaveBeenCalled();
    expect(linkMock).not.toHaveBeenCalled();
  });

  it.each(["not_found", "unavailable"] as const)("does not save when the transaction is %s", async (reason) => {
    observeMock.mockResolvedValue({ ok: false, reason });
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("紐付けていません");
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("does not save a transaction whose content differs from the application, and says what differs", async () => {
    observeMock.mockResolvedValue({ ok: false, reason: "mismatch", fields: ["to", "data"] });
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("宛先のコントラクト");
    expect(result.error).toContain("操作内容");
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("reports a transaction that is already linked", async () => {
    linkMock.mockRejectedValue(new MockDuplicateSafeTransactionError());
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("すでに");
  });

  it("lets unexpected repository errors surface", async () => {
    linkMock.mockRejectedValue(new Error("db down"));
    await expect(linkSafeTransaction(params)).rejects.toThrow("db down");
  });
});

describe("linkSafeTransaction: 二重の提案を防ぐ", () => {
  const OLD_TX = `0x${"b2".repeat(32)}`;
  const NEW_TX = SAFE_TX;
  const params = { applicationId: "a1", step: "allowlist" as const, url: ALLOWLIST_URL };
  const existing = (overrides: Partial<SafeTransactionLink> = {}) =>
    storedLink({ id: "old", safeTxHash: OLD_TX, safeNonce: 380, createdAt: "2026-12-13T00:00:00Z", ...overrides });

  /** 既存の取引と新しい取引の、取得し直した結果を取引ごとに返す。 */
  function observeEach(results: Record<string, unknown>) {
    observeMock.mockImplementation(async (_reader: unknown, input: { safeTxHash: string }) => results[input.safeTxHash]);
  }
  const fresh = (hash: string, status: string, tx: Partial<SafeServiceTx> = {}) => ({
    ok: true,
    tx: serviceTx({ safeTxHash: hash, ...tx }),
    status,
    problems: [],
  });
  const newProposal = fresh(NEW_TX, "awaiting_confirmations", { nonce: 381 });

  it.each(["awaiting_confirmations", "awaiting_execution"])(
    "does not link another proposal while the existing one is %s",
    async (status) => {
      listLinksMock.mockResolvedValue([existing({ observedStatus: "failed" })]);
      observeEach({ [OLD_TX]: fresh(OLD_TX, status, { nonce: 380 }), [NEW_TX]: newProposal });

      const result = await linkSafeTransaction(params);

      expect(result.ok).toBe(false);
      expect(result.error).toContain("署名・実行されうる提案");
      expect(linkMock).not.toHaveBeenCalled();
    },
  );

  it("judges by the state fetched now, not the stored one", async () => {
    listLinksMock.mockResolvedValue([existing({ observedStatus: "awaiting_execution" })]);
    observeEach({ [OLD_TX]: fresh(OLD_TX, "failed", { nonce: 380, isExecuted: true, isSuccessful: false }), [NEW_TX]: newProposal });

    const result = await linkSafeTransaction(params);

    expect(result).toEqual({ ok: true });
    expect(linkMock).toHaveBeenCalledWith(expect.objectContaining({ safeTxHash: NEW_TX, expectedLinkCount: 1 }));
    // 取得し直した既存の取引の状態も保存する。
    expect(recordObservationMock).toHaveBeenCalledWith({ id: "old", observedStatus: "failed", txHash: null });
  });

  it("checks every link of the step, not only the latest", async () => {
    listLinksMock.mockResolvedValue([
      existing({ id: "older", safeTxHash: `0x${"b3".repeat(32)}`, createdAt: "2026-12-12T00:00:00Z" }),
      existing(),
    ]);
    observeEach({
      [`0x${"b3".repeat(32)}`]: fresh(`0x${"b3".repeat(32)}`, "awaiting_execution", { nonce: 379 }),
      [OLD_TX]: fresh(OLD_TX, "replaced", { nonce: 380 }),
      [NEW_TX]: newProposal,
    });

    const result = await linkSafeTransaction(params);

    expect(result.ok).toBe(false);
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("allows a new proposal once the existing one is replaced without the operation being done", async () => {
    listLinksMock.mockResolvedValue([existing()]);
    observeEach({ [OLD_TX]: fresh(OLD_TX, "replaced", { nonce: 380 }), [NEW_TX]: newProposal });
    expect(await linkSafeTransaction(params)).toEqual({ ok: true });
    expect(linkMock).toHaveBeenCalled();
  });

  it("does not link a new proposal when the replacement already did the operation", async () => {
    listLinksMock.mockResolvedValue([existing()]);
    observeEach({ [OLD_TX]: fresh(OLD_TX, "replaced_executed", { nonce: 380 }), [NEW_TX]: newProposal });

    const result = await linkSafeTransaction(params);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("置換先の取引");
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("links the transaction executed at the existing proposal's nonce", async () => {
    listLinksMock.mockResolvedValue([existing()]);
    observeEach({
      [OLD_TX]: fresh(OLD_TX, "replaced_executed", { nonce: 380 }),
      [NEW_TX]: fresh(NEW_TX, "verified", { nonce: 380, isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
    });
    expect(await linkSafeTransaction(params)).toEqual({ ok: true });
    expect(linkMock).toHaveBeenCalledWith(expect.objectContaining({ safeTxHash: NEW_TX, observedStatus: "verified" }));
  });

  it("does not link another transaction while the existing one is executed", async () => {
    listLinksMock.mockResolvedValue([existing()]);
    observeEach({
      [OLD_TX]: fresh(OLD_TX, "verified", { nonce: 380, isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
      [NEW_TX]: newProposal,
    });
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("すでに実行されています");
    expect(linkMock).not.toHaveBeenCalled();
  });

  it.each([
    ["unavailable", { ok: false, reason: "unavailable" }],
    ["not found", { ok: false, reason: "not_found" }],
    ["no longer matching", { ok: false, reason: "mismatch", fields: ["data"] }],
  ])("does not link while an existing transaction is %s", async (_name, observation) => {
    listLinksMock.mockResolvedValue([existing()]);
    observeEach({ [OLD_TX]: observation, [NEW_TX]: newProposal });

    const result = await linkSafeTransaction(params);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("紐付けていません");
    expect(linkMock).not.toHaveBeenCalled();
    expect(recordObservationMock).not.toHaveBeenCalled();
  });

  it("ignores links of the other step", async () => {
    listAllMock.mockResolvedValue([application({ allowlistStatus: "added" })]);
    listLinksMock.mockResolvedValue([existing({ step: "allowlist", observedStatus: "verified" })]);
    observeMock.mockResolvedValue(fresh(NEW_TX, "awaiting_confirmations", { safe: SAFE_OPERATIONS.distributionSafe }));

    const result = await linkSafeTransaction({ applicationId: "a1", step: "distribution", url: txUrl(SAFE_OPERATIONS.distributionSafe) });

    expect(result).toEqual({ ok: true });
    expect(observeMock).toHaveBeenCalledTimes(1);
    expect(linkMock).toHaveBeenCalledWith(expect.objectContaining({ step: "distribution", expectedLinkCount: 0 }));
  });

  it("reports the same proposal as already linked without fetching the others", async () => {
    listLinksMock.mockResolvedValue([existing({ safeTxHash: NEW_TX })]);
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("すでに申請に紐付いています");
    expect(observeMock).not.toHaveBeenCalled();
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("asks for a reload when the step may have completed or another transaction may have been linked", async () => {
    linkMock.mockRejectedValue(new MockSafeLinkConflictError());
    const result = await linkSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("この工程が完了したか、別の取引がこの工程に紐付けられた");
    expect(result.error).toContain("再読み込み");
  });
});

describe("refreshSafeTransaction", () => {
  const params = { applicationId: "a1", step: "allowlist" as const };

  beforeEach(() => {
    listLinksMock.mockResolvedValue([storedLink()]);
  });

  it("records the newly observed status and tx hash on the step's current transaction", async () => {
    observeMock.mockResolvedValue({
      ok: true,
      tx: serviceTx({ isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
      status: "awaiting_finality",
      problems: ["not_finalized"],
    });

    const result = await refreshSafeTransaction(params);

    expect(result).toEqual({ ok: true });
    expect(observeMock).toHaveBeenCalledWith(expect.anything(), { step: "allowlist", applicant: APPLICANT, safeTxHash: SAFE_TX });
    expect(recordObservationMock).toHaveBeenCalledWith({ id: "l1", observedStatus: "awaiting_finality", txHash: TX_HASH });
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it("refreshes the most recently linked transaction of that step only", async () => {
    listLinksMock.mockResolvedValue([
      storedLink({ id: "old", createdAt: "2026-12-10T00:00:00Z" }),
      storedLink({ id: "new", safeTxHash: `0x${"b2".repeat(32)}`, createdAt: "2026-12-12T00:00:00Z" }),
      storedLink({ id: "dist", step: "distribution", createdAt: "2026-12-13T00:00:00Z" }),
    ]);
    await refreshSafeTransaction(params);
    expect(recordObservationMock).toHaveBeenCalledWith(expect.objectContaining({ id: "new" }));
  });

  it.each(["not_found", "unavailable"] as const)("keeps the stored status when the transaction is %s", async (reason) => {
    observeMock.mockResolvedValue({ ok: false, reason });
    const result = await refreshSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("取得できませんでした");
    expect(recordObservationMock).not.toHaveBeenCalled();
  });

  it("keeps the stored status when the service now returns different content for the linked transaction", async () => {
    observeMock.mockResolvedValue({ ok: false, reason: "mismatch", fields: ["data"] });
    const result = await refreshSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(recordObservationMock).not.toHaveBeenCalled();
  });

  it("reports when nothing is linked to the step", async () => {
    listLinksMock.mockResolvedValue([storedLink({ step: "distribution" })]);
    const result = await refreshSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("refuses a non-admin and respects the rate limit", async () => {
    requireAdminMock.mockRejectedValueOnce(new MockForbiddenError());
    expect(await refreshSafeTransaction(params)).toEqual({ ok: false, error: "権限がありません" });

    consumeMock.mockResolvedValue(false);
    const limited = await refreshSafeTransaction(params);
    expect(limited.error).toContain("多すぎます");
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("does not refresh a step the application has already left", async () => {
    listAllMock.mockResolvedValue([application({ allowlistStatus: "added" })]);
    const result = await refreshSafeTransaction(params);
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
  });
});

describe("refreshSafeTransaction: 照合できなかった理由", () => {
  it("tells the operator which checks failed, without storing them", async () => {
    listLinksMock.mockResolvedValue([storedLink()]);
    observeMock.mockResolvedValue({
      ok: true,
      tx: serviceTx({ isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 }),
      status: "unverified",
      problems: ["no_execution_success", "not_allowed"],
    });

    const result = await refreshSafeTransaction({ applicationId: "a1", step: "allowlist" });

    expect(result.ok).toBe(true);
    expect(result.notice).toContain("Safeの実行成功の記録がレシートにない");
    expect(result.notice).toContain("申請者がAllowlistに追加されていない");
    expect(recordObservationMock).toHaveBeenCalledWith({ id: "l1", observedStatus: "unverified", txHash: TX_HASH });
  });

  it("adds no notice for a status that needs no explanation", async () => {
    listLinksMock.mockResolvedValue([storedLink()]);
    expect(await refreshSafeTransaction({ applicationId: "a1", step: "allowlist" })).toEqual({ ok: true });
  });
});

describe("confirmSafeStep", () => {
  const params = { applicationId: "a1", step: "allowlist" as const };
  const executedTx = serviceTx({ isExecuted: true, isSuccessful: true, transactionHash: TX_HASH, blockNumber: 1 });
  const verified = { ok: true, tx: executedTx, status: "verified", problems: [] };

  beforeEach(() => {
    listLinksMock.mockResolvedValue([storedLink({ observedStatus: "verified", txHash: TX_HASH })]);
    observeMock.mockResolvedValue(verified);
  });

  it("records the allowlist step as added with the verified on-chain tx hash", async () => {
    const result = await confirmSafeStep(params);

    expect(result).toEqual({ ok: true });
    expect(observeMock).toHaveBeenCalledWith(expect.anything(), { step: "allowlist", applicant: APPLICANT, safeTxHash: SAFE_TX });
    expect(confirmStepMock).toHaveBeenCalledTimes(1);
    expect(confirmStepMock).toHaveBeenCalledWith({
      applicationId: "a1",
      field: "allowlist",
      toStatus: "added",
      expectedStatus: "pending",
      actorAddress: ADMIN,
      txId: TX_HASH,
      // 照合した取引が、記録する時点でも現在の紐付けであることをDB側で確かめる。
      safeTransactionId: "l1",
    });
    // 状態遷移は、紐付けの確認と同じDBトランザクションで行う(個別の transition は呼ばない)。
    expect(transitionMock).not.toHaveBeenCalled();
    expect(recordObservationMock).toHaveBeenCalledWith({ id: "l1", observedStatus: "verified", txHash: TX_HASH });
  });

  it("records the distribution step as sent once the allowlist is added", async () => {
    listAllMock.mockResolvedValue([application({ allowlistStatus: "added" })]);
    listLinksMock.mockResolvedValue([storedLink({ id: "l2", step: "distribution", observedStatus: "verified", txHash: TX_HASH })]);

    const result = await confirmSafeStep({ applicationId: "a1", step: "distribution" });

    expect(result).toEqual({ ok: true });
    expect(observeMock).toHaveBeenCalledWith(expect.anything(), { step: "distribution", applicant: APPLICANT, safeTxHash: SAFE_TX });
    expect(confirmStepMock).toHaveBeenCalledWith(
      expect.objectContaining({ field: "distribution", toStatus: "sent", expectedStatus: "pending", txId: TX_HASH }),
    );
  });

  it("completes a step whose earlier attempt was recorded as failed", async () => {
    listAllMock.mockResolvedValue([application({ allowlistStatus: "failed" })]);
    await confirmSafeStep(params);
    expect(confirmStepMock).toHaveBeenCalledWith(expect.objectContaining({ toStatus: "added", expectedStatus: "failed" }));
  });

  it("verifies again at the moment of confirming instead of trusting the stored status", async () => {
    // 保存済みは verified。取り直した結果が違えば、完了にしない。
    observeMock.mockResolvedValue({ ok: true, tx: executedTx, status: "awaiting_finality", problems: ["not_finalized"] });

    const result = await confirmSafeStep(params);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("完了にしていません");
    expect(result.error).toContain("実行結果の確定待ち");
    expect(confirmStepMock).not.toHaveBeenCalled();
    // 画面の表示は、取り直した状態へ合わせる。
    expect(recordObservationMock).toHaveBeenCalledWith({ id: "l1", observedStatus: "awaiting_finality", txHash: TX_HASH });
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
  ] as const)("never completes a step from a transaction that is %s", async (status) => {
    observeMock.mockResolvedValue({ ok: true, tx: serviceTx(), status, problems: [] });
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(confirmStepMock).not.toHaveBeenCalled();
  });

  it("says which checks failed", async () => {
    observeMock.mockResolvedValue({ ok: true, tx: executedTx, status: "unverified", problems: ["transfer_missing"] });
    const result = await confirmSafeStep(params);
    expect(result.error).toContain("申請者への所定の数量の送付がレシートにない");
  });

  it.each(["not_found", "unavailable"] as const)("does not complete, and keeps the stored status, when the transaction is %s", async (reason) => {
    observeMock.mockResolvedValue({ ok: false, reason });
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("完了にしていません");
    expect(confirmStepMock).not.toHaveBeenCalled();
    expect(recordObservationMock).not.toHaveBeenCalled();
  });

  it("does not complete when the service now returns different content for the linked transaction", async () => {
    observeMock.mockResolvedValue({ ok: false, reason: "mismatch", fields: ["data"] });
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(confirmStepMock).not.toHaveBeenCalled();
    expect(recordObservationMock).not.toHaveBeenCalled();
  });

  it("does not complete without an on-chain tx hash to record", async () => {
    observeMock.mockResolvedValue({ ...verified, tx: serviceTx({ isExecuted: true, isSuccessful: true }) });
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(confirmStepMock).not.toHaveBeenCalled();
  });

  it("confirms the most recently linked transaction of that step only", async () => {
    const newer = `0x${"b2".repeat(32)}`;
    listLinksMock.mockResolvedValue([
      storedLink({ id: "old", createdAt: "2026-12-10T00:00:00Z" }),
      storedLink({ id: "new", safeTxHash: newer, createdAt: "2026-12-12T00:00:00Z" }),
    ]);
    await confirmSafeStep(params);
    expect(observeMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ safeTxHash: newer }));
  });

  it("reports when nothing is linked to the step", async () => {
    listLinksMock.mockResolvedValue([]);
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
    expect(confirmStepMock).not.toHaveBeenCalled();
  });

  it("does nothing the second time, once the step is already recorded", async () => {
    listAllMock.mockResolvedValue([application({ allowlistStatus: "added" })]);
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
    expect(confirmStepMock).not.toHaveBeenCalled();
  });

  it("does not confirm a distribution before the allowlist is added", async () => {
    const result = await confirmSafeStep({ applicationId: "a1", step: "distribution" });
    expect(result.ok).toBe(false);
    expect(observeMock).not.toHaveBeenCalled();
    expect(confirmStepMock).not.toHaveBeenCalled();
  });

  it("refuses a non-admin before reading anything", async () => {
    requireAdminMock.mockRejectedValue(new MockForbiddenError());
    expect(await confirmSafeStep(params)).toEqual({ ok: false, error: "権限がありません" });
    expect(consumeMock).not.toHaveBeenCalled();
    expect(observeMock).not.toHaveBeenCalled();
  });

  it("counts against the status update limit, before any lookup", async () => {
    consumeMock.mockResolvedValue(false);
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("多すぎます");
    expect(consumeMock).toHaveBeenCalledWith(expect.objectContaining({ bucket: "application_transition", subject: ADMIN }));
    expect(listAllMock).not.toHaveBeenCalled();
    expect(observeMock).not.toHaveBeenCalled();
  });

  // 管理者Aが取引Aを照合している間に、管理者Bが取引Bを紐付け直した場合(PR #180 のレビュー)。
  it("does not complete when the step's link changed while verifying", async () => {
    const linkB = storedLink({ id: "l2", safeTxHash: `0x${"b2".repeat(32)}`, createdAt: "2026-12-15T00:00:00Z" });
    observeMock.mockImplementation(async () => {
      // 照合の最中に、別の管理者がBを紐付けた。
      listLinksMock.mockResolvedValue([linkB, storedLink({ observedStatus: "verified", txHash: TX_HASH })]);
      return verified;
    });
    confirmStepMock.mockRejectedValueOnce(new MockSafeLinkChangedError());

    const result = await confirmSafeStep(params);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("紐付けが変わった");
    // 記録を試みたのは、照合したAの取引としてだけ。
    expect(confirmStepMock).toHaveBeenCalledTimes(1);
    expect(confirmStepMock).toHaveBeenCalledWith(expect.objectContaining({ safeTransactionId: "l1", txId: TX_HASH }));
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it("reports a concurrent update by another admin without recording twice", async () => {
    confirmStepMock.mockRejectedValueOnce(new MockConcurrentTransitionError());
    const result = await confirmSafeStep(params);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("他の管理者が先に状態を更新した");
  });
});
