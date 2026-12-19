// ABOUTME: 取引1件について、何をどの順で取得し、どの結果を返すかを固定する(Issue #137)。
// ABOUTME: 申請と一致しない取引では追加の取得をせず、取得できない場合は状態を作らないことを確かめる。
import { readFileSync } from "node:fs";
import { numberToHex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { EXECUTION_FAILURE_TOPIC, EXECUTION_SUCCESS_TOPIC, toSafeServiceTx, type SafeReceipt, type SafeServiceTx } from "@/lib/domain/safeTransaction";
import { observeLinkedSafeTx } from "@/lib/safe/observe";
import { createSafeReader, type SafeReader } from "@/lib/safe/reader";

const fixture = (name: string) => JSON.parse(readFileSync(`tests/support/fixtures/safe/${name}.json`, "utf8"));
const serviceTx = (raw: unknown): SafeServiceTx => toSafeServiceTx(raw)!;
type RawReceipt = { transactionHash: string; status: string; blockNumber: string; logs: SafeReceipt["logs"] };
const BLOCK_HASH = `0x${"ab".repeat(32)}`;
const toReceipt = (raw: RawReceipt): SafeReceipt => ({
  status: raw.status === "0x1" ? "success" : "reverted",
  blockNumber: BigInt(raw.blockNumber),
  blockHash: BLOCK_HASH,
  logs: raw.logs,
});

const ALLOWLISTED = "0x8bC20c33DAB1AD9e51b6d94b79f150279319Db47";
const OTHER = "0xaD5a417910bb318B71E47816601CBCe078e98f72";
const allowlistTx = serviceTx(fixture("service-allowlist-executed"));
const allowlistReceipt = toReceipt(fixture("receipt-allowlist"));
const queued: SafeServiceTx = {
  ...allowlistTx,
  isExecuted: false,
  isSuccessful: null,
  transactionHash: null,
  blockNumber: null,
  confirmationCount: 1,
};
const FAR_FUTURE = BigInt(10) ** BigInt(12);

function reader(overrides: Partial<SafeReader> = {}): SafeReader {
  return {
    serviceTx: vi.fn(async () => ({ status: "found" as const, tx: allowlistTx })),
    executedAtNonce: vi.fn(async () => []),
    receipt: vi.fn(async () => allowlistReceipt),
    finalizedBlock: vi.fn(async () => FAR_FUTURE),
    canonicalBlockHash: vi.fn(async () => BLOCK_HASH),
    safeNonce: vi.fn(async () => allowlistTx.nonce),
    isAllowed: vi.fn(async () => true),
    ...overrides,
  };
}
const input = { step: "allowlist" as const, applicant: ALLOWLISTED, safeTxHash: allowlistTx.safeTxHash };

describe("observeLinkedSafeTx", () => {
  it("verifies an executed allowlist transaction on Polygon", async () => {
    const r = reader();
    const result = await observeLinkedSafeTx(r, input);

    expect(result).toEqual({ ok: true, tx: allowlistTx, status: "verified", problems: [] });
    expect(r.receipt).toHaveBeenCalledWith(allowlistTx.transactionHash);
    expect(r.isAllowed).toHaveBeenCalledWith(ALLOWLISTED);
    expect(r.safeNonce).not.toHaveBeenCalled();
  });

  it("reads the receipt and finality for a reported Safe failure without reading isAllowed", async () => {
    const tx = { ...allowlistTx, isSuccessful: false };
    const receipt = {
      ...allowlistReceipt,
      logs: allowlistReceipt.logs.filter((log) => log.topics[0] === EXECUTION_SUCCESS_TOPIC).map(
        (log) => ({ ...log, topics: [EXECUTION_FAILURE_TOPIC, ...log.topics.slice(1)] }),
      ),
    };
    const r = reader({ serviceTx: vi.fn(async () => ({ status: "found" as const, tx })), receipt: vi.fn(async () => receipt) });

    expect(await observeLinkedSafeTx(r, input)).toEqual({ ok: true, tx, status: "failed", problems: [] });
    expect(r.receipt).toHaveBeenCalledWith(tx.transactionHash);
    expect(r.finalizedBlock).toHaveBeenCalledOnce();
    expect(r.canonicalBlockHash).toHaveBeenCalledWith(receipt.blockNumber);
    expect(r.isAllowed).not.toHaveBeenCalled();
  });

  it.each([
    { label: "orphaned by a reorg during finalization", hash: `0x${"cd".repeat(32)}`, status: "awaiting_finality" },
    { label: "canonical", hash: `0x${"AB".repeat(32)}`, status: "failed" },
    { label: "unavailable by height", hash: null, status: "awaiting_finality" },
    { label: "not yet finalized", hash: BLOCK_HASH, status: "awaiting_finality", behind: true },
    { label: "reported at the wrong height", hash: BLOCK_HASH, status: "awaiting_finality", wrongHeight: true },
  ])("reports $status when the receipt block is $label", async ({ hash, status, behind, wrongHeight }) => {
    const raw = fixture("receipt-allowlist") as RawReceipt;
    const priorHeight = numberToHex(BigInt(raw.blockNumber) - BigInt(1));
    const calls: unknown[] = [];
    let finalized = false;
    const r = createSafeReader({
      fetch: async () => Response.json({ ...fixture("service-allowlist-executed"), isSuccessful: false }),
      rpcRequest: async ({ method, params }) => {
        calls.push([method, params]);
        if (method === "eth_getTransactionReceipt") return {
          ...raw,
          blockHash: BLOCK_HASH,
          logs: raw.logs.filter((log) => log.topics[0] === EXECUTION_SUCCESS_TOPIC).map(
            (log) => ({ ...log, topics: [EXECUTION_FAILURE_TOPIC, ...log.topics.slice(1)] }),
          ),
        };
        if (method === "eth_getBlockByNumber") {
          if (Array.isArray(params) && params[0] === "finalized") {
            await Promise.resolve();
            finalized = true;
            return { number: behind ? priorHeight : raw.blockNumber, transactions: [] };
          }
          const blockHash = finalized ? hash : BLOCK_HASH;
          return blockHash === null ? null : { number: wrongHeight ? priorHeight : raw.blockNumber, hash: blockHash, transactions: [] };
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      },
    });

    expect(await observeLinkedSafeTx(r, input)).toMatchObject({ ok: true, status });
    expect(calls).toEqual([
      ["eth_getTransactionReceipt", [raw.transactionHash]],
      ["eth_getBlockByNumber", ["finalized", false]],
      ...(behind ? [] : [["eth_getBlockByNumber", [raw.blockNumber, false]]]),
    ]);
  });

  it.each(["not_found", "unavailable"] as const)("returns %s without further reads", async (status) => {
    const r = reader({ serviceTx: vi.fn(async () => ({ status })) });
    expect(await observeLinkedSafeTx(r, input)).toEqual({ ok: false, reason: status });
    expect(r.receipt).not.toHaveBeenCalled();
    expect(r.safeNonce).not.toHaveBeenCalled();
  });

  it("rejects a transaction whose content does not match the application, before any further read", async () => {
    const r = reader();
    const result = await observeLinkedSafeTx(r, { ...input, applicant: OTHER });
    expect(result).toEqual({ ok: false, reason: "mismatch", fields: ["data"] });
    expect(r.receipt).not.toHaveBeenCalled();
    expect(r.isAllowed).not.toHaveBeenCalled();
  });

  it("rejects a response that is about a different Safe transaction", async () => {
    const r = reader();
    const result = await observeLinkedSafeTx(r, { ...input, safeTxHash: `0x${"ab".repeat(32)}` });
    expect(result).toMatchObject({ ok: false, reason: "mismatch" });
  });

  it("does not read the allowlist for a distribution", async () => {
    const r = reader();
    const result = await observeLinkedSafeTx(r, { ...input, step: "distribution" });
    // Allowlist用の取引なので配布としては一致しない。
    expect(result).toMatchObject({ ok: false, reason: "mismatch" });
    expect(r.isAllowed).not.toHaveBeenCalled();
  });

  it("reports a queued transaction from the service and the Safe's nonce alone", async () => {
    const r = reader({ serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })) });
    const result = await observeLinkedSafeTx(r, input);

    expect(result).toMatchObject({ ok: true, status: "awaiting_confirmations" });
    expect(r.safeNonce).toHaveBeenCalledWith(queued.safe);
    expect(r.executedAtNonce).not.toHaveBeenCalled();
    expect(r.receipt).not.toHaveBeenCalled();
  });

  it("is unavailable when an unexecuted transaction's Safe nonce cannot be read", async () => {
    const r = reader({
      serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })),
      safeNonce: vi.fn(async () => null),
    });
    expect(await observeLinkedSafeTx(r, input)).toEqual({ ok: false, reason: "unavailable" });
  });

  it("looks for the transaction executed at the same nonce once the Safe nonce has moved on", async () => {
    const replacement: SafeServiceTx = { ...allowlistTx, safeTxHash: `0x${"cd".repeat(32)}` };
    const replacementReceipt: SafeReceipt = {
      ...allowlistReceipt,
      logs: allowlistReceipt.logs.map((log) => ({
        ...log,
        data: log.data.replace(allowlistTx.safeTxHash.slice(2), replacement.safeTxHash.slice(2)),
      })),
    };
    const r = reader({
      serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })),
      safeNonce: vi.fn(async () => queued.nonce + 1),
      executedAtNonce: vi.fn(async () => [replacement]),
      receipt: vi.fn(async () => replacementReceipt),
    });

    const result = await observeLinkedSafeTx(r, input);

    expect(r.executedAtNonce).toHaveBeenCalledWith(queued.safe, queued.nonce);
    expect(r.receipt).toHaveBeenCalledWith(replacement.transactionHash);
    expect(result).toMatchObject({ ok: true, status: "replaced_executed" });
    expect(r.isAllowed).toHaveBeenCalledWith(ALLOWLISTED);
  });

  it("is replaced when the applicant is still not allowlisted after the replacement", async () => {
    const replacement: SafeServiceTx = { ...allowlistTx, safeTxHash: `0x${"cd".repeat(32)}` };
    const replacementReceipt: SafeReceipt = {
      ...allowlistReceipt,
      logs: allowlistReceipt.logs.map((log) => ({
        ...log,
        data: log.data.replace(allowlistTx.safeTxHash.slice(2), replacement.safeTxHash.slice(2)),
      })),
    };
    const r = reader({
      serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })),
      safeNonce: vi.fn(async () => queued.nonce + 1),
      executedAtNonce: vi.fn(async () => [replacement]),
      receipt: vi.fn(async () => replacementReceipt),
      isAllowed: vi.fn(async () => false),
    });
    expect(await observeLinkedSafeTx(r, input)).toMatchObject({ ok: true, status: "replaced" });
  });

  it("does not allow retry based on an orphaned failed same-nonce replacement", async () => {
    const replacement = { ...allowlistTx, isSuccessful: false, safeTxHash: `0x${"cd".repeat(32)}` };
    const replacementReceipt: SafeReceipt = {
      ...allowlistReceipt,
      logs: allowlistReceipt.logs.filter((log) => log.topics[0] === EXECUTION_SUCCESS_TOPIC).map((log) => ({
        ...log,
        topics: [EXECUTION_FAILURE_TOPIC, ...log.topics.slice(1)],
        data: log.data.replace(allowlistTx.safeTxHash.slice(2), replacement.safeTxHash.slice(2)),
      })),
    };
    const r = reader({
      serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })),
      safeNonce: vi.fn(async () => queued.nonce + 1),
      executedAtNonce: vi.fn(async () => [replacement]),
      receipt: vi.fn(async () => replacementReceipt),
      canonicalBlockHash: vi.fn(async () => `0x${"ef".repeat(32)}`),
      isAllowed: vi.fn(async () => false),
    });
    expect(await observeLinkedSafeTx(r, input)).toMatchObject({ ok: true, status: "replacement_unconfirmed" });
  });

  it("keeps the replacement unconfirmed while the executed transactions cannot be read", async () => {
    const r = reader({
      serviceTx: vi.fn(async () => ({ status: "found" as const, tx: queued })),
      safeNonce: vi.fn(async () => queued.nonce + 1),
      executedAtNonce: vi.fn(async () => null),
    });
    expect(await observeLinkedSafeTx(r, input)).toMatchObject({ ok: true, status: "replacement_unconfirmed" });
  });
});
