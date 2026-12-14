import { useState } from "react";
import logo from "../art/logo.webp";
import { WindowLight } from "./WindowLight";
import { Icon } from "./Icon";
export function Lobby({
  onEnter,
  connecting,
  name: initial,
  recentCode,
  onResume,
}: {
  onEnter: (name: string, capacity: 3 | 4, code?: string) => void;
  connecting: boolean;
  name: string;
  recentCode: string;
  onResume: () => void;
}) {
  const invited = new URLSearchParams(location.search).get("room") ?? "";
  const [name, setName] = useState(initial),
    [capacity, setCapacity] = useState<3 | 4>(4),
    [tab, setTab] = useState(invited ? "join" : "create"),
    [code, setCode] = useState(invited);
  return (
    <div className="lobby-shade">
      <WindowLight />
      <section className="lobby-panel" aria-label="进入牌桌">
        <h1>
          <img src={logo} alt="瓯间 · 温州麻将" fetchPriority="high" />
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onEnter(name.trim(), capacity, tab === "join" ? code : undefined);
          }}
        >
          <div className="name-field">
            <Icon name="person" size={26} />
            <input
              id="nickname"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={14}
              aria-label="你的称呼"
              placeholder="你的称呼"
              autoComplete="nickname"
              required
            />
          </div>
          <div className="tabs" role="tablist" aria-label="进入方式">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "create"}
              onClick={() => setTab("create")}
            >
              开一桌
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "join"}
              onClick={() => setTab("join")}
            >
              加入朋友
            </button>
          </div>
          {tab === "create" ? (
            <div className="capacity">
              <div>
                {([3, 4] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={capacity === n}
                    onClick={() => setCapacity(n)}
                  >
                    {n === 3 ? "三人" : "四人"}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="code-input">
              <input
                id="join-code"
                aria-label="房间码"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="输入 6 位房间码"
                required
              />
            </div>
          )}
          <button
            className="primary large"
            disabled={
              connecting ||
              !name.trim() ||
              (tab === "join" && code.length !== 6)
            }
          >
            {connecting
              ? "连接牌桌…"
              : tab === "create"
                ? "创建房间"
                : "加入房间"}
            <Icon name="arrow" size={28} />
          </button>
        </form>
        {recentCode && (
          <button
            type="button"
            className="text-button return-room"
            onClick={onResume}
          >
            返回房间 {recentCode}
          </button>
        )}
      </section>
    </div>
  );
}
