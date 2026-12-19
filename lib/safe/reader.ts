// ABOUTME: Safe Transaction ServiceとPolygonから、取引の照合に使う値を読む(Issue #137)。サーバー側からだけ呼ぶ。
// ABOUTME: 取得の失敗は例外ではなく値で返す。呼び出し側が「取得できない」を実行失敗や未実行と取り違えないようにするため。
import { createPublicClient, custom, getAddress, http, numberToHex, type EIP1193RequestFn, type PublicClient } from "viem";
import { polygon } from "viem/chains";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import { toSafeServiceTx, type SafeReceipt, type SafeServiceTx } from "@/lib/domain/safeTransaction";
import { henkakuTokenAbi } from "@/lib/henkakuToken";

/** Polygon用のSafe Transaction Service(決定記録 2026-11-26)。 */
const SERVICE_BASE = "https://api.safe.global/tx-service/pol";
const SERVICE_TIMEOUT_MS = 8000;
const SAFE_TX_HASH = /^0x[0-9a-fA-F]{64}$/;

const safeNonceAbi = [
  { type: "function", name: "nonce", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
] as const;

export type ServiceTxResult =
  | { status: "found"; tx: SafeServiceTx }
  /** サービスが404を返した。取消の確定とは扱わない。 */
  | { status: "not_found" }
  | { status: "unavailable" };

export type SafeReader = {
  serviceTx(safeTxHash: string): Promise<ServiceTxResult>;
  /** 同じSafe・同じnonceで実行済みの取引。取得できなければ null(空の一覧は「ない」を意味する)。 */
  executedAtNonce(safe: string, nonce: number): Promise<SafeServiceTx[] | null>;
  receipt(txHash: string): Promise<SafeReceipt | null>;
  finalizedBlock(): Promise<bigint | null>;
  canonicalBlockHash(blockNumber: bigint): Promise<string | null>;
  /** Safeの現在のnonce。サービスの反映遅れに左右されないよう、Safeのコントラクトから読む。 */
  safeNonce(safe: string): Promise<number | null>;
  isAllowed(applicant: string): Promise<boolean | null>;
};

export type SafeReaderOptions = {
  fetch?: typeof fetch;
  /** テストでRPCを差し替えるための入口。未指定ならHTTPのRPCを使う。 */
  rpcRequest?: (call: { method: string; params?: unknown }) => Promise<unknown>;
  apiKey?: string;
};

/** サーバー側のRPC。専用の値がなければ、ブラウザと同じ公開RPC、さらにviemの既定RPCを使う。 */
function rpcUrl(): string | undefined {
  return process.env.POLYGON_RPC_URL || process.env.NEXT_PUBLIC_POLYGON_RPC_URL || undefined;
}

export function createSafeReader(options: SafeReaderOptions = {}): SafeReader {
  const doFetch = options.fetch ?? fetch;
  const apiKey = options.apiKey ?? (process.env.SAFE_API_KEY || undefined);
  const client: PublicClient = createPublicClient({
    chain: polygon,
    transport: options.rpcRequest
      ? custom({ request: options.rpcRequest as EIP1193RequestFn }, { retryCount: 0 })
      : http(rpcUrl(), { fetchOptions: { cache: "no-store" } }),
  });

  /** 200なら本文、404なら "not_found"、それ以外と通信の失敗は null。 */
  async function getJson(path: string): Promise<unknown | "not_found" | null> {
    try {
      const response = await doFetch(`${SERVICE_BASE}${path}`, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        // 状況は取得のたびに変わる。キャッシュした応答を照合の根拠にしない。
        cache: "no-store",
        signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
      });
      if (response.status === 404) return "not_found";
      if (!response.ok) return null;
      return (await response.json()) as unknown;
    } catch {
      return null;
    }
  }

  return {
    async serviceTx(safeTxHash) {
      // パスへ埋め込む値なので、提案IDの形をしていないものは問い合わせない。
      if (!SAFE_TX_HASH.test(safeTxHash)) return { status: "unavailable" };
      const body = await getJson(`/api/v2/multisig-transactions/${safeTxHash}/`);
      if (body === "not_found") return { status: "not_found" };
      const tx = toSafeServiceTx(body);
      return tx ? { status: "found", tx } : { status: "unavailable" };
    },

    async executedAtNonce(safe, nonce) {
      const body = await getJson(`/api/v2/safes/${getAddress(safe)}/multisig-transactions/?nonce=${nonce}&executed=true`);
      if (typeof body !== "object" || body === null) return null;
      const { results, count, next } = body as { results?: unknown; count?: unknown; next?: unknown };
      // 一覧が途中で切れていると元の提案の実行を見落とすため、置換の根拠にしない。
      if (!Array.isArray(results) || count !== results.length || next !== null) return null;
      const txs = results.map(toSafeServiceTx);
      // 1件でも読めない取引があれば、一覧全体を取得できなかった扱いにする。
      return txs.every((tx): tx is SafeServiceTx => tx !== null) ? txs : null;
    },

    async receipt(txHash) {
      try {
        if (!SAFE_TX_HASH.test(txHash)) return null;
        const receipt = await client.getTransactionReceipt({ hash: txHash as `0x${string}` });
        if (receipt.transactionHash.toLowerCase() !== txHash.toLowerCase() ||
          typeof receipt.blockNumber !== "bigint" || receipt.blockNumber < BigInt(0) ||
          (receipt.status !== "success" && receipt.status !== "reverted")) return null;
        return {
          status: receipt.status,
          blockNumber: receipt.blockNumber,
          blockHash: typeof receipt.blockHash === "string" && SAFE_TX_HASH.test(receipt.blockHash) ? receipt.blockHash : null,
          logs: receipt.logs.map((log) => ({ address: log.address, topics: log.topics, data: log.data })),
        };
      } catch {
        return null;
      }
    },

    async finalizedBlock() {
      try {
        const block = await client.getBlock({ blockTag: "finalized" });
        return block.number;
      } catch {
        return null;
      }
    },

    async canonicalBlockHash(blockNumber) {
      try {
        const height = numberToHex(blockNumber);
        // 確定確認より前に始まった、同じ高さへの問い合わせを再利用しない。
        const block = await client.request({
          method: "eth_getBlockByNumber",
          params: [height, false],
        }, { dedupe: false });
        return block && block.number === height &&
          typeof block.hash === "string" && SAFE_TX_HASH.test(block.hash) ? block.hash : null;
      } catch {
        return null;
      }
    },

    async safeNonce(safe) {
      try {
        const nonce = await client.readContract({ address: getAddress(safe), abi: safeNonceAbi, functionName: "nonce" });
        return nonce <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(nonce) : null;
      } catch {
        return null;
      }
    },

    async isAllowed(applicant) {
      try {
        const token = getAddress(SAFE_OPERATIONS.tokenAddress);
        // isAllowed は onlyOwner の view 関数。from に owner() を指定して読む(決定記録 2026-09-13)。
        const owner = await client.readContract({ address: token, abi: henkakuTokenAbi, functionName: "owner" });
        return await client.readContract({
          address: token,
          abi: henkakuTokenAbi,
          functionName: "isAllowed",
          args: [getAddress(applicant)],
          account: owner,
        });
      } catch {
        return null;
      }
    },
  };
}
