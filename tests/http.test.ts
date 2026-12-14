import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
test("inline movie supports partial reads, suffix requests, HEAD and an abandoned connection", async () => {
  const staticDir = await mkdtemp(join(tmpdir(), "oujian-range-"));
  const app = await createApp({
    dbPath: ":memory:",
    port: 0,
    host: "127.0.0.1",
    staticDir,
  });
  const base = "http://127.0.0.1:" + app.port;
  try {
    await writeFile(join(staticDir, "film.mp4"), "0123456789");
    const movie = base + "/film.mp4";
    const head = await fetch(movie, { method: "HEAD" });
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    assert.equal(head.headers.get("content-length"), "10");
    assert.equal(await head.text(), "");
    for (const [range, span, body] of [
      ["0-1", "0-1", "01"],
      ["7-", "7-9", "789"],
      ["-2", "8-9", "89"],
      ["6-130", "6-9", "6789"],
    ]) {
      const r = await fetch(movie, { headers: { Range: "bytes=" + range } });
      assert.equal(r.status, 206);
      assert.equal(r.headers.get("content-range"), "bytes " + span + "/10");
      assert.equal(await r.text(), body);
    }
    for (const range of ["10-", "-0", "2-1"]) {
      const r = await fetch(movie, { headers: { Range: "bytes=" + range } });
      assert.equal(r.status, 416);
      assert.equal(r.headers.get("content-range"), "bytes */10");
    }
    await writeFile(join(staticDir, "other.mp4"), Buffer.alloc(1048576));
    await (await fetch(base + "/other.mp4")).body?.cancel();
    assert.equal(await (await fetch(movie)).text(), "0123456789");
  } finally {
    await app.close();
    await rm(staticDir, { recursive: true, force: true });
  }
});
