import { useState } from "react";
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
      <section className="lobby-panel" aria-label="进入牌桌">
        <div className="lobby-title">
          <span className="line" />
          <span>熟悉的人，围坐一桌</span>
        </div>
        <h1>牌桌上的闲时光。</h1>
        <p className="intro">
          开一桌温州麻将，邀朋友来坐。
          <br />
          拿起牌，慢慢理，按自己的习惯来。
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onEnter(name.trim(), capacity, tab === "join" ? code : undefined);
          }}
        >
          <label htmlFor="nickname">你的称呼</label>
          <input
            id="nickname"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={14}
            placeholder="朋友怎么称呼你"
            autoComplete="nickname"
            required
          />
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
              <span>这一桌几个人</span>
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
              <label htmlFor="join-code">房间码</label>
              <input
                id="join-code"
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
            <Icon name="arrow" />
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
        <p className="lobby-note">
          三／四人温州玩法 · 手动理牌 ·
          吃碰杠胡与逐项计分。最高4倍；部分特殊胡型暂不额外加番。
        </p>
      </section>
      <div className="lobby-side-note">
        <span>瓯</span>
        <p>
          一张桌，一手牌。
          <br />
          留一点时间给朋友。
        </p>
      </div>
    </div>
  );
}
