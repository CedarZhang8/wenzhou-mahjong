import { createApp } from "./app.js";
const app = await createApp({
  dbPath: process.env.DATABASE_PATH ?? "data/mahjong.db",
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? "0.0.0.0",
});
console.log(`瓯间服务已启动 http://localhost:${app.port}`);
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await app.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
