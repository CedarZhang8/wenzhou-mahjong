import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  chatLimit,
  chatText,
  type ChatEvent,
  type ChatLine,
} from "../../shared/chat";
import { Icon } from "./Icon";

const phrases = [
  "这手打得漂亮！",
  "这张牌要等全村签字吗？",
  "我听牌了，听你们打牌",
  "我这副牌有自己的群，没拉我",
  "等你这张牌，茶都凉了",
  "轮到你啦，快出牌！",
  "财神今天住你家吧？",
  "我打出去的牌已经胡了",
  "你摸的是牌，还是我的脉？",
  "这张都能猜到，高手！",
  "你先打，我去瓯江游个来回",
  "别催，脑子在跟手牌和解",
  "申请把上家调成下家",
  "刚刚那张能撤回吗？",
  "牌运已欠费，请及时自摸",
  "等一下，我理理牌",
  "这牌胡得我心服口服！",
  "打完这局再来一局？",
];

// Each track advances independently. Busy tables keep only a short queue.
function enqueue(tracks: ChatLine[][], line: ChatLine) {
  const shortest = Math.min(...tracks.map((t) => t.length));
  const lane = tracks.findIndex((t) => t.length === shortest);
  return tracks.map((t, i) =>
    i !== lane ? t : shortest < 3 ? [...t, line] : [t[0], t[1], line],
  );
}
function Bubble({
  line,
  mine,
  finish,
}: {
  line: ChatLine;
  mine: boolean;
  finish: () => void;
}) {
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const duration = 5200 + line.text.length * 64;
  useEffect(() => {
    const timer = window.setTimeout(() => finishRef.current(), duration);
    return () => window.clearTimeout(timer);
  }, [duration]);
  return (
    <div
      className={mine ? "chat-bubble own" : "chat-bubble"}
      style={{ animationDuration: duration + "ms" }}
    >
      <b>{line.name}</b>
      <bdi>{line.text}</bdi>
    </div>
  );
}

export function RoomChat({
  roomId,
  playerId,
  token,
  onOpen,
  priority,
  locked,
}: {
  roomId: string;
  playerId: string;
  token?: string;
  onOpen: () => void;
  priority: string | null;
  locked: boolean;
}) {
  const socket = useRef<WebSocket | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [tracks, setTracks] = useState<ChatLine[][]>([[], [], [], []]);
  const pending = useRef<string | null>(null);
  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  const tap = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!priority && !locked) return;
    swipe.current = null;
    tap.current = null;
    setOpen(false);
    // Keep the text and the existing room socket. Only dismiss the
    // virtual keyboard and phrase sheet when play needs attention.
    root.current?.querySelector("input")?.blur();
  }, [priority, locked]);
  useEffect(() => {
    if (!token) return;
    let disposed = false,
      retry = 0,
      attempt = 0;
    const connect = () => {
      const ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws/chat",
      );
      socket.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ roomId, token }));
      ws.onmessage = (e) => {
        if (disposed) return;
        const msg = JSON.parse(e.data) as ChatEvent;
        if (msg.type === "ready") {
          attempt = 0;
          setReady(true);
          return;
        }
        if (msg.type === "error") {
          pending.current = null;
          setNotice(msg.message);
          return;
        }
        if (msg.type !== "line") return;
        if (msg.playerId === playerId) {
          const sent = pending.current;
          if (sent !== null) setText((t) => (t === sent ? "" : t));
          pending.current = null;
          setNotice("");
        }
        setTracks((t) => enqueue(t, msg));
      };
      ws.onclose = (e) => {
        if (disposed) return;
        setReady(false);
        pending.current = null;
        if (e.code !== 4001)
          retry = window.setTimeout(
            connect,
            Math.min(10000, 750 * 2 ** attempt++),
          );
      };
    };
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socket.current?.close();
      socket.current = null;
      pending.current = null;
      setReady(false);
    };
  }, [token, roomId, playerId]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(""), 2200);
    return () => window.clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (root.current?.contains(e.target as Node)) return;
      setOpen(false);
      if (e.target instanceof HTMLCanvasElement) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) setOpen(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  function send(phrase?: string) {
    if (locked) return;
    const value = chatText(phrase ?? text);
    if (!value || pending.current !== null) return;
    if (!ready || socket.current?.readyState !== WebSocket.OPEN) {
      setNotice("聊天连接中，请稍候");
      return;
    }
    pending.current = phrase ? "" : text;
    socket.current.send(JSON.stringify({ text: value }));
    setOpen(false);
  }
  function show() {
    if (locked) return;
    onOpen();
    setOpen(true);
  }
  return (
    <div className="room-chat" ref={root}>
      <div className="barrage" role="log" aria-label="同桌弹幕">
        {tracks.map(([line], index) => (
          <div key={index} className="chat-track">
            {line && (
              <Bubble
                key={line.id}
                line={line}
                mine={line.playerId === playerId}
                finish={() =>
                  setTracks((t) =>
                    t.map((q, i) => (i === index ? q.slice(1) : q)),
                  )
                }
              />
            )}
          </div>
        ))}
      </div>
      {open && !locked && (
        <section className="quick-panel" aria-label="快捷消息">
          {phrases.map((p) => (
            <button
              className="quick-phrase"
              key={p}
              onPointerDown={(e) => {
                if (e.pointerType === "touch")
                  tap.current = { x: e.clientX, y: e.clientY };
              }}
              onPointerCancel={() => {
                tap.current = null;
              }}
              onPointerUp={(e) => {
                // Browsers may suppress the compatibility click after a swipe.
                const start = tap.current;
                tap.current = null;
                if (
                  e.pointerType === "touch" &&
                  start &&
                  Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10
                )
                  send(p);
              }}
              onClick={(e) => {
                if ((e.nativeEvent as PointerEvent).pointerType !== "touch")
                  send(p);
              }}
            >
              {p}
            </button>
          ))}
        </section>
      )}
      {notice && (
        <div className="chat-hint" role="status">
          {notice}
        </div>
      )}
      <button
        className="quick-toggle"
        aria-label="快捷消息"
        title="上拉或点击查看快捷消息"
        disabled={locked}
        aria-expanded={open}
        onPointerDown={(e) => {
          swiped.current = false;
          swipe.current = e.clientY;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (swipe.current !== null && swipe.current - e.clientY > 18) {
            swiped.current = true;
            swipe.current = null;
            show();
          }
        }}
        onLostPointerCapture={() => {
          swipe.current = null;
        }}
        onClick={(e) => {
          if (!swiped.current || e.detail === 0) open ? setOpen(false) : show();
          swiped.current = false;
        }}
      >
        <Icon name="up" size={17} />
      </button>
      <input
        aria-label="给同桌发消息"
        autoComplete="off"
        maxLength={chatLimit}
        placeholder={ready ? "发弹幕…" : "连接中…"}
        disabled={locked}
        enterKeyHint="send"
        value={text}
        onFocus={() => {
          onOpen();
          setOpen(false);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            send();
          }
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
      <button
        className="chat-send"
        aria-label="发送弹幕"
        onClick={() => send()}
        disabled={locked || !ready || !chatText(text)}
      >
        <Icon name="send" size={18} />
      </button>
    </div>
  );
}
