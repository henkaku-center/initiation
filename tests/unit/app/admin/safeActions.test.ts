// ABOUTME: Safeの取引を申請の工程へ紐付けるAction・状況を再取得するActionの、認可・検証・保存の境界を検証する(Issue #137)。
// ABOUTME: 申請と照合できない取引を保存しないこと、取得できないときに保存済みの状態を書き換えないことを確認する。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import type { SafeServiceTx } from "@/lib/domain/safeTransaction";
import type { Address, ApplicationWithMember, SafeTransactionLink } from "@/lib/domain/types";

const {
  listAllMock,
  transitionMock,
  linkMock,
  listLinksMock,
  recordObservationMock,
  requireAdminMock,
  consumeMock,
  observeMock,
  MockForbiddenError,
  MockUnauthenticatedError,
  MockDuplicateSafeTransactionError,
} = vi.hoisted(() => {
  class MockForbiddenError extends Error {}
  class MockUnauthenticatedError extends Error {}
  class MockDuplicateSafeTransactionError extends Error {}
  return {
    listAllMock: vi.fn(),
    transitionMock: vi.fn(),
    linkMock: vi.fn(),
    listLinksMock: vi.fn(),
    recordObservationMock: vi.fn(),
    requireAdminMock: vi.fn(),
    consumeMock: vi.fn(),
    observeMock: vi.fn(),
    MockForbiddenError,
    MockUnauthenticatedError,
    MockDuplicateSafeTransactionError,
  };
});

vi.mock("@/lib/repositories", () => ({
  getRepositories: () => ({
    applications: { listAll: listAllMock, transition: transitionMock },
    safeTransactions: { link: linkMock, listByApplications: listLinksMock, recordObservation: recordObservationMock },
    rateLimits: { consume: consumeMock },
  }),
  DuplicateSafeTransactionError: MockDuplicateSafeTransactionError,
}));
vi.mock("@/lib/auth/guards", () => ({
  requireAdmin: requireAdminMock,
  ForbiddenError: MockForbiddenError,
  UnauthenticatedError: MockUnauthenticatedError,
}));
vi.mock("@/lib/safe/reader", () => ({ createSafeReader: () => ({}) }));
vi.mock("@/lib/safe/observe", () => ({ observeLinkedSafeTx: observeMock }));

import { linkSafeTransaction, refreshSafeTransaction } from "@/app/admin/safeActions";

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
  for (const mock of [listAllMock, transitionMock, linkMock, listLinksMock, recordObservationMock, requireAdminMock, consumeMock, observeMock]) {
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
