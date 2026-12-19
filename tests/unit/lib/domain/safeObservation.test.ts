// ABOUTME: 取得した結果から、申請の工程に表示・保存する取引の状態を決める判定を固定する(Issue #137)。
// ABOUTME: サービスが成功と返しただけでは「照合済み」にしないこと、確認できない間は待つ側へ倒すことを確かめる。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import { currentSafeLinks, observeSafeTx, relinkBlock, type SafeTxSnapshot } from "@/lib/domain/safeObservation";
import { EXECUTION_FAILURE_TOPIC, EXECUTION_SUCCESS_TOPIC, toSafeServiceTx, type ExecutedSafeTx, type SafeReceipt, type SafeServiceTx } from "@/lib/domain/safeTransaction";

// tests/unit/lib/domain/safeTransaction.test.ts と同じ、正式なSafeの実データ。
const fixture = (name: string) => JSON.parse(readFileSync(`tests/support/fixtures/safe/${name}.json`, "utf8"));
const serviceTx = (raw: unknown): SafeServiceTx => {
  const tx = toSafeServiceTx(raw);
  if (!tx) throw new Error("fixture is not a Safe service transaction");
  return tx;
};
type RawReceipt = { transactionHash: string; status: string; blockNumber: string; logs: SafeReceipt["logs"] };
const BLOCK_HASH = `0x${"ab".repeat(32)}`;
const toReceipt = (raw: RawReceipt): SafeReceipt => ({
  status: raw.status === "0x1" ? "success" : "reverted",
  blockNumber: BigInt(raw.blockNumber),
  blockHash: BLOCK_HASH,
  logs: raw.logs,
});

const ALLOWLISTED = "0x8bC20c33DAB1AD9e51b6d94b79f150279319Db47";
const RECIPIENT = "0xaD5a417910bb318B71E47816601CBCe078e98f72";
const FIFTY_SAFE_TX = "0x35fc373a5bc284832e216c61bef8bf60597975f7832249073145b8aa4148ad84";

const allowlistTx = serviceTx(fixture("service-allowlist-executed"));
const allowlistReceipt = toReceipt(fixture("receipt-allowlist"));
const fiftyTx = (fixture("service-distribution-batch") as unknown[]).map(serviceTx).find((tx) => tx.safeTxHash === FIFTY_SAFE_TX)!;
const batchReceipt = toReceipt(fixture("receipt-distribution-batch"));
const unexecuted = (fixture("service-allowlist-unexecuted") as unknown[]).map(serviceTx);
const replacementReceipts: RawReceipt[] = fixture("receipts-allowlist-replacements");
const replacements: ExecutedSafeTx[] = (fixture("service-allowlist-replacements") as unknown[]).map(serviceTx).map((tx) => ({
  tx,
  receipt: toReceipt(replacementReceipts.find((raw) => raw.transactionHash === tx.transactionHash)!),
  canonicalBlockHash: BLOCK_HASH,
}));

const snapshot = (tx: SafeServiceTx, overrides: Partial<SafeTxSnapshot> = {}): SafeTxSnapshot => ({
  tx,
  receipt: null,
  finalizedBlock: null,
  canonicalBlockHash: null,
  allowed: null,
  safeNonce: null,
  executedAtNonce: null,
  ...overrides,
});
const FAR_FUTURE = BigInt(10) ** BigInt(12);

