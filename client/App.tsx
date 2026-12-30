import {
  ActionFeed,
  GameControls,
  GameStatus,
} from "./components/GameControls";
import { useEffect, useRef, useState, lazy, Suspense } from "react";
import type { Showdown } from "./showdown";
import { useRoom } from "./useRoom";
import { Seat } from "./components/Seat";
import { RoomChat } from "./components/RoomChat";
import { Lobby } from "./components/Lobby";
import { Icon } from "./components/Icon";
import { views, type TableViewpoint } from "./views";
import { HandTray } from "./components/HandTray";
import { SoundButton, Volume } from "./components/Sound";
import { actionNames } from "./components/ClaimBar";
import type { ActionOption } from "../shared/game";
import { decisionKey, needsResponse, turnKey } from "./play-intent";
import { playCue, unlockSound } from "./sounds";
import { preload } from "react-dom";
import faces from "./art/faces.webp";
import resin from "./art/resin.webp";
import felt from "./art/baize.webp";
import interior from "./art/interior.webp";

const loadTable = () => import("./TableView");
const TableView = lazy(loadTable);
const AuditPanel = lazy(() => import("./components/AuditPanel"));
export default function App() {
  const room = useRoom();
  const s = room.snapshot;
  const [result, setResult] = useState<Showdown | null>(null);
  const [replay, setReplay] = useState(0);
  const won =
    s?.phase === "exhausted" &&
    s.audit?.status === "won" &&
    s.game?.settlement?.winner != null;
  const reveal = won && result?.roundId === s.roundId ? result : null;
  useEffect(() => {
    if (!won) {
      setResult(null);
      return;
    }
    if (reveal) return;
    let valid = true;
    // Load the replay engine only after settlement. Keep the original score
    // sheet usable if an older archive or an interrupted download fails.
    void import("./showdown")
      .then(({ showdown }) => {
        if (valid) setResult(showdown(s));
      })
      .catch(() => {});
    return () => {
      valid = false;
    };
  }, [s, won, reveal]);
  useEffect(() => {
    // Overlap the server handshake with downloading the table. Match
    // ImageLoader's CORS mode so each image is transferred only once.
    if (room.status !== "connecting") return;
    for (const url of [faces, resin, felt, interior])
      preload(url, {
        as: "image",
        crossOrigin: "anonymous",
        fetchPriority: url === faces || url === resin ? "high" : "auto",
      });
    void loadTable().catch(() => {
      // A failed connection may never mount the table.
    });
  }, [room.status]);
  const [selected, setSelected] = useState<string | null>(null),
    [viewOpen, setViewOpen] = useState(false),
    [immersive, setImmersive] = useState(false),
    [economy, setEconomy] = useState(
      () => localStorage.getItem("oujian.economy") === "1",
    ),
    [yaw, setYaw] = useState(() =>
      Math.min(
        9,
        Math.max(-9, Number(localStorage.getItem("oujian.yaw")) || 0),
      ),
    ),
    [pitch, setPitch] = useState(() => {
      const n = Number(localStorage.getItem("oujian.pitch") ?? 33);
      return Number.isFinite(n) ? Math.max(25, Math.min(80, n)) : 33;
    }),
    [zoom, setZoom] = useState(() =>
      Math.min(
        100,
        Math.max(75, Number(localStorage.getItem("oujian.zoom")) || 98),
      ),
    ),
    [audit, setAudit] = useState(false),
    [invite, setInvite] = useState(false),
    [copied, setCopied] = useState(false),
    [tray, setTray] = useState(false);
  const responding = needsResponse(s);
  const priority = turnKey(s);
  const decision = decisionKey(s);
  const lastPriority = useRef<string | null>(null);
  useEffect(() => {
    if (
      priority &&
      priority !== lastPriority.current &&
      room.status === "online" &&
      !s?.paused
    ) {
      if (responding) {
        playCue("rack");
        playCue("tap", 0, 122);
      } else if (s?.phase === "playing") playCue("tap");
      lastPriority.current = priority;
    }
    if (!priority) lastPriority.current = null;
  }, [priority, responding, room.status, s?.paused]);
  const [receipt, setReceipt] = useState<{ key: string; label: string } | null>(
    null,
  );
  const choose = (option: ActionOption) => {
    if (!s?.game || room.busy) return;
    const label = actionNames[option.type];
    room.send(
      {
        type: "choose",
        roundId: s.roundId,
        optionId: option.id,
        revision: s.game.revision,
      },
      (ok) => {
        if (ok && decision) setReceipt({ key: decision, label });
      },
    );
  };
  useEffect(() => {
    if (!decision) setReceipt(null);
  }, [decision]);
  useEffect(() => {
    if (!responding) return;
    setInvite(false);
    setAudit(false);
    setTray(false);
    setViewOpen(false);
  }, [priority, responding]);
  const me = s?.players.find((p) => p.id === s.myId);
  const tile =
    s?.hand.find((t) => t.id === selected) ??
    s?.publicTiles.find((t) => t.id === selected);
  const isHand = s?.hand.some((t) => t.id === selected);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const changed = () => setExpanded(!!document.fullscreenElement);
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.isComposing &&
        !e.defaultPrevented &&
        !(e.target as HTMLElement)?.matches?.("input:not([readonly]), textarea")
      ) {
        setTray(false);
        setViewOpen(false);
        setInvite(false);
        setAudit(false);
        setImmersive(false);
      }
    };
    document.addEventListener("fullscreenchange", changed);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    setSelected(null);
    setTray(false);
    setViewOpen(false);
    setAudit(false);
    setInvite(false);
    setImmersive(false);
  }, [s?.roundId, s?.roomId]);
  useEffect(() => {
    if (s?.phase !== "playing") setSelected(null);
    if (s?.phase !== "playing" || s.game?.phase === "response") {
      setTray(false);
      setViewOpen(false);
    }
  }, [s?.phase, s?.game?.phase]);
  const canAct = room.status === "online";
  const applyView = (view: TableViewpoint) => {
    setZoom(view.zoom);
    setPitch(view.pitch);
    setYaw(view.yaw);
    localStorage.setItem("oujian.zoom", String(view.zoom));
    localStorage.setItem("oujian.pitch", String(view.pitch));
    localStorage.setItem("oujian.yaw", String(view.yaw));
  };
  const rotate = () => {
    if (!tile || isHand) return;
    room.send({
      type: "movePublic",
      roundId: s?.roundId,
      tileId: tile.id,
      x: tile.x,
      z: tile.z,
      angle: tile.angle + Math.PI / 12,
    });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.repeat ||
        (e.target as HTMLElement)?.closest?.(
          'input,textarea,[contenteditable="true"]',
        ) ||
        !canAct ||
        responding ||
        viewOpen ||
        invite ||
        audit ||
        tray
      )
        return;
      if (e.key.toLowerCase() === "r") rotate();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    tile,
    isHand,
    tray,
    selected,
    canAct,
    responding,
    viewOpen,
    invite,
    audit,
  ]);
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
  let title: React.ReactNode = "",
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
    } else if (s.phase === "exhausted" && !s.game?.settlement) {
      title = s.game?.matchEnded
        ? "三圈结束，谢谢同桌"
        : s.game
          ? "本局已结算"
          : "这一手，慢慢收好";
      detail = s.game ? "核对账单，准备下一局" : "余牌 8 张 · 本次理牌体验结束";
    } else if (s.paused) {
      const waitingFor = s.game?.response
        ? s.players
            .filter((p) => !p.online)
            .map((p) => p.name)
            .join("、")
        : current?.name;
      title = (
        <>
          等<bdi title={waitingFor}>{waitingFor || "朋友"}</bdi>回来
        </>
      );
    } else if (s.game?.phase === "response") {
      title =
        receipt && receipt.key === decision && s.game.response?.answered
          ? `已选${receipt.label}，等其他家`
          : "等待吃碰杠胡响应";
    } else {
      title =
        s.turnId === s.myId ? (
          room.busy ? (
            "等待确认"
          ) : (
            "轮到你出牌"
          )
        ) : (
          <>
            <bdi title={current?.name}>{current?.name ?? "朋友"}</bdi>正在出牌
          </>
        );
    }
  }
  const mine =
    !!s &&
    s.phase === "playing" &&
    canAct &&
    !s.paused &&
    s.turnId === s.myId &&
    (!s.game || s.game.phase === "turn");
  const minimal =
    immersive &&
    s?.phase === "playing" &&
    !s.paused &&
    canAct &&
    !s.game?.options.length;
  return (
    <main className={`app-shell${minimal ? " immersive" : ""}`}>
      {s && (
        <header className="topbar">
          <div className="room-brand">
            <span className="brand-mark" aria-hidden>
              温州
              <br />
              麻将
            </span>
            <strong>瓯间</strong>
            <button
              className="room-label"
              aria-label="查看房间邀请"
              disabled={responding}
              onClick={() => setInvite(true)}
            >
              房间 <b data-testid="room-code">{s.code}</b>
              <i className={canAct ? "online" : ""} />
            </button>
          </div>
          {s.game ? (
            <GameStatus s={s} />
          ) : (
            <div className="match-status">
              {s.capacity} 人桌 · 余牌 {s.remaining}
            </div>
          )}
          <div className="header-actions">
            <SoundButton />
            <button
              title="邀请好友"
              aria-label="邀请好友"
              disabled={responding}
              onClick={() => setInvite(true)}
            >
              <Icon name="invite" size={25} />
            </button>
            {document.fullscreenEnabled && (
              <button
                title={expanded ? "退出全屏" : "全屏"}
                aria-label={expanded ? "退出全屏" : "全屏"}
                onClick={() => {
                  void (
                    document.fullscreenElement
                      ? document.exitFullscreen()
                      : document.documentElement.requestFullscreen()
                  ).catch(() => room.setError("浏览器暂不支持全屏"));
                }}
              >
                <Icon name="full" size={21} />
              </button>
            )}
            <button
              aria-label="离开桌面"
              title="离开桌面，保留座位"
              onClick={() => {
                room.reset();
                setSelected(null);
                setTray(false);
              }}
            >
              <Icon name="exit" size={24} />
            </button>
          </div>
        </header>
      )}
      <div
        onPointerDownCapture={
          viewOpen || tray
            ? (e) => {
                if (!(e.target instanceof HTMLCanvasElement)) return;
                setViewOpen(false);
                setTray(false);
                e.preventDefault();
                e.stopPropagation();
              }
            : undefined
        }
        className={`table-stage ${s ? "has-room" : ""}${reveal ? " showdown" : ""}`}
      >
        {s && (
          <>
            <Suspense fallback={<div className="loading-table">正在铺桌…</div>}>
              <TableView
                snapshot={s}
                reveal={reveal}
                replay={replay}
                active={canAct && s.phase === "playing"}
                covered={tray || viewOpen || audit || invite}
                pendingAction={room.busy}
                send={room.send}
                selected={selected}
                onSelect={setSelected}
                pitch={pitch}
                zoom={zoom}
                yaw={yaw}
                economy={economy}
              />
            </Suspense>
            {immersive && s.phase === "playing" && (
              <button
                className="show-interface"
                aria-label="显示操作栏"
                title="显示操作栏 (Esc)"
                onClick={() => setImmersive(false)}
              >
                <Icon name="view" size={21} />
              </button>
            )}
            {minimal &&
              (mine ||
                (decision &&
                  receipt?.key === decision &&
                  s.game?.response?.answered)) && (
                <div role="status" className="immersive-turn">
                  {title}
                </div>
              )}
            {!reveal && (
              <>
                <div className="opponents">
                  {[1, 2, 3].map((relative) => {
                    const seat = ((me?.seat ?? 0) + relative) % 4;
                    return seat < s.capacity ? (
                      <Seat key={seat} s={s} seat={seat} relative={relative} />
                    ) : null;
                  })}
                </div>
                <ActionFeed s={s} />
              </>
            )}
            {s.phase !== "playing" && !s.game?.settlement && (
              <section className="table-prompt" aria-live="polite">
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
              </section>
            )}
            {s.game?.settlement && (
              <GameControls
                key={s.roundId}
                s={s}
                reveal={reveal}
                enabled={false}
              />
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
            onEnter={(...args) => {
              unlockSound();
              room.enter(...args);
            }}
            connecting={room.status === "connecting"}
            name={room.savedName}
            recentCode={room.recentCode}
            onResume={room.resumeRecent}
          />
        )}
      </div>
      {s && (
        <footer
          className={`bottom-bar ${s.game?.options.length && s.phase === "playing" ? "choosing" : ""}${responding ? " responding" : ""}`}
        >
          <div className="me">
            <Seat s={s} seat={me?.seat ?? 0} relative={0} />
            {s.phase === "playing" && (
              <b data-testid="hand-count">{s.hand.length} 张</b>
            )}
          </div>
          {s.phase === "exhausted" ? (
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
          ) : s.phase === "playing" && s.game?.options.length ? (
            <GameControls
              key={priority}
              s={s}
              submitting={room.busy}
              enabled={canAct && !room.busy}
              choose={choose}
            />
          ) : (
            <div
              className={`turn-status ${mine ? "mine" : ""}`}
              aria-live="polite"
            >
              {s.phase === "playing" && <strong>{title}</strong>}
            </div>
          )}
          <div className="bottom-actions">
            {s.phase === "playing" && (
              <button
                aria-label="展开手牌操作"
                aria-expanded={tray}
                onClick={() => {
                  setTray(!tray);
                  setViewOpen(false);
                }}
              >
                <Icon name="tiles" />
                <span>手牌</span>
              </button>
            )}
            {reveal ? (
              <button
                className="replay-push"
                aria-label="重播推牌"
                onClick={() => setReplay((n) => n + 1)}
              >
                <Icon name="rotate" /> <span>重播推牌</span>
              </button>
            ) : (
              <button
                aria-label="视角"
                aria-expanded={viewOpen}
                onClick={() => {
                  setViewOpen(!viewOpen);
                  setTray(false);
                }}
              >
                <Icon name="view" />
                <span>视角</span>
              </button>
            )}
            <button aria-label="牌墙校验" onClick={() => setAudit(true)}>
              <Icon name="shield" />
              <span>校验</span>
            </button>
            {s.phase === "playing" && (
              <button
                title="旋转所选弃牌 (R)"
                aria-label="旋转"
                disabled={!tile || !canAct || !!isHand}
                onClick={rotate}
              >
                <Icon name="rotate" size={23} />
              </button>
            )}
            <RoomChat
              key={s.roomId}
              roomId={s.roomId}
              playerId={s.myId}
              token={room.chatToken}
              priority={priority}
              locked={responding}
              onOpen={() => {
                setTray(false);
                setViewOpen(false);
              }}
            />
          </div>
        </footer>
      )}
      {viewOpen && !responding && (
        <section className="view-panel" aria-label="视角设置">
          <div className="table-presets" role="group" aria-label="快捷视角">
            {views.map((view) => (
              <button
                key={view.name}
                type="button"
                aria-pressed={
                  pitch === view.pitch && zoom === view.zoom && yaw === view.yaw
                }
                onClick={() => applyView(view)}
              >
                {view.name}
              </button>
            ))}
          </div>
          <label htmlFor="zoom">
            牌桌缩放 <b>{zoom}%</b>
          </label>
          <input
            id="zoom"
            type="range"
            min="75"
            max="100"
            value={zoom}
            onChange={(e) => {
              setZoom(+e.target.value);
              localStorage.setItem("oujian.zoom", e.target.value);
            }}
          />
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
          <label htmlFor="yaw">
            水平转角 <b>{yaw}°</b>
          </label>
          <input
            id="yaw"
            type="range"
            min="-9"
            max="9"
            step=".5"
            value={yaw}
            onChange={(e) => {
              setYaw(+e.target.value);
              localStorage.setItem("oujian.yaw", e.target.value);
            }}
          />
          <Volume />
          <button
            className="energy-option"
            role="switch"
            aria-checked={economy}
            title="降低分辨率，限制非拖动动画帧率，开房页使用静态背景"
            onClick={() => {
              localStorage.setItem("oujian.economy", economy ? "0" : "1");
              setEconomy(!economy);
            }}
          >
            省电模式
            <i aria-hidden="true" />
          </button>
          {s?.phase === "playing" && (
            <button
              className="outline scene-mode"
              onClick={() => {
                setImmersive(!immersive);
                setViewOpen(false);
              }}
            >
              {immersive ? "显示操作栏" : "沉浸牌桌"}
            </button>
          )}
          <button className="text-button" onClick={() => applyView(views[1])}>
            恢复默认
          </button>
        </section>
      )}
      {s?.phase === "playing" && (
        <HandTray
          key={s.roundId}
          visible={tray && !responding && !audit && !invite && !minimal}
          s={s}
          enabled={canAct && !room.busy}
          selected={selected}
          select={setSelected}
          close={() => setTray(false)}
          send={room.send}
        />
      )}
      {audit && s && !responding && (
        <Suspense
          fallback={<div className="modal-backdrop">正在载入校验…</div>}
        >
          <AuditPanel snapshot={s} onClose={() => setAudit(false)} />
        </Suspense>
      )}
      {invite && s && !responding && (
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
