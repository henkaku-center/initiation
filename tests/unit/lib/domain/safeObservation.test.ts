// ABOUTME: 取得した結果から、申請の工程に表示・保存する取引の状態を決める判定を固定する(Issue #137)。
// ABOUTME: サービスが成功と返しただけでは「照合済み」にしないこと、確認できない間は待つ側へ倒すことを確かめる。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import { currentSafeLinks, observeSafeTx, type SafeTxSnapshot } from "@/lib/domain/safeObservation";
import { toSafeServiceTx, type ExecutedSafeTx, type SafeReceipt, type SafeServiceTx } from "@/lib/domain/safeTransaction";

// tests/unit/lib/domain/safeTransaction.test.ts と同じ、正式なSafeの実データ。
const fixture = (name: string) => JSON.parse(readFileSync(`tests/support/fixtures/safe/${name}.json`, "utf8"));
const serviceTx = (raw: unknown): SafeServiceTx => {
  const tx = toSafeServiceTx(raw);
  if (!tx) throw new Error("fixture is not a Safe service transaction");
  return tx;
};
type RawReceipt = { transactionHash: string; status: string; blockNumber: string; logs: SafeReceipt["logs"] };
const toReceipt = (raw: RawReceipt): SafeReceipt => ({
  status: raw.status === "0x1" ? "success" : "reverted",
  blockNumber: BigInt(raw.blockNumber),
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
}));

const snapshot = (tx: SafeServiceTx, overrides: Partial<SafeTxSnapshot> = {}): SafeTxSnapshot => ({
  tx,
  receipt: null,
  finalizedBlock: null,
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

  it("reports a failed Safe execution as failed", () => {
    const failed = executed({ tx: { ...allowlistTx, isSuccessful: false } });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: failed }).status).toBe("failed");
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

  it("is replaced once another transaction at the same nonce is executed and finalized", () => {
    const stale = unexecuted[0];
    const replaced = snapshot(stale, { safeNonce: stale.nonce + 1, executedAtNonce: replacements, finalizedBlock: FAR_FUTURE });
    expect(observeSafeTx({ step: "allowlist", applicant: ALLOWLISTED, snapshot: replaced }).status).toBe("replaced");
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
