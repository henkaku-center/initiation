// ABOUTME: 表示している値をクリップボードへコピーするボタン。/admin のSafeへの受け渡しで使う(Issue #137)。
// ABOUTME: コピーできなかった場合は、値を手で選択してもらうよう伝える。
"use client";

import { useState } from "react";
import { buttonStyles } from "@/lib/ui";

export function CopyButton({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // 権限やブラウザの制約でコピーできない場合は、表示している値を手で選択してもらう。
      setState("failed");
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button className={buttonStyles.quiet} type="button" onClick={copy}>
        {label}
      </button>
      <span className="text-xs text-muted" role="status">
        {state === "copied" && "コピーしました"}
        {state === "failed" && "コピーできませんでした。値を選択してコピーしてください"}
      </span>
    </span>
  );
}
