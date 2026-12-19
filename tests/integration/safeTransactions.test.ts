// ABOUTME: 申請の工程に紐付けたSafeの取引の保存を、ローカルDBで検証する(Issue #137)。
// ABOUTME: 提案IDの一意性、再試行で行を足すこと、取得結果の更新が申請の状態を変えないことを確認する。
import { beforeEach, describe, expect, it } from "vitest";
import { normalizeAddress } from "@/lib/domain/address";
import { SAFE_OPERATIONS } from "@/lib/domain/safeHandoff";
import {
  ConcurrentTransitionError,
  DuplicateSafeTransactionError,
  getRepositories,
  SafeLinkChangedError,
  SafeLinkConflictError,
} from "@/lib/repositories";
import { testClient, truncateAll } from "@/tests/support/repositories";

const ADDR = normalizeAddress("0x1111111111111111111111111111111111111111");
const OTHER_ADDR = normalizeAddress("0x3333333333333333333333333333333333333333");
const ADMIN = normalizeAddress("0x2222222222222222222222222222222222222222");
const SAFE = normalizeAddress(SAFE_OPERATIONS.allowlistSafe);
const HASH_A = `0x${"a1".repeat(32)}`;
const HASH_B = `0x${"b2".repeat(32)}`;
const TX = `0x${"c3".repeat(32)}`;

async function newApplication(address = ADDR) {
  const { members, applications } = getRepositories();
  const member = await members.upsertByAddress(address);
  return applications.create(member.id);
}

const link = (applicationId: string, overrides: Record<string, unknown> = {}) => ({
  applicationId,
  step: "allowlist" as const,
  safeAddress: SAFE,
  safeTxHash: HASH_A,
  safeNonce: 381,
  txHash: null,
  observedStatus: "awaiting_confirmations" as const,
  linkedBy: ADMIN,
  expectedLinkCount: 0,
  ...overrides,
});

