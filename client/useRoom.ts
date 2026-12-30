import { observeReceipt } from "../shared/receipts";
import { discardTurn } from "./play-intent";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Auth,
  Command,
  ServerMessage,
  Snapshot,
} from "../shared/protocol";
export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
const storageKey = "oujian.session.v1";
const registryKey = "oujian.seats.v1";
function readRegistry(): Record<string, Saved> {
  try {
    return JSON.parse(localStorage.getItem(registryKey) || "{}");
  } catch {
    return {};
  }
}
type Saved = { token: string; name: string; code?: string; intent?: Auth };
function readSaved(): Saved | null {
  try {
    const current: Saved | null = JSON.parse(
      localStorage.getItem(storageKey) || "null",
    );
    const invited = new URLSearchParams(location.search).get("room");
    return invited &&
      invited !==
        (current?.code ??
          (current?.intent?.type === "join" ? current.intent.code : undefined))
      ? (readRegistry()[invited] ?? null)
      : current;
  } catch {
    return null;
  }
}
export function useRoom() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [status, setStatus] = useState<
      "idle" | "connecting" | "online" | "reconnecting" | "replaced" | "expired"
    >("idle"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [recentCode, setRecentCode] = useState("");
  const latest = useRef<Snapshot | null>(null);
  const results = useRef(new Map<string, (ok: boolean) => void>());
  const [initialSeat] = useState(readSaved);
  const socket = useRef<WebSocket | null>(null),
    saved = useRef<Saved | null>(initialSeat),
    auth = useRef<Auth | null>(null),
    pending = useRef(new Map<string, Command>()),
    attempt = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    alive = useRef(true),
    connectRef = useRef(() => {}),
    acked = useRef(new Set<string>());
  const save = () => {
    if (saved.current) {
      localStorage.setItem(storageKey, JSON.stringify(saved.current));
      if (saved.current.code) {
        const registry = readRegistry();
        registry[saved.current.code] = { ...saved.current };
        localStorage.setItem(registryKey, JSON.stringify(registry));
      }
    } else localStorage.removeItem(storageKey);
  };
  const send = useCallback(
    (
      command: Omit<Command, "requestId"> | Record<string, unknown>,
      onResult?: (ok: boolean) => void,
    ) => {
      if (socket.current?.readyState !== WebSocket.OPEN || !auth.current) {
        onResult?.(false);
        setError("连接正在恢复，请稍候");
        return;
      }
      const state = latest.current;
      // A snapshot can arrive after the input event but before React's
      // next render. Never stamp an old intent with a newer turn/revision.
      const guarded = command as Record<string, unknown>;
      if ("roundId" in guarded && guarded.roundId !== state?.roundId) {
        onResult?.(false);
        return;
      }
      if (
        (command.type === "discard" || command.type === "choose") &&
        (!state ||
          [...pending.current.values()].some(
            (c) => c.type === "choose" || c.type === "discard",
          ) ||
          (command.type === "discard"
            ? discardTurn(state, false) === null ||
              guarded.turnIndex !== state.turnIndex
            : !state.game ||
              state.paused ||
              guarded.revision !== state.game.revision ||
              !state.game.options.some((o) => o.id === guarded.optionId)))
      ) {
        onResult?.(false);
        return;
      }
      const c = {
        ...command,
        requestId: randomId(),
        roundId: state?.roundId ?? null,
      } as Command;
      if (onResult) results.current.set(c.requestId, onResult);
      pending.current.set(c.requestId, c);
      socket.current.send(JSON.stringify(c));
      if (!["moveHand", "movePublic", "ackCommit"].includes(c.type))
        setBusy(true);
    },
    [],
  );
  const connect = useCallback(() => {
    if (!alive.current || !auth.current) return;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (socket.current) {
      socket.current.onclose = null;
      socket.current.close();
    }
    setStatus(attempt.current ? "reconnecting" : "connecting");
    acked.current.clear();
    const ws = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
    );
    socket.current = ws;
    ws.onopen = () => {
      if (socket.current === ws && auth.current)
        ws.send(JSON.stringify(auth.current));
    };
    ws.onmessage = (e) => {
      if (socket.current !== ws) return;
      const message = JSON.parse(e.data) as ServerMessage;
      if (message.type === "session") {
        attempt.current = 0;
        setStatus("online");
        setError("");
        if (saved.current) {
          saved.current.code = message.code;
          delete saved.current.intent;
          save();
          auth.current = {
            type: "resume",
            requestId: randomId(),
            token: saved.current.token,
          };
        }
        const u = new URL(location.href);
        u.searchParams.set("room", message.code);
        history.replaceState(null, "", u);
        for (const [id, c] of pending.current) {
          if (["moveHand", "movePublic"].includes(c.type))
            pending.current.delete(id);
          else ws.send(JSON.stringify(c));
        }
      } else if (message.type === "snapshot") {
        const s = message.snapshot;
        if (
          latest.current?.roomId === s.roomId &&
          latest.current.version > s.version
        )
          return;
        latest.current = s;
        setSnapshot((previous) =>
          !previous ||
          previous.roomId !== s.roomId ||
          s.version >= previous.version
            ? s
            : previous,
        );
        if (s.commitment && s.roundId) {
          try {
            const key = `oujian.receipt.${s.roundId}`;
            const savedReceipt = localStorage.getItem(key);
            const previous = JSON.parse(savedReceipt || "null");
            if (previous || s.phase === "committed") {
              const updated = JSON.stringify(observeReceipt(previous, s));
              if (savedReceipt !== updated) localStorage.setItem(key, updated);
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : "无法保存牌墙承诺");
            auth.current = null;
            setStatus("idle");
            ws.close();
            return;
          }
          if (!acked.current.has(s.roundId) && s.phase === "committed") {
            acked.current.add(s.roundId);
            ws.send(
              JSON.stringify({
                type: "ackCommit",
                requestId: randomId(),
                commitment: s.commitment,
                roundId: s.roundId,
              }),
            );
          }
        }
      } else if (message.type === "ack") {
        results.current.get(message.requestId)?.(true);
        results.current.delete(message.requestId);
        pending.current.delete(message.requestId);
        setBusy(
          [...pending.current.values()].some(
            (c) => !["moveHand", "movePublic", "ackCommit"].includes(c.type),
          ),
        );
      } else if (message.type === "error") {
        setError(message.message);
        if (message.requestId) {
          pending.current.delete(message.requestId);
          results.current.get(message.requestId)?.(false);
          results.current.delete(message.requestId);
        }
        setBusy(false);
        if (message.code === "RESUME_REJECTED") {
          const old = saved.current;
          if (old?.code) {
            localStorage.setItem(
              `oujian.archived-seat.${old.code}`,
              JSON.stringify(old),
            );
            const registry = readRegistry();
            if (registry[old.code]?.token === old.token)
              delete registry[old.code];
            localStorage.setItem(registryKey, JSON.stringify(registry));
          }
          saved.current = null;
          save();
          pending.current.clear();
        }
        if (message.fatal) {
          auth.current = null;
          ws.close();
          setStatus("idle");
          setSnapshot(null);
        }
      } else if (message.type === "expired") {
        setStatus("expired");
        auth.current = null;
        ws.close();
        setError("所有人离线已超过一小时，房间已解散");
      }
    };
    ws.onclose = (e) => {
      if (!alive.current || socket.current !== ws) return;
      results.current.forEach((done) => done(false));
      results.current.clear();
      if (e.code === 4001) {
        auth.current = null;
        pending.current.clear();
        setBusy(false);
        if (timer.current) {
          clearTimeout(timer.current);
          timer.current = null;
        }
        setStatus("replaced");
        setError("这个座位已在另一个页面打开");
        return;
      }
      if (!auth.current) return;
      setStatus("reconnecting");
      attempt.current++;
      timer.current = setTimeout(
        () => connectRef.current(),
        Math.min(5000, 500 * 2 ** Math.min(attempt.current, 4)),
      );
    };
    ws.onerror = () => {
      if (socket.current !== ws) return;
      setError("暂时连接不上牌桌，正在尝试恢复");
    };
  }, []);
  connectRef.current = connect;
  useEffect(() => {
    alive.current = true;
    if (saved.current) {
      auth.current = saved.current.code
        ? { type: "resume", requestId: randomId(), token: saved.current.token }
        : (saved.current.intent ?? null);
      if (auth.current) connect();
    }
    const online = () => {
      if (auth.current && socket.current?.readyState !== WebSocket.OPEN)
        connect();
    };
    window.addEventListener("online", online);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      if (socket.current) {
        socket.current.onclose = null;
        socket.current.close();
      }
      window.removeEventListener("online", online);
    };
  }, [connect]);
  const enter = (name: string, capacity: 3 | 4, code?: string) => {
    setError("");
    pending.current.clear();
    setSnapshot(null);
    latest.current = null;
    const known = code ? readRegistry()[code] : undefined;
    const token = known?.token ?? randomId() + randomId();
    const intent: Auth = known
      ? { type: "resume", requestId: randomId(), token }
      : code
        ? { type: "join", requestId: randomId(), token, name, code }
        : {
            type: "create",
            requestId: randomId(),
            token,
            name,
            capacity,
            mode: "wenzhou",
          };
    saved.current = known ? { ...known, intent } : { name, token, intent };
    save();
    auth.current = intent;
    attempt.current = 0;
    connect();
  };
  const reset = () => {
    auth.current = null;
    latest.current = null;
    results.current.forEach((done) => done(false));
    results.current.clear();
    pending.current.clear();
    if (timer.current) clearTimeout(timer.current);
    if (socket.current) {
      socket.current.onclose = null;
      socket.current.close();
      socket.current = null;
    }
    setRecentCode(saved.current?.code ?? "");
    saved.current = null;
    save();
    setBusy(false);
    setSnapshot(null);
    setStatus("idle");
    setError("");
    history.replaceState(null, "", location.pathname);
  };
  const reconnect = () => {
    if (saved.current) {
      auth.current = {
        type: "resume",
        requestId: randomId(),
        token: saved.current.token,
      };
      connect();
    }
  };
  return {
    snapshot,
    status,
    error,
    setError,
    busy,
    send,
    enter,
    reset,
    reconnect,
    recentCode,
    resumeRecent: () => {
      const known = readRegistry()[recentCode];
      if (known) enter(known.name, 3, recentCode);
    },
    savedName: saved.current?.name ?? "",
    chatToken: status === "online" ? saved.current?.token : undefined,
  };
}
