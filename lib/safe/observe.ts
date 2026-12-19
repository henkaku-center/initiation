// ABOUTME: 申請の工程に紐付ける(紐付けた)Safeの取引1件について、必要な値を取得して状態を決める(Issue #137)。
// ABOUTME: 取引の内容が申請と一致しない場合は、それ以上取得せずに不一致を返す。取得できない場合は状態を作らない。
import { observeSafeTx, type SafeTxSnapshot } from "@/lib/domain/safeObservation";
import {
  proposalMismatches,
  type ExecutedSafeTx,
  type ExecutionProblem,
  type ProposalField,
  type SafeReceipt,
  type SafeServiceTx,
  type SafeStep,
} from "@/lib/domain/safeTransaction";
import type { SafeTxStatus } from "@/lib/domain/types";
import type { SafeReader } from "./reader";

export type SafeTxObservation =
  | { ok: true; tx: SafeServiceTx; status: SafeTxStatus; problems: ExecutionProblem[] }
  | { ok: false; reason: "not_found" | "unavailable" }
  | { ok: false; reason: "mismatch"; fields: ProposalField[] };

function readCanonicalBlockHash(reader: SafeReader, receipt: SafeReceipt | null, finalizedBlock: bigint | null) {
  if (receipt === null || receipt.blockHash === null || finalizedBlock === null || receipt.blockNumber > finalizedBlock) return null;
  return reader.canonicalBlockHash(receipt.blockNumber);
}

export async function observeLinkedSafeTx(
  reader: SafeReader,
  input: { step: SafeStep; applicant: string; safeTxHash: string },
): Promise<SafeTxObservation> {
  const found = await reader.serviceTx(input.safeTxHash);
  if (found.status !== "found") return { ok: false, reason: found.status };
  const { tx } = found;

  const fields = proposalMismatches({ step: input.step, applicant: input.applicant, tx, safeTxHash: input.safeTxHash });
  if (fields.length > 0) return { ok: false, reason: "mismatch", fields };

  const snapshot: SafeTxSnapshot = {
    tx, receipt: null, finalizedBlock: null, canonicalBlockHash: null, allowed: null, safeNonce: null, executedAtNonce: null,
  };

  if (tx.isExecuted) {
    if (tx.isSuccessful !== null && tx.transactionHash !== null) {
      [snapshot.receipt, snapshot.finalizedBlock, snapshot.allowed] = await Promise.all([
        reader.receipt(tx.transactionHash),
        reader.finalizedBlock(),
        input.step === "allowlist" && tx.isSuccessful ? reader.isAllowed(input.applicant) : null,
      ]);
      if (tx.isSuccessful === false) {
        snapshot.canonicalBlockHash = await readCanonicalBlockHash(reader, snapshot.receipt, snapshot.finalizedBlock);
      }
    }
  } else {
    // 未実行の取引は、Safeのnonceが分からないと「待機中」か「取消・置換を確認中」かを決められない。
    snapshot.safeNonce = await reader.safeNonce(tx.safe);
    if (snapshot.safeNonce === null) return { ok: false, reason: "unavailable" };
    if (tx.nonce < snapshot.safeNonce) {
      // 置換が確定したときに、置換先などでAllowlistへ追加済みでないかを確かめるため isAllowed も読む。
      const [executed, finalizedBlock, allowed] = await Promise.all([
        reader.executedAtNonce(tx.safe, tx.nonce),
        reader.finalizedBlock(),
        input.step === "allowlist" ? reader.isAllowed(input.applicant) : null,
      ]);
      snapshot.finalizedBlock = finalizedBlock;
      snapshot.allowed = allowed;
      snapshot.executedAtNonce =
        executed &&
        (await Promise.all(
          executed.map(
            async (other): Promise<ExecutedSafeTx> => {
              const receipt = other.transactionHash ? await reader.receipt(other.transactionHash) : null;
              const canonicalBlockHash = await readCanonicalBlockHash(reader, receipt, finalizedBlock);
              return { tx: other, receipt, canonicalBlockHash };
            },
          ),
        ));
    }
  }

  return { ok: true, tx, ...observeSafeTx({ step: input.step, applicant: input.applicant, snapshot }) };
}