describe("safeTransactions repository (local supabase)", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  it("stores a linked transaction and lists it for the application", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();

    const saved = await safeTransactions.link(link(app.id));
    const listed = await safeTransactions.listByApplications([app.id]);

    expect(listed).toEqual([saved]);
    expect(saved).toMatchObject({
      applicationId: app.id,
      step: "allowlist",
      safeAddress: SAFE,
      safeTxHash: HASH_A,
      safeNonce: 381,
      txHash: null,
      observedStatus: "awaiting_confirmations",
      linkedBy: ADMIN,
    });
    expect(Date.parse(saved.observedAt)).not.toBeNaN();
  });

  it("normalizes hashes and addresses to lowercase", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();
    const saved = await safeTransactions.link(
      link(app.id, { safeAddress: SAFE_OPERATIONS.allowlistSafe, safeTxHash: HASH_A.toUpperCase().replace("0X", "0x") }),
    );
    expect(saved.safeAddress).toBe(SAFE);
    expect(saved.safeTxHash).toBe(HASH_A);
  });

  it("refuses to link one Safe transaction twice, to another application or another step", async () => {
    const { safeTransactions } = getRepositories();
    const first = await newApplication();
    const second = await newApplication(OTHER_ADDR);
    await safeTransactions.link(link(first.id));

    await expect(safeTransactions.link(link(second.id))).rejects.toBeInstanceOf(DuplicateSafeTransactionError);
    await expect(safeTransactions.link(link(first.id, { step: "distribution" }))).rejects.toBeInstanceOf(
      DuplicateSafeTransactionError,
    );
    // 大文字小文字を変えても同じ提案として扱う。
    await expect(
      safeTransactions.link(link(second.id, { safeTxHash: HASH_A.toUpperCase().replace("0X", "0x") })),
    ).rejects.toBeInstanceOf(DuplicateSafeTransactionError);
    expect(await safeTransactions.listByApplications([first.id, second.id])).toHaveLength(1);
  });

  it("adds a row for a retry instead of overwriting the earlier one", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();
    const first = await safeTransactions.link(link(app.id));
    const retry = await safeTransactions.link(link(app.id, { safeTxHash: HASH_B, safeNonce: 382, expectedLinkCount: 1 }));

    const listed = await safeTransactions.listByApplications([app.id]);
    expect(listed.map((row) => row.id)).toEqual([retry.id, first.id]);
  });

  it("does not save when another transaction was linked to the step after the check", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();
    const first = await safeTransactions.link(link(app.id));

    // 2人目の管理者は、1人目の紐付けより前の状態(0件)を確かめていた。
    await expect(safeTransactions.link(link(app.id, { safeTxHash: HASH_B, expectedLinkCount: 0 }))).rejects.toBeInstanceOf(
      SafeLinkConflictError,
    );
    expect((await safeTransactions.listByApplications([app.id])).map((row) => row.id)).toEqual([first.id]);
  });

  it.each([
    { step: "allowlist", completed: "added", otherStep: "distribution" },
    { step: "distribution", completed: "sent", otherStep: "allowlist" },
  ] as const)(
    "refuses to link a completed $step step without blocking the other step",
    async ({ step, completed, otherStep }) => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      await applications.transition({
        applicationId: app.id,
        field: step,
        toStatus: completed,
        expectedStatus: "pending",
        actorAddress: ADMIN,
        txId: TX,
      });

      await expect(safeTransactions.link(link(app.id, { step }))).rejects.toBeInstanceOf(SafeLinkConflictError);
      const allowed = await safeTransactions.link(link(app.id, { step: otherStep, safeTxHash: HASH_B }));
      expect(await safeTransactions.listByApplications([app.id])).toEqual([allowed]);
    },
  );

  it("counts the links of each step separately", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();
    await safeTransactions.link(link(app.id, { observedStatus: "verified" }));
    const distribution = await safeTransactions.link(link(app.id, { step: "distribution", safeTxHash: HASH_B, expectedLinkCount: 0 }));
    expect(distribution.step).toBe("distribution");
  });

  it("stores a transaction replaced by one that already did the operation", async () => {
    const { safeTransactions } = getRepositories();
    const app = await newApplication();
    const saved = await safeTransactions.link(link(app.id, { observedStatus: "replaced_executed" }));
    expect(saved.observedStatus).toBe("replaced_executed");
  });

  it("allows the same on-chain tx hash on several rows, since one transaction can execute several Safe transactions", async () => {
    const { safeTransactions } = getRepositories();
    const first = await newApplication();
    const second = await newApplication(OTHER_ADDR);
    await safeTransactions.link(link(first.id, { step: "distribution", txHash: TX, observedStatus: "verified" }));
    await safeTransactions.link(
      link(second.id, { step: "distribution", safeTxHash: HASH_B, txHash: TX, observedStatus: "verified" }),
    );
    expect(await safeTransactions.listByApplications([first.id, second.id])).toHaveLength(2);
  });

  it("records a later observation without touching the application", async () => {
    const { safeTransactions, applications } = getRepositories();
    const app = await newApplication();
    const saved = await safeTransactions.link(link(app.id));

    await safeTransactions.recordObservation({ id: saved.id, observedStatus: "verified", txHash: TX.toUpperCase().replace("0X", "0x") });

    const [row] = await safeTransactions.listByApplications([app.id]);
    expect(row.observedStatus).toBe("verified");
    expect(row.txHash).toBe(TX);
    expect(Date.parse(row.observedAt)).toBeGreaterThanOrEqual(Date.parse(saved.observedAt));
    expect(row.createdAt).toBe(saved.createdAt);
    expect(row.linkedBy).toBe(ADMIN);
    // 紐付けと取得結果は、それだけでは申請の状態も監査履歴も変えない。
    const [listed] = await applications.listAll();
    expect(listed).toMatchObject({ allowlistStatus: "pending", distributionStatus: "pending", distributionTxId: null });
    expect(await applications.listEvents([app.id])).toEqual([]);
  });

  it("rejects a status or step the application does not know", async () => {
    const app = await newApplication();
    const base = { application_id: app.id, safe_address: SAFE, safe_nonce: 1, linked_by: ADMIN };
    const client = testClient();
    const badStatus = await client
      .from("application_safe_transactions")
      .insert({ ...base, step: "allowlist", safe_tx_hash: HASH_A, observed_status: "done" });
    expect(badStatus.error?.code).toBe("23514");
    const badStep = await client
      .from("application_safe_transactions")
      .insert({ ...base, step: "review", safe_tx_hash: HASH_B, observed_status: "verified" });
    expect(badStep.error?.code).toBe("23514");
  });

  it("returns nothing without querying when given no ids", async () => {
    expect(await getRepositories().safeTransactions.listByApplications([])).toEqual([]);
  });

  describe("confirmStep: 照合した取引で工程の完了を記録する", () => {
    const confirm = (applicationId: string, safeTransactionId: string, overrides: Record<string, unknown> = {}) => ({
      applicationId,
      field: "allowlist" as const,
      toStatus: "added",
      expectedStatus: "pending",
      actorAddress: ADMIN,
      txId: TX,
      safeTransactionId,
      ...overrides,
    });

    const steps = [
      { step: "allowlist", completed: "added", safeAddress: SAFE },
      { step: "distribution", completed: "sent", safeAddress: normalizeAddress(SAFE_OPERATIONS.distributionSafe) },
    ] as const;

    it.each(steps)("records $step completion once and rejects a later relink", async ({ step, completed, safeAddress }) => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { step, safeAddress, txHash: TX, observedStatus: "verified" }));

      await safeTransactions.confirmStep(confirm(app.id, a.id, { field: step, toStatus: completed }));
      await expect(safeTransactions.link(link(app.id, { step, safeAddress, safeTxHash: HASH_B, safeNonce: 382, expectedLinkCount: 1 })))
        .rejects.toBeInstanceOf(SafeLinkConflictError);
      expect((await safeTransactions.listByApplications([app.id])).map((row) => row.id)).toEqual([a.id]);

      const [listed] = await applications.listAll();
      expect(listed[`${step}Status`]).toBe(completed);
      const events = await applications.listEvents([app.id]);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ field: step, fromStatus: "pending", toStatus: completed, txId: TX });
    });

    // 管理者Aが取引Aを照合している間に、管理者Bが取引Bを紐付け直した場合(PR #180 のレビュー)。
    it.each(steps)("rejects stale $step confirmation after a relink", async ({ step, completed, safeAddress }) => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { step, safeAddress, txHash: TX, observedStatus: "verified" }));
      await safeTransactions.link(link(app.id, { step, safeAddress, safeTxHash: HASH_B, safeNonce: 382, expectedLinkCount: 1 }));

      await expect(safeTransactions.confirmStep(confirm(app.id, a.id, { field: step, toStatus: completed })))
        .rejects.toBeInstanceOf(SafeLinkChangedError);

      const [listed] = await applications.listAll();
      expect(listed[`${step}Status`]).toBe("pending");
      expect(await applications.listEvents([app.id])).toEqual([]);
    });

    it("does not complete with a tx hash other than the one stored for the link", async () => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { txHash: TX, observedStatus: "verified" }));

      await expect(safeTransactions.confirmStep(confirm(app.id, a.id, { txId: `0x${"d4".repeat(32)}` }))).rejects.toBeInstanceOf(
        SafeLinkChangedError,
      );
      expect(await applications.listEvents([app.id])).toEqual([]);
    });

    it("does not complete from a link that is not verified", async () => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { txHash: TX, observedStatus: "awaiting_finality" }));

      await expect(safeTransactions.confirmStep(confirm(app.id, a.id))).rejects.toBeInstanceOf(SafeLinkChangedError);
      expect(await applications.listEvents([app.id])).toEqual([]);
    });

    it("does not complete from a link of another application or step", async () => {
      const { safeTransactions } = getRepositories();
      const app = await newApplication();
      const other = await newApplication(OTHER_ADDR);
      const a = await safeTransactions.link(link(other.id, { txHash: TX, observedStatus: "verified" }));
      const d = await safeTransactions.link(link(app.id, { step: "distribution", safeTxHash: HASH_B, txHash: TX, observedStatus: "verified" }));

      await expect(safeTransactions.confirmStep(confirm(app.id, a.id))).rejects.toBeInstanceOf(SafeLinkChangedError);
      await expect(safeTransactions.confirmStep(confirm(app.id, d.id))).rejects.toBeInstanceOf(SafeLinkChangedError);
    });

    it("reports a status changed by another admin as a concurrent transition", async () => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { txHash: TX, observedStatus: "verified" }));
      await safeTransactions.confirmStep(confirm(app.id, a.id));

      await expect(safeTransactions.confirmStep(confirm(app.id, a.id))).rejects.toBeInstanceOf(ConcurrentTransitionError);
      expect(await applications.listEvents([app.id])).toHaveLength(1);
    });

    it("serializes a confirmation and a relink of the same step", async () => {
      const { safeTransactions, applications } = getRepositories();
      const app = await newApplication();
      const a = await safeTransactions.link(link(app.id, { txHash: TX, observedStatus: "verified" }));

      // 同時に発行しても、申請の行のロックでどちらか一方の順に処理される。
      // 確定が先なら紐付けが断られ、紐付けが先なら古い取引での確定が断られる。
      const [confirmed, relinked] = await Promise.allSettled([
        safeTransactions.confirmStep(confirm(app.id, a.id)),
        safeTransactions.link(link(app.id, { safeTxHash: HASH_B, safeNonce: 382, expectedLinkCount: 1 })),
      ]);
      const events = await applications.listEvents([app.id]);
      const [listed] = await applications.listAll();
      const links = await safeTransactions.listByApplications([app.id]);
      if (confirmed.status === "fulfilled") {
        expect(relinked).toMatchObject({ status: "rejected", reason: expect.any(SafeLinkConflictError) });
        expect(listed.allowlistStatus).toBe("added");
        expect(links.map((row) => row.id)).toEqual([a.id]);
        expect(events).toHaveLength(1);
        expect(events[0].txId).toBe(TX);
      } else {
        expect(confirmed.reason).toBeInstanceOf(SafeLinkChangedError);
        expect(relinked).toMatchObject({ status: "fulfilled", value: { safeTxHash: HASH_B } });
        expect(listed.allowlistStatus).toBe("pending");
        expect(links.map((row) => row.safeTxHash).sort()).toEqual([HASH_A, HASH_B]);
        expect(events).toEqual([]);
      }
    });
  });
});
