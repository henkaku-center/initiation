// ABOUTME: Safe Transaction ServiceとPolygonからの読み取りを、差し替えた fetch とRPCで固定する(Issue #137)。
// ABOUTME: 取得できないことと「存在しない」を区別し、失敗を例外ではなく値で返すことを確かめる。
import { readFileSync } from "node:fs";
import { encodeAbiParameters } from "viem";
import { describe, expect, it, vi } from "vitest";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import { createSafeReader } from "@/lib/safe/reader";

const fixture = (name: string) => JSON.parse(readFileSync(`tests/support/fixtures/safe/${name}.json`, "utf8"));
const SAFE_TX = "0xfd48a383b8021584acc34f3aeb296035b1f294a0c789eb6748dd1445365c8063";
const OWNER = "0x00000000000000000000000000000000000000aa";
const APPLICANT = "0x8bC20c33DAB1AD9e51b6d94b79f150279319Db47";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const neverRpc = async () => {
  throw new Error("unexpected RPC call");
};

describe("createSafeReader: Safe Transaction Service", () => {
  it("reads a transaction by its Safe transaction hash from the Polygon service", async () => {
    const fetchMock = vi.fn(async () => json(fixture("service-allowlist-executed")));
    const reader = createSafeReader({ fetch: fetchMock, rpcRequest: neverRpc });

    const result = await reader.serviceTx(SAFE_TX);

    expect(result.status).toBe("found");
    expect(result.status === "found" && result.tx.nonce).toBe(380);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.safe.global/tx-service/pol/api/v2/multisig-transactions/${SAFE_TX}/`);
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(init.cache).toBe("no-store");
  });

  it("sends the API key as a bearer token when one is configured", async () => {
    const fetchMock = vi.fn(async () => json(fixture("service-allowlist-executed")));
    const reader = createSafeReader({ fetch: fetchMock, rpcRequest: neverRpc, apiKey: "test-key" });
    await reader.serviceTx(SAFE_TX);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
  });

  it("reports 404 as not found, separately from being unavailable", async () => {
    const reader = createSafeReader({ fetch: async () => json({ detail: "Not found." }, 404), rpcRequest: neverRpc });
    expect(await reader.serviceTx(SAFE_TX)).toEqual({ status: "not_found" });
  });

  it.each([
    ["a rate limit", async () => json({}, 429)],
    ["a server error", async () => json({}, 503)],
    ["a network failure", async () => Promise.reject(new Error("offline"))],
    ["a body that is not JSON", async () => new Response("<html>", { status: 200 })],
    ["a body of an unexpected shape", async () => json({ safe: "nope" })],
  ])("reports %s as unavailable", async (_name, fetchImpl) => {
    const reader = createSafeReader({ fetch: fetchImpl as typeof fetch, rpcRequest: neverRpc });
    expect(await reader.serviceTx(SAFE_TX)).toEqual({ status: "unavailable" });
  });

  it("does not look up anything that is not a Safe transaction hash", async () => {
    const fetchMock = vi.fn();
    const reader = createSafeReader({ fetch: fetchMock, rpcRequest: neverRpc });
    expect(await reader.serviceTx("../../safes/")).toEqual({ status: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists the transactions executed at a nonce of a Safe", async () => {
    const fetchMock = vi.fn(async () => json({ count: 1, next: null, results: [fixture("service-allowlist-replacements")[0]] }));
    const reader = createSafeReader({ fetch: fetchMock, rpcRequest: neverRpc });

    const executed = await reader.executedAtNonce(SAFE_OPERATIONS.allowlistSafe, 287);

    expect(executed).toHaveLength(1);
    expect(executed?.[0].isExecuted).toBe(true);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      `https://api.safe.global/tx-service/pol/api/v2/safes/${SAFE_OPERATIONS.allowlistSafe}/multisig-transactions/?nonce=287&executed=true`,
    );
  });

  it("returns null, not an empty list, when the executed transactions cannot be read", async () => {
    // 空の一覧は「同じnonceで実行された取引がない」という意味を持つため、取得の失敗と混ぜない。
    const failing = createSafeReader({ fetch: async () => json({}, 500), rpcRequest: neverRpc });
    expect(await failing.executedAtNonce(SAFE_OPERATIONS.allowlistSafe, 287)).toBeNull();
    const malformed = createSafeReader({ fetch: async () => json({ results: [{ safe: "nope" }] }), rpcRequest: neverRpc });
    expect(await malformed.executedAtNonce(SAFE_OPERATIONS.allowlistSafe, 287)).toBeNull();
    const empty = createSafeReader({ fetch: async () => json({ count: 0, next: null, results: [] }), rpcRequest: neverRpc });
    expect(await empty.executedAtNonce(SAFE_OPERATIONS.allowlistSafe, 287)).toEqual([]);
  });

  it("does not present an incomplete same-nonce page as complete evidence", async () => {
    const results = [fixture("service-allowlist-replacements")[0]];
    const reader = createSafeReader({ fetch: async () => json({ count: 2, next: "next-page", results }), rpcRequest: neverRpc });
    expect(await reader.executedAtNonce(SAFE_OPERATIONS.allowlistSafe, 287)).toBeNull();
  });
});

