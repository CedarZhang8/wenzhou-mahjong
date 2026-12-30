import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createChat, roster } from "./chat.js";

// Hot deployment alongside game servers that predate /ws/chat.
const db = new DatabaseSync(process.env.DATABASE_PATH ?? "data/mahjong.db", {
  readOnly: true,
});
const chat = createChat(roster(db));
const server = createServer((req, res) => {
  res.writeHead(req.url === "/health" ? 200 : 404);
  res.end();
});
server.on("upgrade", chat.upgrade);
server.listen(Number(process.env.CHAT_PORT ?? 8788), "127.0.0.1");
function stop() {
  chat.close();
  server.close(() => db.close());
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
