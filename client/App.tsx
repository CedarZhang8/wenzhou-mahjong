import { useEffect, useState } from "react";
import { useRoom } from "./useRoom";
import { TableView } from "./TableView";
import { Lobby } from "./components/Lobby";
import { AuditPanel } from "./components/AuditPanel";
import { Icon } from "./components/Icon";
import { tileAsset, tileName } from "./tiles";
export default function App() {
  const room = useRoom();
  const s = room.snapshot;
  const [selected, setSelected] = useState<string | null>(null),
    [overhead, setOverhead] = useState(false),
    [audit, setAudit] = useState(false),
    [invite, setInvite] = useState(false),
    [copied, setCopied] = useState(false),
    [tray, setTray] = useState(false);
  const me = s?.players.find((p) => p.id === s.myId);
  const tile =
    s?.hand.find((t) => t.id === selected) ??
    s?.publicTiles.find((t) => t.id === selected);
  const isHand = s?.hand.some((t) => t.id === selected);
  const canAct = room.status === "online";
  const rotate = () => {
    if (!tile) return;
    room.send({
      type: isHand ? "moveHand" : "movePublic",
      tileId: tile.id,
      x: tile.x,
      z: tile.z,
      angle: tile.angle + Math.PI / 12,
    });
  };
  const move = (dx: number, dz: number) => {
    if (!tile || !isHand) return;
    room.send({
      type: "moveHand",
      tileId: tile.id,
      x: Math.max(-8.2, Math.min(8.2, tile.x + dx)),
      z: Math.max(6.1, Math.min(8.1, tile.z + dz)),
      angle: tile.angle,
    });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input,textarea")) return;
      if (e.key.toLowerCase() === "r") rotate();
      if (tray && selected) {
        const d: Record<string, number[]> = {
          ArrowLeft: [-0.3, 0],
          ArrowRight: [0.3, 0],
          ArrowUp: [0, -0.2],
          ArrowDown: [0, 0.2],
        };
        if (d[e.key]) {
          e.preventDefault();
          move(...(d[e.key] as [number, number]));
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tile, tray, selected]);
  const invitation = s ? `${location.origin}/?room=${s.code}` : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invitation);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setInvite(true);
    }
  };
  let title = "",
    detail = "";
  if (s) {
    const current = s.players.find((p) => p.id === s.turnId);
    if (s.phase === "lobby") {
      title = s.players.length < s.capacity ? "等朋友入座" : "人齐了，准备开桌";
      detail = `${s.players.length} / ${s.capacity} 人已入座`;
    } else if (s.phase === "seating") {
      title = "掷一掷，换个座";
      detail = "点数最高者坐东；相同点数自动加掷";
    } else if (s.phase === "preparing") {
      title = "正在准备牌墙";
      detail = "本局牌序只生成一次";
    } else if (s.phase === "committed") {
      title = me?.seat === 0 ? "轮到你掷骰开牌" : "等庄家掷骰开牌";
      detail = "牌墙已固定，骰子决定从哪里拿起";
    } else if (s.phase === "exhausted") {
      title = "这一手，慢慢收好";
      detail = "余牌 8 张 · 本次理牌体验结束";
    } else if (s.paused) {
      title = `等${current?.name ?? "朋友"}回来`;
      detail = "牌桌已暂停，手牌和牌墙都保留着";
    } else {
      title =
        s.turnId === s.myId
          ? "轮到你出牌"
          : `${current?.name ?? "朋友"}正在出牌`;
      detail = "手动理牌 · 将手牌拖到桌心放下";
    }
  }
  return (
    <main className="app-shell">
      <header className="topbar">
        <a
          href="/"
          className="brand"
          onClick={(e) => {
            if (s) e.preventDefault();
          }}
          aria-label="瓯间温州麻将"
        >
          <span className="brand-mark">瓯</span>
          <strong>瓯间</strong>
          <i />
          <span className="brand-subtitle">温州麻将</span>
        </a>
        <div className="header-actions">
          {s ? (
            <>
              <span className="room-label">
                房间 <b data-testid="room-code">{s.code}</b>
              </span>
              <span
                className={`connection ${canAct ? "connected" : ""}`}
                title={
                  canAct
                    ? "已连接"
                    : room.status === "replaced"
                      ? "在另一页面打开"
                      : "正在重连"
                }
              />
              <button
                className="outline invite"
                onClick={() => {
                  setInvite(true);
                }}
              >
                <Icon name="invite" />
                邀请好友
              </button>
              <button
                className="icon-button"
                aria-label="离开桌面"
                title="离开桌面，房间与座位会保留"
                onClick={() => {
                  room.reset();
                  setSelected(null);
                  setTray(false);
                }}
              >
                <Icon name="close" />
              </button>
            </>
          ) : (
            <span className="quiet-label">自在理牌，围坐相聚</span>
          )}
        </div>
      </header>
      <div className="table-stage">
        <TableView
          snapshot={s}
          active={canAct}
          send={(c) => {
            if (canAct) room.send(c);
          }}
          selected={selected}
          onSelect={setSelected}
          overhead={overhead}
        />
        {s && (
          <>
            <div className="table-meta">
              <span>
                {s.capacity === 3 ? "三人桌" : "四人桌"}
                <em>·</em>理牌体验
              </span>
              <span>
                {s.roundNumber ? `第 ${s.roundNumber} 局` : "等待开桌"}
                {s.phase === "playing" || s.phase === "exhausted"
                  ? ` · 余牌 ${s.remaining}`
                  : ""}
              </span>
            </div>
            <div className="seats">
              {Array.from({ length: s.capacity }, (_, i) => {
                const player = s.players.find((p) => p.seat === i);
                const relative = (i - (me?.seat ?? 0) + 4) % 4;
                return (
                  <div
                    key={i}
                    className={`seat seat-${relative} ${player?.id === s.turnId ? "active" : ""}`}
                  >
                    <span
                      className={`seat-light ${player?.online ? "on" : ""}`}
                    />
                    <span>
                      {player
                        ? player.id === s.myId
                          ? `${player.name} · 我`
                          : player.name
                        : "等待入座"}
                    </span>
                    {player?.seat === 0 &&
                      s.phase !== "lobby" &&
                      s.phase !== "seating" && <small>庄</small>}
                    {player && s.phase === "lobby" && player.ready && (
                      <small>已准备</small>
                    )}
                    {player &&
                      s.phase === "seating" &&
                      player.rolls.length > 0 && (
                        <small>
                          {player.rolls.map((r) => r.join("+")).join(" / ")}
                        </small>
                      )}
                    {player && !player.online && <small>离线</small>}
                  </div>
                );
              })}
            </div>
            <section
              className={`table-prompt ${s.phase === "playing" ? "playing" : ""}`}
              aria-live="polite"
            >
              <div className="prompt-title">
                <span />
                {title}
                <span />
              </div>
              <p>{detail}</p>
              {s.phase === "lobby" && (
                <button
                  className="primary"
                  disabled={!canAct || room.busy}
                  onClick={() => room.send({ type: "ready" })}
                >
                  {me?.ready ? "取消准备" : "准备"}
                </button>
              )}
              {s.phase === "seating" && (
                <button
                  className="primary"
                  disabled={!canAct || room.busy || !!me?.rolls.length}
                  onClick={() => room.send({ type: "seatRoll" })}
                >
                  <Icon name="dice" />
                  {me?.rolls.length ? "已掷骰，等朋友" : "掷骰换座"}
                </button>
              )}
              {s.phase === "committed" && (
                <>
                  <div className="commitment" data-testid="commitment-status">
                    <Icon name="shield" size={16} />
                    已锁定牌墙 · {s.ackCount}/{s.capacity} 已确认
                  </div>
                  {me?.seat === 0 && (
                    <button
                      className="primary"
                      disabled={
                        !canAct ||
                        room.busy ||
                        s.ackCount < s.capacity ||
                        s.players.some((p) => !p.online)
                      }
                      onClick={() => room.send({ type: "openWall" })}
                    >
                      <Icon name="dice" />
                      掷骰开牌
                    </button>
                  )}
                </>
              )}
              {s.phase === "exhausted" && (
                <div className="end-actions">
                  <button className="outline" onClick={() => setAudit(true)}>
                    校验本局
                  </button>
                  <button
                    className="primary"
                    disabled={!canAct || room.busy}
                    onClick={() => room.send({ type: "ready" })}
                  >
                    {me?.ready ? "取消准备" : "准备下一局"}
                  </button>
                </div>
              )}
            </section>
            {s.dice && (
              <div className="dice-result">
                开牌 {s.dice[0]} + {s.dice[1]}
                <span>·</span>从第 {Math.floor(s.cut! / 32) + 1} 面牌墙拿起
              </div>
            )}
            {(room.status === "reconnecting" ||
              room.status === "connecting" ||
              room.status === "replaced") && (
              <div className="reconnect-banner" role="status">
                {room.status === "replaced" ? (
                  <>
                    此座位已在另一页面打开
                    <button onClick={room.reconnect}>在此恢复</button>
                  </>
                ) : (
                  <>连接中断，正在找回你的座位…</>
                )}
              </div>
            )}
          </>
        )}
        {!s && (
          <Lobby
            onEnter={room.enter}
            connecting={room.status === "connecting"}
            name={room.savedName}
            recentCode={room.recentCode}
            onResume={room.resumeRecent}
          />
        )}
      </div>
      <footer className="bottom-bar">
        <div className="bottom-help">
          {s?.phase === "playing" ? (
            <>
              <Icon name="hand" />
              <span>拖动手牌，自由整理</span>
              <b data-testid="hand-count">{s.hand.length} 张</b>
            </>
          ) : (
            <>
              <span className="tiny-tile" />
              拿起牌，慢慢来。
            </>
          )}
        </div>
        <div className="bottom-actions">
          {s && (
            <button
              className="text-button audit-button"
              onClick={() => setAudit(true)}
            >
              <Icon name="shield" />
              牌墙校验
            </button>
          )}
          {s?.phase === "playing" && (
            <>
              <button
                className="icon-button"
                aria-label="展开手牌操作"
                aria-expanded={tray}
                onClick={() => setTray(!tray)}
              >
                <Icon name="hand" />
              </button>
              <button
                className="outline"
                disabled={!selected || !canAct}
                onClick={rotate}
              >
                <Icon name="rotate" />
                旋转
              </button>
            </>
          )}
          <button
            className="outline"
            aria-pressed={overhead}
            onClick={() => setOverhead(!overhead)}
          >
            <Icon name="view" />
            视角
          </button>
        </div>
      </footer>
      {tray && s && (
        <section className="hand-tray" aria-label="手牌操作">
          <div className="tray-title">
            <span>选择一张牌，再用方向键或按钮移动</span>
            <button
              className="icon-button"
              aria-label="关闭手牌操作"
              onClick={() => setTray(false)}
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="tile-buttons">
            {s.hand.map((t) => (
              <button
                key={t.id}
                data-tile-id={t.id}
                aria-label={tileName(t.kind)}
                aria-pressed={selected === t.id}
                onClick={() => setSelected(t.id)}
              >
                <img src={tileAsset(t.kind)} alt={tileName(t.kind)} />
              </button>
            ))}
          </div>
          {tile && (
            <div className="tile-adjust">
              <span data-testid="selection-position">
                位置 {tile.x.toFixed(1)}, {tile.z.toFixed(1)}
              </span>
              <button aria-label="向左移动" onClick={() => move(-0.4, 0)}>
                ←
              </button>
              <button aria-label="向右移动" onClick={() => move(0.4, 0)}>
                →
              </button>
              <button aria-label="向前移动" onClick={() => move(0, -0.3)}>
                ↑
              </button>
              <button aria-label="向后移动" onClick={() => move(0, 0.3)}>
                ↓
              </button>
              <button onClick={rotate}>旋转</button>
            </div>
          )}
        </section>
      )}
      {audit && s && (
        <AuditPanel snapshot={s} onClose={() => setAudit(false)} />
      )}
      {invite && s && (
        <div className="modal-backdrop" onClick={() => setInvite(false)}>
          <section
            className="dialog invite-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="邀请好友"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="icon-button close"
              aria-label="关闭邀请"
              onClick={() => setInvite(false)}
            >
              <Icon name="close" />
            </button>
            <Icon name="invite" size={30} />
            <h2>留个位置，等你来。</h2>
            <p>把房间码或链接发给朋友，浏览器打开就能入座。</p>
            <div className="invite-code">{s.code}</div>
            <label htmlFor="invite-link">邀请链接</label>
            <input
              id="invite-link"
              readOnly
              value={invitation}
              onFocus={(e) => e.target.select()}
            />
            <button className="primary" onClick={copy}>
              {copied ? "已复制链接" : "复制邀请链接"}
            </button>
          </section>
        </div>
      )}
      {room.error && (
        <div className="toast" role="alert">
          <span>{room.error}</span>
          <button
            className="icon-button"
            aria-label="关闭提示"
            onClick={() => room.setError("")}
          >
            <Icon name="close" size={16} />
          </button>
          {room.status === "idle" && (
            <button className="text-button" onClick={room.reset}>
              重新进入
            </button>
          )}
        </div>
      )}
      <div className="portrait-notice">
        <Icon name="view" size={36} />
        <h2>横过来，坐得更舒服。</h2>
        <p>请将 iPad 横屏，展开整张牌桌。</p>
      </div>
    </main>
  );
}
