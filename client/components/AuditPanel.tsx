import { useEffect, useState } from "react";
import { verifyAudit } from "../../shared/audit";
import type { Snapshot } from "../../shared/protocol";
import { Icon } from "./Icon";
export default function AuditPanel({
  snapshot,
  onClose,
}: {
  snapshot: Snapshot;
  onClose: () => void;
}) {
  const receipt = snapshot.roundId
    ? JSON.parse(
        localStorage.getItem(`oujian.receipt.${snapshot.roundId}`) || "null",
      )
    : null;
  const [result, setResult] = useState("");
  useEffect(() => {
    if (snapshot.audit)
      verifyAudit(snapshot.audit, receipt).then((r) => setResult(r.message));
  }, [snapshot.audit]);
  const download = () => {
    if (!snapshot.audit) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ audit: snapshot.audit, receipt }, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `oujian-${snapshot.roundId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="牌墙校验"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="icon-button close"
          aria-label="关闭校验"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
        <Icon name="shield" size={30} />
        <h2>每一张，都有来处。</h2>
        <p>牌墙与开牌骰子在发牌前一起锁定。理牌、出牌、断线都不会重新洗牌。</p>
        <label>本局承诺</label>
        <code>{snapshot.commitment ?? "所有人掷换座骰子后生成"}</code>
        <p className="subtle">
          局前承诺用于核对之后有没有改牌；随机性来自公开代码中的安全随机洗牌，不代表多方随机证明。
        </p>
        {snapshot.audit ? (
          <>
            <div className="verification-result" role="status">
              {result || "正在校验…"}
            </div>
            <button className="primary" onClick={download}>
              下载本局校验记录
            </button>
          </>
        ) : (
          <p className="audit-wait">
            本局结束后可校验完整牌墙。现在保持余牌隐藏。
          </p>
        )}
      </section>
    </div>
  );
}
