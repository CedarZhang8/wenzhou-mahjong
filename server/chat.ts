import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { chatLimit, chatText, type ChatEvent } from "../shared/chat.js";

type Seat = { id: string; name: string; hash: string; connection: string };
// The separate live chat process only needs the current seat leases.
// No hands, game actions or chat messages are copied into chat storage.
export function roster(db: DatabaseSync) {
  const read = db.prepare(
    "SELECT p.value->>'id' AS id, p.value->>'name' AS name, p.value->>'tokenHash' AS hash, p.value->>'connection' AS connection " +
      "FROM rooms r, json_each(r.data,'$.players') p WHERE r.id=? AND p.value->>'connection' IS NOT NULL AND p.value->>'leaseUntil'>?",
  );
  return (roomId: string) => read.all(roomId, Date.now()) as Seat[];
}
const login = z
  .object({ roomId: z.uuid(), token: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
const message = z
  .object({
    text: z.string().max(chatLimit).transform(chatText).pipe(z.string().min(1)),
  })
  .strict();
type Peer = {
  socket: WebSocket;
  roomId: string;
  connection: string;
  playerId: string;
  last: number;
};
function send(socket: WebSocket, event: ChatEvent) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 65536) return socket.terminate();
  socket.send(JSON.stringify(event));
}

export function createChat(seats: ReturnType<typeof roster>) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  const online = new Map<string, Peer>();
  const alive = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, 20000);
  heartbeat.unref();
  function connect(socket: WebSocket) {
    let peer: Peer | undefined;
    const deadline = setTimeout(() => socket.close(4003), 8000);
    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      clearTimeout(deadline);
      if (peer && online.get(peer.playerId) === peer)
        online.delete(peer.playerId);
    });
    socket.on("message", (data, binary) => {
      if (binary || socket.readyState !== WebSocket.OPEN)
        return socket.close(1003);
      try {
        const input: unknown = JSON.parse(data.toString());
        if (!peer) {
          const auth = login.safeParse(input);
          if (!auth.success) return socket.close(4003);
          const { roomId, token } = auth.data;
          const hash = createHash("sha256").update(token).digest("hex");
          const seat = seats(roomId).find((s) => s.hash === hash);
          if (!seat) return socket.close(4003);
          clearTimeout(deadline);
          const prev = online.get(seat.id);
          prev?.socket.close(4001);
          peer = {
            socket,
            roomId,
            connection: seat.connection,
            playerId: seat.id,
            last: prev?.last ?? 0,
          };
          online.set(seat.id, peer);
          send(socket, { type: "ready" });
          return;
        }
        const item = message.safeParse(input);
        if (!item.success)
          return send(socket, {
            type: "error",
            message: "请发送 1 到 48 个字",
          });
        if (Date.now() - peer.last < 1100)
          return send(socket, {
            type: "error",
            message: "慢一点发，大家才看得清",
          });
        peer.last = Date.now();
        const members = seats(peer.roomId);
        const sender = members.find((s) => s.connection === peer!.connection);
        if (!sender || online.get(sender.id) !== peer)
          return socket.close(4001);
        const line: ChatEvent = {
          type: "line",
          id: randomUUID(),
          name: sender.name,
          playerId: sender.id,
          text: item.data.text,
        };
        for (const seat of members) {
          const recipient = online.get(seat.id);
          if (
            recipient?.connection === seat.connection &&
            recipient.roomId === peer.roomId
          )
            send(recipient.socket, line);
        }
      } catch {
        socket.close(1008);
      }
    });
  }
  return {
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      if (
        req.url !== "/ws/chat" ||
        wss.clients.size >= 1000 ||
        (req.headers.origin &&
          ![
            "https://" + req.headers.host,
            "http://" + req.headers.host,
          ].includes(req.headers.origin))
      ) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      wss.handleUpgrade(req, socket, head, connect);
    },
    close() {
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}
