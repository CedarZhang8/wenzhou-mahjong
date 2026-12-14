import { createServer } from "node:http";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { resolve, extname, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { ZodError } from "zod";
import { Store } from "./store.js";
import { createChat } from "./chat.js";
import { RoomService, type Session } from "./rooms.js";
import {
  authSchema,
  commandSchema,
  type ServerMessage,
} from "../shared/protocol.js";
type Peer = {
  id: string;
  socket: WebSocket;
  session: Session | null;
  alive: boolean;
  tokens: number;
  last: number;
};
export async function createApp(options: {
  dbPath: string;
  port: number;
  host?: string;
  staticDir?: string;
}) {
  const store = new Store(options.dbPath),
    service = new RoomService(store),
    peers = new Map<string, Peer>();
  const staticDir = resolve(options.staticDir ?? "dist/client");
  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://local");
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (url.pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, version: "0.4.8" }));
      return;
    }
    if (url.pathname.startsWith("/api/audit/")) {
      try {
        const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
        const audit = service.audit(url.pathname.slice(11), token);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(audit));
      } catch {
        res.writeHead(404);
        res.end("校验记录不可用");
      }
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    try {
      const pathname = decodeURIComponent(url.pathname);
      let path = resolve(staticDir, "." + pathname);
      if (path !== staticDir && !path.startsWith(staticDir + sep)) {
        res.writeHead(403);
        res.end();
        return;
      }
      let size: number | undefined;
      try {
        const info = await stat(path);
        if (!info.isFile()) path = resolve(staticDir, "index.html");
        else size = info.size;
      } catch {
        if (extname(path)) {
          res.writeHead(404);
          res.end();
          return;
        }
        path = resolve(staticDir, "index.html");
      }
      size ??= (await stat(path)).size;
      const types: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
        ".ico": "image/x-icon",
        ".json": "application/json",
        ".woff2": "font/woff2",
      };
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'",
      );
      if (/^\/assets\/[\w.-]+-[\w-]{8,}\.\w+$/.test(pathname))
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      else if (/^\/tiles\/\w+\.svg$/.test(pathname))
        res.setHeader("Cache-Control", "public, max-age=86400");
      let start = 0,
        end = size - 1,
        status = 200;
      const extension = extname(path);
      if (extension === ".mp4") {
        res.setHeader("Accept-Ranges", "bytes");
        // Safari probes small byte ranges before starting inline playback.
        const range =
          req.method === "GET" &&
          req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
        if (range && (range[1] || range[2])) {
          if (range[1]) {
            start = Number(range[1]);
            if (range[2]) end = Math.min(end, Number(range[2]));
          } else start = Math.max(0, size - Number(range[2]));
          if (start > end) {
            res.writeHead(416, { "Content-Range": "bytes */" + size });
            res.end();
            return;
          }
          status = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
        }
      }
      res.writeHead(status, {
        "Content-Type": types[extension] ?? "application/octet-stream",
        "Content-Length": end - start + 1,
      });
      if (req.method === "HEAD" || !size) res.end();
      else await pipeline(createReadStream(path, { start, end }), res);
    } catch {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(404);
      res.end("请先运行 npm run build，或使用 npm run dev 启动开发环境。");
    }
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8192,
    perMessageDeflate: false,
  });
  const chat = createChat(store.chatSeats);
  server.on("upgrade", (req, socket, head) => {
    if (req.url === "/ws/chat") return chat.upgrade(req, socket, head);
    if (req.url !== "/ws") {
      socket.destroy();
      return;
    }
    const origin = req.headers.origin;
    try {
      if (origin && new URL(origin).host !== req.headers.host) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
    } catch {
      socket.destroy();
      return;
    }
    if (peers.size >= 1000) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) =>
      wss.emit("connection", ws, req),
    );
  });
  const send = (p: Peer, m: ServerMessage) => {
    if (p.socket.readyState === WebSocket.OPEN) {
      if (p.socket.bufferedAmount > 1024 * 1024) {
        p.socket.close(1013, "客户端接收缓慢");
        return;
      }
      p.socket.send(JSON.stringify(m));
    }
  };
  service.onChange = (roomId, onlyPlayer) => {
    for (const peer of peers.values())
      if (
        peer.session?.roomId === roomId &&
        (!onlyPlayer || peer.session.playerId === onlyPlayer) &&
        service.active(peer.session, peer.id)
      )
        send(peer, { type: "snapshot", snapshot: service.view(peer.session) });
  };
  service.onExpired = (roomId) => {
    for (const p of peers.values())
      if (p.session?.roomId === roomId) {
        send(p, { type: "expired" });
        p.socket.close(4004, "房间已解散");
      }
  };
  wss.on("connection", (socket: WebSocket) => {
    const p: Peer = {
      id: randomUUID(),
      socket,
      session: null,
      alive: true,
      tokens: 100,
      last: Date.now(),
    };
    peers.set(p.id, p);
    socket.on("pong", () => {
      p.alive = true;
      if (p.session) service.heartbeat(p.session, p.id);
    });
    socket.on("error", () => {});
    socket.on("message", (data, isBinary) => {
      let requestId: string | undefined;
      try {
        const now = Date.now();
        p.tokens = Math.min(100, p.tokens + (now - p.last) * 0.06);
        p.last = now;
        if (--p.tokens < 0) {
          socket.close(1008, "操作过于频繁");
          return;
        }
        if (isBinary) throw Error("只接受文本消息");
        const input = JSON.parse(data.toString());
        requestId =
          typeof input.requestId === "string" ? input.requestId : undefined;
        if (!p.session) {
          const a = authSchema.parse(input);
          const s =
            a.type === "create"
              ? service.create(a.name, a.capacity, a.token, a.mode)
              : a.type === "join"
                ? service.join(a.code, a.name, a.token)
                : service.resume(a.token);
          p.session = s;
          const old = service.attach(s, p.id);
          if (old && old !== p.id)
            peers.get(old)?.socket.close(4001, "已在另一页面恢复此座位");
          send(p, {
            type: "session",
            code: service.view(s).code,
            playerId: s.playerId,
          });
          send(p, { type: "snapshot", snapshot: service.view(s) });
        } else {
          if (!service.active(p.session, p.id)) throw Error("此连接已被替换");
          service.command(p.session, commandSchema.parse(input));
        }
        if (requestId) send(p, { type: "ack", requestId });
      } catch (e) {
        const message =
          e instanceof ZodError
            ? "操作参数无效"
            : e instanceof SyntaxError
              ? "消息格式无效"
              : e instanceof Error
                ? e.message
                : "操作失败";
        send(p, {
          type: "error",
          message,
          requestId,
          fatal: !p.session,
          code:
            e instanceof Error && "code" in e && e.code === "RESUME_REJECTED"
              ? "RESUME_REJECTED"
              : undefined,
        });
      }
    });
    socket.on("close", () => {
      peers.delete(p.id);
      if (p.session) service.detach(p.session, p.id);
    });
  });
  const heartbeat = setInterval(() => {
    for (const p of peers.values()) {
      if (!p.alive) {
        p.socket.terminate();
        continue;
      }
      p.alive = false;
      p.socket.ping();
    }
    service.tick();
  }, 15000);
  heartbeat.unref();
  const cleanup = setInterval(() => service.tick(), 1000);
  cleanup.unref();
  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host ?? "0.0.0.0", done);
  });
  const address = server.address();
  const port =
    typeof address === "object" && address ? address.port : options.port;
  return {
    server,
    service,
    port,
    async close() {
      chat.close();
      clearInterval(heartbeat);
      clearInterval(cleanup);
      for (const p of peers.values()) {
        if (p.session) service.detach(p.session, p.id);
        p.session = null;
        p.socket.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
