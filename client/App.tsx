import { GameControls, GameStatus } from "./components/GameControls";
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
    [viewOpen, setViewOpen] = useState(false),
    [pitch, setPitch] = useState(() => {
      const n = Number(localStorage.getItem("oujian.pitch") ?? 33);
      return Number.isFinite(n) ? Math.max(25, Math.min(80, n)) : 33;
    }),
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
    if (!tile || isHand) return;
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
          ArrowLeft: [-0.94, 0],
          ArrowRight: [0.94, 0],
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
      title =
        me?.seat === (s.game?.dealer ?? 0)
          ? "轮到你掷骰开牌"
          : "等庄家掷骰开牌";
      detail = "牌墙已固定，骰子决定从哪里拿起";
    } else if (s.phase === "exhausted") {
      title = s.game?.matchEnded
        ? "三圈结束，谢谢同桌"
        : s.game
          ? "本局已结算"
          : "这一手，慢慢收好";
      detail = s.game ? "核对账单，准备下一局" : "余牌 8 张 · 本次理牌体验结束";
    } else if (s.paused) {
      title = `等${
        s.game?.response
          ? s.players
              .filter((p) => !p.online)
              .map((p) => p.name)
              .join("、")
          : (current?.name ?? "朋友")
      }回来`;
      detail = "牌桌已暂停，手牌和牌墙都保留着";
    } else if (s.game?.phase === "response") {
      title = "等待吃碰杠胡响应";
      detail = s.game.response?.answered
        ? "已回应，等待其他玩家"
        : "请选择操作，倒计时结束自动过";
    } else {
      title =
        s.turnId === s.myId
          ? "轮到你出牌"
          : `${current?.name ?? "朋友"}正在出牌`;
      detail = "左右拖动理牌 · 向桌心拖动出牌";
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
          ) : null}
        </div>
      </header>
      <div
        className={`table-stage ${s ? "has-room" : ""} ${s?.phase === "playing" ? "has-actions" : ""}`}
      >
        <TableView
          snapshot={s}
          active={canAct}
          send={(c, onResult) => {
            if (canAct) room.send(c, onResult);
            else onResult?.(false);
          }}
          selected={selected}
          onSelect={setSelected}
          pitch={pitch}
        />
        {s && (
          <>
            <div className="table-hud">
              <div className="hud-status">
                <div className="table-meta">
                  <span>
                    {s.capacity === 3 ? "三人桌" : "四人桌"}
                    <em>·</em>
                    {s.game ? `温州玩法 · 第 ${s.game.circle} 圈` : "理牌体验"}
                  </span>
                  <span>
                    {s.roundNumber ? `第 ${s.roundNumber} 局` : "等待开桌"}
                    {s.phase === "playing" || s.phase === "exhausted"
                      ? ` · 余牌 ${s.remaining}`
                      : ""}
                  </span>
                </div>
                <GameStatus s={s} />
              </div>
              <div
                className="seats"
                style={{
                  gridTemplateColumns: `repeat(${s.capacity},minmax(0,1fr))`,
                }}
              >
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
                      {player?.seat === (s.game?.dealer ?? 0) &&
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
                      {player && s.game && (
                        <small>{s.game.totals[player.seat]} 分</small>
                      )}
                      {player && !player.online && <small>离线</small>}
                    </div>
                  );
                })}
              </div>
            </div>
            {s.phase !== "playing" && (
              <section
                className={`table-prompt ${s.game?.settlement ? "settled" : ""}`}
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
                    {me?.seat === (s.game?.dealer ?? 0) && (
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
                      disabled={!canAct || room.busy || !!s.game?.matchEnded}
                      onClick={() => room.send({ type: "ready" })}
                    >
                      {s.game?.matchEnded
                        ? "本场结束"
                        : me?.ready
                          ? "取消准备"
                          : "准备下一局"}
                    </button>
                  </div>
                )}
              </section>
            )}
            {s.phase === "playing" && !s.game?.options.length && (
              <div className="turn-status" aria-live="polite">
                {title}
              </div>
            )}
            <GameControls
              s={s}
              enabled={canAct && !room.busy}
              send={room.send}
            />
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
              <span>左右理牌 · 松手出牌</span>
              <b data-testid="hand-count">{s.hand.length} 张</b>
            </>
          ) : (
            <>{s && <span>{title}</span>}</>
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
                disabled={!selected || !canAct || !!isHand}
                onClick={rotate}
              >
                <Icon name="rotate" />
                旋转
              </button>
            </>
          )}
          {s && (
            <button
              className="outline"
              aria-expanded={viewOpen}
              onClick={() => setViewOpen(!viewOpen)}
            >
              <Icon name="view" />
              视角
            </button>
          )}
        </div>
      </footer>
      {viewOpen && (
        <section className="view-panel" aria-label="视角设置">
          <label htmlFor="pitch">
            俯仰角 <b>{pitch}°</b>
          </label>
          <input
            id="pitch"
            type="range"
            min="25"
            max="80"
            value={pitch}
            onChange={(e) => {
              const value = Number(e.target.value);
              setPitch(value);
              localStorage.setItem("oujian.pitch", String(value));
            }}
          />
          <div>
            <span>低视角</span>
            <span>俯视</span>
          </div>
          <button
            className="text-button"
            onClick={() => {
              setPitch(33);
              localStorage.setItem("oujian.pitch", "33");
            }}
          >
            恢复默认
          </button>
        </section>
      )}
      {tray && s && (
        <section className="hand-tray" aria-label="手牌操作">
          <div className="tray-title">
            <span>选择一张牌，再用左右键调整顺序</span>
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
          {tile && isHand && (
            <div className="tile-adjust">
              <span data-testid="selection-position">
                位置 {tile.x.toFixed(1)}, {tile.z.toFixed(1)}
              </span>
              <button aria-label="向左移动" onClick={() => move(-0.94, 0)}>
                ←
              </button>
              <button aria-label="向右移动" onClick={() => move(0.94, 0)}>
                →
              </button>
              <button
                disabled={
                  !canAct ||
                  s.turnId !== s.myId ||
                  s.paused ||
                  (!!s.game && s.game.phase !== "turn")
                }
                onClick={() =>
                  room.send({
                    type: "discard",
                    tileId: tile.id,
                    x: 0,
                    z: 0,
                    angle: 0,
                  })
                }
              >
                打出
              </button>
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