describe("observeSafeTx: 実行済みの取引", () => {
  const executed = (overrides: Partial<SafeTxSnapshot> = {}) =>
    snapshot(allowlistTx, { receipt: allowlistReceipt, finalizedBlock: FAR_FUTURE, allowed: true, ...overrides });

  it("is verified only when the receipt, the Safe's event, the allowlist and finality all check out", () => {
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed() })).toEqual({
      status: "verified",
      problems: [],
    });
  });

  it("verifies a distribution executed in a batch against its own transfer", () => {
    const result = observeSafeTx({
      step: "distribution",
      applicant: RECIPIENT,
      snapshot: snapshot(fiftyTx, { receipt: batchReceipt, finalizedBlock: FAR_FUTURE }),
      operations: { ...SAFE_OPERATIONS, distributionAmount: "50" },
    });
    expect(result).toEqual({ status: "verified", problems: [] });
  });

  it("waits while the receipt is not available yet", () => {
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed({ receipt: null }) }).status).toBe(
      "awaiting_finality",
    );
  });

  it("waits while the execution block is not finalized", () => {
    const pending = executed({ finalizedBlock: allowlistReceipt.blockNumber - BigInt(1) });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: pending })).toEqual({
      status: "awaiting_finality",
      problems: ["not_finalized"],
    });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed({ finalizedBlock: null }) }).status).toBe(
      "awaiting_finality",
    );
  });

  it("waits, rather than reporting a mismatch, when isAllowed could not be read", () => {
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed({ allowed: null }) }).status).toBe(
      "awaiting_finality",
    );
  });

  it("is unverified when the applicant is not on the allowlist after execution", () => {
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed({ allowed: false }) })).toEqual({
      status: "unverified",
      problems: ["not_allowed"],
    });
  });

  it("is unverified when the receipt does not carry this Safe transaction's success event", () => {
    const result = observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: executed({ receipt: batchReceipt }) });
    expect(result.status).toBe("unverified");
    expect(result.problems).toContain("no_execution_success");
  });

  it("is unverified when the batch transfer amount is not the distribution amount", () => {
    // 実データは50 HENKAKU。運用入力の10とは一致しない。
    const result = observeSafeTx({
      step: "distribution",
      applicant: RECIPIENT,
      snapshot: snapshot(fiftyTx, { receipt: batchReceipt, finalizedBlock: FAR_FUTURE }),
    });
    expect(result).toEqual({ status: "unverified", problems: ["transfer_missing"] });
  });

  const failedTx = { ...allowlistTx, isSuccessful: false };
  const failedReceipt: SafeReceipt = {
    ...allowlistReceipt,
    logs: allowlistReceipt.logs.filter((log) => log.topics[0] === EXECUTION_SUCCESS_TOPIC).map(
      (log) => ({ ...log, topics: [EXECUTION_FAILURE_TOPIC, ...log.topics.slice(1)] }),
    ),
  };
  const observeFailure = (overrides: Partial<SafeTxSnapshot> = {}) => observeSafeTx({
    step: "allowlist", applicant: ALLOWLISTED,
    snapshot: executed({
      tx: failedTx, receipt: failedReceipt, finalizedBlock: failedReceipt.blockNumber,
      canonicalBlockHash: BLOCK_HASH, allowed: null, ...overrides,
    }),
  });

  it("permits retry on a finalized matching Safe failure even without an isAllowed read", () => {
    const { status } = observeFailure();
    expect(status).toBe("failed");
    expect(relinkBlock([{ tx: failedTx, status }], { ...failedTx, nonce: failedTx.nonce + 1 })).toBeNull();
  });

  it.each([
    ["missing receipt", { receipt: null }],
    ["missing outer hash", { tx: { ...failedTx, transactionHash: null } }],
    ["missing service block", { tx: { ...failedTx, blockNumber: null } }],
    ["missing finalized head", { finalizedBlock: null }],
    ["missing canonical block hash", { canonicalBlockHash: null }],
    ["noncanonical receipt block hash", { canonicalBlockHash: `0x${"cd".repeat(32)}` }],
    ["missing receipt block hash", { receipt: { ...failedReceipt, blockHash: null } }],
    ["unfinalized receipt", { finalizedBlock: failedReceipt.blockNumber - BigInt(1) }],
  ] satisfies [string, Partial<SafeTxSnapshot>][])("waits for failure proof with %s", (_label, overrides) => {
    const { status } = observeFailure(overrides);
    expect(status).toBe("awaiting_finality");
    expect(relinkBlock([{ tx: failedTx, status }], { ...failedTx, nonce: failedTx.nonce + 1 })).toBe("executed");
  });

  it.each([
    ["reverted outer transaction", { ...failedReceipt, status: "reverted" }],
    ["different block", { ...failedReceipt, blockNumber: failedReceipt.blockNumber - BigInt(1) }],
    ["success rather than failure event", allowlistReceipt],
    ["wrong Safe", { ...failedReceipt, logs: failedReceipt.logs.map((log) => ({ ...log, address: SAFE_OPERATIONS.distributionSafe })) }],
    ["wrong Safe transaction hash", { ...failedReceipt, logs: failedReceipt.logs.map((log) => ({ ...log, data: `0x${"a".repeat(128)}` })) }],
    ["truncated event data", { ...failedReceipt, logs: failedReceipt.logs.map((log) => ({ ...log, data: log.data.slice(0, 66) })) }],
    ["conflicting execution events", { ...failedReceipt, logs: [...failedReceipt.logs, ...allowlistReceipt.logs] }],
  ] satisfies [string, SafeReceipt][])("rejects failure proof from %s", (_label, receipt) => {
    const { status } = observeFailure({ receipt });
    expect(status).toBe("unverified");
    expect(relinkBlock([{ tx: failedTx, status }], { ...failedTx, nonce: failedTx.nonce + 1 })).toBe("executed");
  });

  it("is unknown when the service reports execution without a result", () => {
    const odd = executed({ tx: { ...allowlistTx, isSuccessful: null } });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: odd }).status).toBe("unknown");
  });
});

