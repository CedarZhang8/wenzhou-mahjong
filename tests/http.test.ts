import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { createApp } from "../server/app.js";
test("malformed HTTP target returns 400 and the service continues serving", async () => {
  const app = await createApp({
    dbPath: ":memory:",
    port: 0,
    host: "127.0.0.1",
  });
  try {
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(app.port, "127.0.0.1");
      let data = "";
      socket.setTimeout(2000, () => socket.destroy(Error("timeout")));
      socket.on("error", reject);
      socket.on("data", (chunk) => (data += chunk.toString()));
      socket.on("end", () => resolve(data));
      socket.on("connect", () =>
        socket.write(
          "GET //% HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n",
        ),
      );
    });
    assert.match(reply, /400 Bad Request/);
    assert.equal(
      (await fetch(`http://127.0.0.1:${app.port}/api/health`)).status,
      200,
    );
  } finally {
    await app.close();
  }
});