describe("createSafeReader: Polygon", () => {
  const neverFetch = (async () => {
    throw new Error("unexpected fetch");
  }) as unknown as typeof fetch;
  type Rpc = { method: string; params?: unknown };
  const reader = (handler: (call: Rpc) => unknown) => {
    const calls: Rpc[] = [];
    const safeReader = createSafeReader({
      fetch: neverFetch,
      rpcRequest: async (call) => {
        calls.push(call);
        return handler(call);
      },
    });
    return { safeReader, calls };
  };

  it("maps a receipt to the fields used for verification", async () => {
    const raw = fixture("receipt-allowlist");
    const { safeReader, calls } = reader(() => raw);

    const receipt = await safeReader.receipt(raw.transactionHash);

    expect(calls[0]).toMatchObject({ method: "eth_getTransactionReceipt", params: [raw.transactionHash] });
    expect(receipt?.status).toBe("success");
    expect(receipt?.blockNumber).toBe(BigInt(raw.blockNumber));
    expect(receipt?.logs).toHaveLength(raw.logs.length);
    expect(receipt?.logs[0].address.toLowerCase()).toBe(raw.logs[0].address);
    expect(receipt?.logs[0].topics).toEqual(raw.logs[0].topics);
    expect(receipt?.logs[0].data).toBe(raw.logs[0].data);
  });

  it("rejects an RPC receipt for a different transaction hash", async () => {
    const raw = fixture("receipt-allowlist");
    const { safeReader } = reader(() => ({ ...raw, transactionHash: `0x${"ab".repeat(32)}` }));
    expect(await safeReader.receipt(raw.transactionHash)).toBeNull();
  });

  it("returns null when the receipt is missing or the RPC fails", async () => {
    const hash = fixture("receipt-allowlist").transactionHash;
    expect(await reader(() => null).safeReader.receipt(hash)).toBeNull();
    expect(
      await reader(() => {
        throw new Error("rpc down");
      }).safeReader.receipt(hash),
    ).toBeNull();
  });

  it("reads the finalized block number", async () => {
    const { safeReader, calls } = reader(() => ({ number: "0x52778b0", transactions: [] }));
    expect(await safeReader.finalizedBlock()).toBe(BigInt(0x52778b0));
    expect(calls[0]).toMatchObject({ method: "eth_getBlockByNumber", params: ["finalized", false] });
  });

  it("returns null when the finalized block cannot be read", async () => {
    const { safeReader } = reader(() => {
      throw new Error("rpc down");
    });
    expect(await safeReader.finalizedBlock()).toBeNull();
  });

  it("reads the Safe's current nonce from the Safe contract", async () => {
    const { safeReader, calls } = reader(() => encodeAbiParameters([{ type: "uint256" }], [BigInt(381)]));
    expect(await safeReader.safeNonce(SAFE_OPERATIONS.allowlistSafe)).toBe(381);
    const [request] = calls[0].params as [{ to: string }];
    expect(request.to.toLowerCase()).toBe(SAFE_OPERATIONS.allowlistSafe.toLowerCase());
  });

  it("reads isAllowed as the token owner, because the function is owner-only", async () => {
    const { safeReader, calls } = reader((call) => {
      const [request] = call.params as [{ from?: string }];
      return request.from
        ? encodeAbiParameters([{ type: "bool" }], [true])
        : encodeAbiParameters([{ type: "address" }], [OWNER]);
    });

    expect(await safeReader.isAllowed(APPLICANT)).toBe(true);

    const [second] = calls[1].params as [{ from: string; to: string }];
    expect(second.from.toLowerCase()).toBe(OWNER);
    expect(second.to.toLowerCase()).toBe(SAFE_OPERATIONS.tokenAddress.toLowerCase());
  });

  it("returns null, not false, when isAllowed cannot be read", async () => {
    const { safeReader } = reader(() => {
      throw new Error("rpc down");
    });
    expect(await safeReader.isAllowed(APPLICANT)).toBeNull();
  });
});