describe("observeSafeTx: 未実行の取引", () => {
  const queued: SafeServiceTx = {
    ...allowlistTx,
    isExecuted: false,
    isSuccessful: null,
    transactionHash: null,
    blockNumber: null,
    confirmationCount: 1,
  };

  it("distinguishes waiting for signatures from waiting for execution", () => {
    const at = snapshot(queued, { safeNonce: queued.nonce });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: at }).status).toBe("awaiting_confirmations");
    const signed = snapshot({ ...queued, confirmationCount: 2 }, { safeNonce: queued.nonce });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: signed }).status).toBe("awaiting_execution");
  });

  it("does not call a transaction replaced just because the Safe nonce moved on", () => {
    const ahead = snapshot(queued, { safeNonce: queued.nonce + 1, executedAtNonce: null });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: ahead }).status).toBe("replacement_unconfirmed");
  });

  it("is replaced once another transaction at the same nonce is executed and finalized, and the applicant is not allowlisted", () => {
    const stale = unexecuted[0];
    const replaced = snapshot(stale, { safeNonce: stale.nonce + 1, executedAtNonce: replacements, finalizedBlock: FAR_FUTURE, allowed: false });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: replaced }).status).toBe("replaced");
  });

  it("is replaced_executed when the applicant is already allowlisted after the replacement", () => {
    const stale = unexecuted[0];
    const replaced = snapshot(stale, { safeNonce: stale.nonce + 1, executedAtNonce: replacements, finalizedBlock: FAR_FUTURE, allowed: true });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: replaced }).status).toBe("replaced_executed");
  });

  it("keeps the replacement unconfirmed while isAllowed cannot be read", () => {
    const stale = unexecuted[0];
    const replaced = snapshot(stale, { safeNonce: stale.nonce + 1, executedAtNonce: replacements, finalizedBlock: FAR_FUTURE, allowed: null });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: replaced }).status).toBe("replacement_unconfirmed");
  });

  describe("distribution replaced by another transaction", () => {
    // 50 HENKAKUの送付を含む一括実行を、同じnonceの未実行の提案の置換先とみなす。
    const stale: SafeServiceTx = {
      ...fiftyTx,
      safeTxHash: `0x${"ee".repeat(32)}`,
      isExecuted: false,
      isSuccessful: null,
      transactionHash: null,
      blockNumber: null,
    };
    const replacedBy = (receipt: SafeReceipt | null) =>
      snapshot(stale, {
        safeNonce: stale.nonce + 1,
        executedAtNonce: [{ tx: fiftyTx, receipt, canonicalBlockHash: BLOCK_HASH }],
        finalizedBlock: FAR_FUTURE,
      });

    it("is replaced_executed when the replacement sent HENKAKU to the applicant, whatever the amount", () => {
      expect(observeSafeTx({ step: "distribution", applicant: RECIPIENT, snapshot: replacedBy(batchReceipt) }).status).toBe("replaced_executed");
    });

    it("is replaced when the replacement sent nothing to the applicant", () => {
      const other = "0x1111111111111111111111111111111111111111";
      expect(observeSafeTx({ step: "distribution", applicant: other, snapshot: replacedBy(batchReceipt) }).status).toBe("replaced");
    });
  });

  it("is unknown when the Safe nonce could not be read", () => {
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: snapshot(queued) }).status).toBe("unknown");
  });
});

describe("currentSafeLinks", () => {
  const link = (step: "allowlist" | "distribution", createdAt: string, id: string) => ({
    id,
    applicationId: "a1",
    step,
    safeAddress: SAFE_OPERATIONS.allowlistSafe.toLowerCase() as `0x${string}`,
    safeTxHash: `0x${id.repeat(64)}`,
    safeNonce: 1,
    txHash: null,
    observedStatus: "awaiting_confirmations" as const,
    observedAt: createdAt,
    linkedBy: `0x${"22".repeat(20)}` as `0x${string}`,
    createdAt,
  });

  it("takes the most recently linked transaction of each step, whatever the input order", () => {
    const links = [
      link("allowlist", "2026-12-01T00:00:00Z", "a"),
      link("allowlist", "2026-12-03T00:00:00Z", "b"),
      link("allowlist", "2026-12-02T00:00:00Z", "c"),
      link("distribution", "2026-12-04T00:00:00Z", "d"),
    ];
    const current = currentSafeLinks(links);
    expect(current.allowlist?.id).toBe("b");
    expect(current.distribution?.id).toBe("d");
    expect(currentSafeLinks([])).toEqual({});
  });
});

describe("relinkBlock", () => {
  const SAFE = SAFE_OPERATIONS.allowlistSafe;
  const tx = (overrides: Partial<SafeServiceTx> = {}): SafeServiceTx => ({
    safe: SAFE,
    to: SAFE_OPERATIONS.tokenAddress,
    value: "0",
    data: "0x",
    operation: 0,
    nonce: 10,
    safeTxHash: `0x${"aa".repeat(32)}`,
    transactionHash: null,
    blockNumber: null,
    isExecuted: false,
    isSuccessful: null,
    confirmationsRequired: 2,
    confirmationCount: 1,
    ...overrides,
  });
  const next = tx({ nonce: 11, safeTxHash: `0x${"bb".repeat(32)}` });

  it("allows the first link", () => {
    expect(relinkBlock([], next)).toBeNull();
  });

  it.each(["failed", "replaced"] as const)("allows a new proposal once the existing one is %s", (status) => {
    expect(relinkBlock([{ status, tx: tx() }], next)).toBeNull();
  });

  it.each([
    ["awaiting_confirmations", "pending"],
    ["awaiting_execution", "pending"],
    ["awaiting_finality", "executed"],
    ["verified", "executed"],
    ["unverified", "executed"],
    ["replaced_executed", "replaced_executed"],
    ["replacement_unconfirmed", "unconfirmed"],
    ["unknown", "unconfirmed"],
  ] as const)("blocks another proposal while the existing one is %s", (status, block) => {
    expect(relinkBlock([{ status, tx: tx() }], next)).toBe(block);
  });

  it("checks every existing link, not only the latest", () => {
    expect(relinkBlock([{ status: "failed", tx: tx() }, { status: "awaiting_execution", tx: tx({ nonce: 9 }) }], next)).toBe("pending");
  });

  it("allows the proved execution at the existing proposal's nonce, which can no longer be executed", () => {
    const replacement = tx({ safeTxHash: `0x${"cc".repeat(32)}`, isExecuted: true, isSuccessful: true, transactionHash: `0x${"dd".repeat(32)}`, blockNumber: 1 });
    for (const status of ["awaiting_confirmations", "replacement_unconfirmed", "replaced_executed"] as const) {
      expect(relinkBlock([{ status, tx: tx() }], replacement, "verified")).toBeNull();
      expect(relinkBlock([{ status, tx: tx() }], { ...replacement, isSuccessful: false }, "failed")).toBeNull();
    }
  });

  it.each([undefined, "awaiting_finality", "unverified", "unknown"] as const)(
    "does not let a service-only execution at the same nonce bypass the relink block (%s)",
    (status) => {
      const replacement = tx({ safeTxHash: `0x${"cc".repeat(32)}`, isExecuted: true, isSuccessful: false });
      expect(relinkBlock([{ status: "awaiting_execution", tx: tx() }], replacement, status)).toBe("pending");
    },
  );

  it("does not let an unexecuted proposal at the same nonce through", () => {
    const sameNonce = tx({ safeTxHash: `0x${"cc".repeat(32)}` });
    expect(relinkBlock([{ status: "awaiting_confirmations", tx: tx() }], sameNonce)).toBe("pending");
  });

  it("does not let a transaction executed at another nonce through", () => {
    const executed = tx({ nonce: 12, safeTxHash: `0x${"cc".repeat(32)}`, isExecuted: true, isSuccessful: true });
    expect(relinkBlock([{ status: "awaiting_execution", tx: tx() }], executed)).toBe("pending");
  });
});
