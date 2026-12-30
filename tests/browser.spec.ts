import { test, expect, type Page } from "@playwright/test";
import * as THREE from "three";
import { NEAR_RACK } from "../shared/hand-row";
import { frameTable } from "../client/camera";
import type { Snapshot } from "../shared/protocol";
// Preserve CSS geometry and pointer coordinates; CI has no hardware GPU.
const deviceScaleFactor = process.env.CI ? 0.5 : 1;

async function resizeTable(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  // ResizeObserver updates the canvas after CSS layout. The old frame can
  // still be marked idle, especially with multiple software WebGL contexts.
  await expect
    .poll(
      () =>
        page.locator(".table-canvas canvas").evaluate((canvas) => {
          const host = canvas.parentElement!;
          return {
            sized:
              host.clientWidth > 0 &&
              host.clientHeight > 0 &&
              canvas.clientWidth === host.clientWidth &&
              canvas.clientHeight === host.clientHeight,
            busy: canvas.getAttribute("aria-busy"),
          };
        }),
      { timeout: process.env.CI ? 45000 : 15000 },
    )
    .toEqual({ sized: true, busy: "false" });
}

function project(
  box: { x: number; y: number; width: number; height: number },
  x: number,
  z: number,
  y = 0.63,
) {
  const camera = new THREE.PerspectiveCamera(
    box.width / box.height < 1.45 ? 48 : 42,
    box.width / box.height,
    0.1,
    150,
  );
  frameTable(camera, box.width, box.height, 33, 98);
  const p = new THREE.Vector3(x, y, z === 8 ? NEAR_RACK : z).project(camera);
  return {
    x: box.x + ((p.x + 1) * box.width) / 2,
    y: box.y + ((1 - p.y) * box.height) / 2,
  };
}
for (const capacity of [3, 4] as const)
  test(`${capacity} browsers: fixed deal, real mouse drag/discard, multi-touch cancel, refresh recovery and layouts`, async ({
    browser,
  }) => {
    const contexts = await Promise.all(
      Array.from({ length: capacity }, (_, i) => i).map((i) =>
        browser.newContext({
          viewport:
            i === 2
              ? { width: 1180, height: 820 }
              : { width: 1440, height: 960 },
          hasTouch: i === 2,
          isMobile: i === 2,
          deviceScaleFactor,
        }),
      ),
    );
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    const states: Snapshot[] = [];
    const errors: string[] = [];
    const handMoves = Array<number>(capacity).fill(0);
    const pending = Array.from({ length: capacity }, () => new Set<string>());
    for (const [i, p] of pages.entries()) {
      await p.addInitScript(() => {
        const NativeSocket = window.WebSocket;
        (window as any).__sockets = [];
        window.WebSocket = class extends NativeSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            if (new URL(this.url).pathname === "/ws")
              (window as any).__sockets.push(this);
          }
        };
      });
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (m.type() === "error" && m.text().includes("Shader Error"))
          errors.push(m.text());
      });
      p.on("websocket", (ws) => {
        ws.on("framesent", (frame) => {
          try {
            const m = JSON.parse(String(frame.payload));
            if (m.type === "moveHand") handMoves[i]++;
            if (["moveHand", "movePublic", "discard"].includes(m.type))
              pending[i].add(m.requestId);
          } catch {}
        });
        ws.on("framereceived", (frame) => {
          try {
            const m = JSON.parse(String(frame.payload));
            if (m.type === "snapshot") states[i] = m.snapshot;
            if (m.type === "ack" || m.type === "error")
              pending[i].delete(m.requestId);
          } catch {}
        });
      });
    }
    try {
      await pages[0].goto("/");
      await pages[0].screenshot({ path: "artifacts/lobby.png" });
      await expect(pages[0].locator("canvas")).toHaveCount(0);
      if (capacity === 4 && !process.env.CI) {
        await pages[0].setViewportSize({ width: 1672, height: 941 });
        await pages[0].waitForLoadState("networkidle");
        await pages[0].screenshot({ path: "artifacts/lobby-1672.png" });
        await pages[0].setViewportSize({ width: 1440, height: 960 });
      }
      await pages[0].getByLabel("你的称呼").fill("林间");
      await pages[0]
        .getByRole("button", { name: capacity === 3 ? "三人" : "四人" })
        .click();
      await pages[0]
        .getByRole("button", { name: "创建房间", exact: true })
        .click();
      await expect(pages[0].getByTestId("room-code")).toBeVisible();
      const code = await pages[0].getByTestId("room-code").innerText();
      for (let i = 1; i < capacity; i++) {
        await pages[i].goto(`/?room=${code}`);
        await pages[i]
          .getByLabel("你的称呼")
          .fill(["", "听雨", "知秋", "松风"][i]);
        await pages[i]
          .getByRole("button", { name: "加入房间", exact: true })
          .click();
      }
      // Each seat can ready and roll independently. Drive them in
      // parallel within a phase, with a barrier before the next phase.
      for (const name of ["准备", "掷骰换座"]) {
        await Promise.all(
          pages.map(async (p) => {
            const control = p.getByRole("button", { name, exact: true });
            await expect(control).toBeVisible();
            await control.click();
          }),
        );
      }
      for (const p of pages)
        await expect(p.getByTestId("commitment-status")).toBeVisible();
      const dealerIndex = states.findIndex(
        (s) => s.players.find((p) => p.id === s.myId)?.seat === 0,
      );
      const dealer = pages[dealerIndex];
      await expect(
        dealer.getByRole("button", { name: "掷骰开牌", exact: true }),
      ).toBeEnabled();
      await dealer
        .getByRole("button", { name: "掷骰开牌", exact: true })
        .click();
      for (const p of pages)
        await expect(p.getByTestId("hand-count")).toContainText(/1[67]/);
      const commitment = states[0].commitment;
      expect(states.every((s) => s.commitment === commitment)).toBeTruthy();
      // Native pointer drag on an actual 3D tile; network snapshots are the observable server result.
      await dealer.locator("canvas").waitFor();
      await expect(dealer.locator("canvas")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      if (capacity === 3) {
        // A non-dealer has no self-draw choices during the dealer's turn.
        const viewer = pages[(dealerIndex + 1) % capacity];
        const view = viewer.getByRole("button", { name: "视角", exact: true });
        await view.click();
        await viewer.getByRole("button", { name: "沉浸牌桌" }).click();
        await expect(viewer.locator(".topbar")).toBeHidden();
        const restore = viewer.getByRole("button", { name: "显示操作栏" });
        await expect(restore).toBeVisible();
        await restore.click();
        await expect(view).toBeVisible();
        await view.click();
        await viewer.getByRole("button", { name: "沉浸牌桌" }).click();
        await viewer.keyboard.press("Escape");
        await expect(view).toBeVisible();
      }
      let box = (await dealer.locator("canvas").boundingBox())!;
      const original = { ...states[dealerIndex].hand[4] };
      let from = project(box, original.x, original.z),
        to = project(box, original.x + 2.82, 8);
      await dealer.mouse.move(from.x, from.y);
      await dealer.mouse.down();
      await dealer.mouse.move(to.x, to.y, { steps: 12 });
      await dealer.mouse.up();
      await expect
        .poll(() =>
          states[dealerIndex].hand.findIndex((t) => t.id === original.id),
        )
        .toBe(7);
      expect(handMoves[dealerIndex]).toBe(1);
      let lastLayout = "";
      await expect
        .poll(
          () => {
            const layout = JSON.stringify(states[dealerIndex].hand);
            const stable = layout === lastLayout;
            lastLayout = layout;
            return stable && pending[dealerIndex].size === 0;
          },
          { intervals: [100, 100, 200] },
        )
        .toBe(true);
      const arranged = states[dealerIndex].hand.map((t) => ({ ...t }));
      await dealer.reload();
      await expect(dealer.getByTestId("hand-count")).toContainText("17");
      expect(states[dealerIndex].hand).toEqual(arranged);
      expect(states[dealerIndex].commitment).toBe(commitment);
      // Two independent fingers move two separate hand tiles; a cancelled finger never discards.
      await dealer.locator("canvas").waitFor();
      await expect(dealer.locator("canvas")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await expect(pages[2].locator("canvas")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      const ipad = pages[2],
        cdp = await contexts[2].newCDPSession(ipad);
      box = (await ipad.locator("canvas").boundingBox())!;
      const originals = [{ ...states[2].hand[2] }, { ...states[2].hand[10] }];
      const touches = originals.map((t, i) => ({
        id: i + 1,
        ...project(box, t.x, t.z),
        radiusX: 2,
        radiusY: 2,
        force: 0.8,
      }));
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: touches,
      });
      const moved = originals.map((t, i) => ({
        id: i + 1,
        ...project(box, t.x + (i === 0 ? 1.88 : -1.88), 8),
        radiusX: 2,
        radiusY: 2,
        force: 0.8,
      }));
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: moved,
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      for (const t of originals)
        await expect
          .poll(() => states[2].hand.find((h) => h.id === t.id)?.x)
          .not.toBe(t.x);
      expect(states[2].hand.every((t) => t.z === 8 && t.angle === 0)).toBe(
        true,
      );
      const beforeCancel = states[2].hand.length,
        cancelTile = states[2].hand[8];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ id: 3, ...project(box, cancelTile.x, cancelTile.z) }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ id: 3, ...project(box, 1, 1) }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await ipad.waitForTimeout(150);
      expect(states[2].hand.length).toBe(beforeCancel);
      // The larger controls use the same server order. Sliding in the
      // drawer must never be interpreted as throwing onto the felt.
      await ipad.getByRole("button", { name: "展开手牌操作" }).tap();
      const tileAt = async (index: number) => {
        const b = (await ipad
          .locator(".tile-buttons button")
          .nth(index)
          .boundingBox())!;
        return { id: 5, x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const initial = states[2].hand.map((t) => t.id);
      const startRack = await tileAt(3),
        endRack = await tileAt(11);
      for (const finish of ["touchCancel", "touchEnd"] as const) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [startRack],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [endRack],
        });
        await expect(
          ipad.locator(".tile-buttons [data-shift=held]"),
        ).toHaveAttribute("data-tile-id", initial[3]);
        await cdp.send("Input.dispatchTouchEvent", {
          type: finish,
          touchPoints: [],
        });
        await expect(ipad.locator(".tile-buttons [data-shift]")).toHaveCount(0);
        if (finish === "touchCancel")
          expect(states[2].hand.map((t) => t.id)).toEqual(initial);
        else await expect.poll(() => states[2].hand[11]?.id).toBe(initial[3]);
      }
      expect(states[2].publicTiles).toHaveLength(0);
      await ipad.getByRole("button", { name: "关闭手牌操作" }).tap();
      await expect(ipad.locator("canvas")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      // Closing a socket mid-drag cancels the gesture even if release happens after reconnection.
      box = (await dealer.locator("canvas").boundingBox())!;
      const interrupted = states[dealerIndex].hand[6];
      from = project(box, interrupted.x, interrupted.z);
      to = project(box, 1, 1);
      await dealer.mouse.move(from.x, from.y);
      await dealer.mouse.down();
      await dealer.mouse.move(to.x, to.y, { steps: 8 });
      await dealer.evaluate(() => (window as any).__sockets.at(-1).close());
      await expect(
        dealer.getByText("连接中断，正在找回你的座位…", { exact: true }),
      ).toBeVisible();
      await expect(
        dealer.getByText("连接中断，正在找回你的座位…", { exact: true }),
      ).not.toBeVisible();
      await dealer.mouse.up();
      await dealer.waitForTimeout(150);
      expect(states[dealerIndex].publicTiles).toHaveLength(0);
      expect(
        states[dealerIndex].hand.some((t) => t.id === interrupted.id),
      ).toBe(true);
      // Discard by dragging the dealer's physical tile into the public area. Everybody sees the same object and pose.
      box = (await dealer.locator("canvas").boundingBox())!;
      const discarded = states[dealerIndex].hand[7];
      from = project(box, discarded.x, discarded.z);
      to = project(box, 1, 1);
      await dealer.mouse.move(from.x, from.y);
      await dealer.mouse.down();
      await dealer.mouse.move(to.x, to.y, { steps: 18 });
      await dealer.mouse.up();
      for (let i = 0; i < capacity; i++)
        await expect
          .poll(() => states[i].publicTiles.some((t) => t.id === discarded.id))
          .toBeTruthy();
      expect(states[0].publicTiles).toEqual(states[1].publicTiles);
      expect(states[1].publicTiles).toEqual(states[2].publicTiles);
      await Promise.all(
        pages.map(async (p) => {
          const pass = p.getByRole("button", { name: "过", exact: true });
          if (await pass.isVisible()) await pass.click();
        }),
      );
      await expect
        .poll(() => states[0].remaining)
        .toBe(128 - capacity * 16 - 2);
      await expect(pages[0].getByLabel("牌桌动态")).toContainText("摸了一张牌");
      expect(states[0].commitment).toBe(commitment);
      await resizeTable(pages[0], 1536, 1024);
      await pages[0].screenshot({ path: "artifacts/table-desktop.png" });
      await ipad.screenshot({ path: "artifacts/table-ipad.png" });
      for (const p of [pages[0], ipad])
        expect(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBeTruthy();
      for (const p of [pages[0], ipad]) {
        const canvas = (await p.locator("canvas").boundingBox())!;
        for (const hud of await p.locator(".seat, .wild-card").all()) {
          const box = (await hud.boundingBox())!;
          expect(
            box.y + box.height <= canvas.y + 0.5 ||
              box.y >= canvas.y + canvas.height - 0.5,
            "HUD must sit above or below the play surface",
          ).toBe(true);
        }
      }
      if (capacity === 4 && !process.env.CI) {
        for (const [width, height] of [
          [1249, 693],
          [1672, 941],
          [844, 390],
        ]) {
          await resizeTable(pages[0], width, height);
          await pages[0].screenshot({ path: `artifacts/table-${width}.png` });
          expect(
            await pages[0].evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBeTruthy();
        }
        await resizeTable(pages[0], 1536, 1024);
      }
      // Invite dialog remains usable and exposes a real room URL.
      await pages[0]
        .getByRole("button", { name: "邀请好友", exact: true })
        .click();
      await expect(pages[0].getByLabel("邀请链接")).toHaveValue(
        new RegExp(`room=${code}`),
      );
      await pages[0].getByRole("button", { name: "关闭邀请" }).click();
      const originalPlayer = states[0].myId;
      await pages[0]
        .getByRole("button", { name: "离开桌面" })
        .click({ timeout: 2000 });
      await expect(
        pages[0].getByRole("button", { name: `返回房间 ${code}` }),
      ).toBeVisible();
      await pages[0].getByRole("button", { name: `返回房间 ${code}` }).click();
      await expect(pages[0].getByTestId("hand-count")).toBeVisible();
      expect(states[0].myId).toBe(originalPlayer);
      await pages[0].getByRole("button", { name: "视角", exact: true }).click();
      await pages[0].getByLabel("俯仰角", { exact: false }).fill("55");
      await pages[0].getByLabel("牌桌缩放").fill("83");
      await pages[0].getByLabel("水平转角").fill("-7.5");
      await pages[0].getByRole("switch", { name: "省电模式" }).click();
      await pages[0].reload();
      await pages[0].getByRole("button", { name: "视角", exact: true }).click();
      await expect(pages[0].getByLabel("俯仰角", { exact: false })).toHaveValue(
        "55",
      );
      await expect(pages[0].getByLabel("牌桌缩放")).toHaveValue("83");
      await expect(pages[0].getByLabel("水平转角")).toHaveValue("-7.5");
      await expect(
        pages[0].getByRole("switch", { name: "省电模式" }),
      ).toBeChecked();
      const cameras = pages[0].getByRole("group", { name: "快捷视角" });
      await cameras.getByRole("button", { name: "俯视" }).click();
      await expect(pages[0].getByLabel("俯仰角")).toHaveValue("68");
      await cameras.getByRole("button", { name: "全桌" }).click();
      await expect(pages[0].getByLabel("牌桌缩放")).toHaveValue("75");
      await pages[0].getByRole("button", { name: "恢复默认" }).click();
      await expect(
        cameras.getByRole("button", { name: "近桌" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(pages[0].getByLabel("水平转角")).toHaveValue("0");
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
    }
  });

test("development HTTP denies database, sidecars, raw imports and absolute file access", async ({
  request,
}) => {
  for (const path of [
    "/data/mahjong.db",
    "/data/mahjong.db-wal",
    "/data/mahjong.db?raw",
    `/@fs${process.cwd()}/data/mahjong.db`,
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(403);
  }
});

test("a replaced tab cannot reclaim its seat on an online event; expired credential is evicted", async ({
  browser,
}) => {
  const context = await browser.newContext({ deviceScaleFactor });
  try {
    const first = await context.newPage();
    await first.goto("/");
    await first.getByLabel("你的称呼").fill("旧页面");
    await first.getByRole("button", { name: "创建房间", exact: true }).click();
    await expect(first.getByTestId("room-code")).toBeVisible();
    const code = await first.getByTestId("room-code").innerText();
    const second = await context.newPage();
    await second.goto(`/?room=${code}`);
    await expect(second.getByTestId("room-code")).toBeVisible();
    await expect(
      first.getByText("这个座位已在另一个页面打开", { exact: true }),
    ).toBeVisible();
    await first.evaluate(() => window.dispatchEvent(new Event("online")));
    await first.waitForTimeout(1200);
    await expect(
      first.getByText("这个座位已在另一个页面打开", { exact: true }),
    ).toBeVisible();
    await expect(
      second.getByRole("button", { name: "准备", exact: true }),
    ).toBeEnabled();
    const guest = await browser.newContext({ deviceScaleFactor });
    try {
      const p = await guest.newPage();
      await p.goto(`/?room=${code}`);
      await p.evaluate((code) => {
        localStorage.setItem(
          "oujian.seats.v1",
          JSON.stringify({
            [code]: { name: "过期凭证", code, token: "f".repeat(64) },
          }),
        );
      }, code);
      await p.reload();
      await expect(
        p.getByText("房间已解散，或恢复凭证已失效", { exact: true }),
      ).toBeVisible();
      expect(
        await p.evaluate(
          (code) =>
            JSON.parse(localStorage.getItem("oujian.seats.v1") || "{}")[code],
          code,
        ),
      ).toBeUndefined();
      await p.getByLabel("你的称呼").fill("新客人");
      await p.getByRole("button", { name: "加入房间", exact: true }).click();
      await expect(p.getByTestId("room-code")).toHaveText(code);
    } finally {
      await guest.close();
    }
  } finally {
    await context.close();
  }
});

test("refresh after a lost join acknowledgement reuses the same pending token and seat", async ({
  browser,
}) => {
  const hostContext = await browser.newContext({ deviceScaleFactor }),
    guestContext = await browser.newContext({ deviceScaleFactor });
  try {
    const host = await hostContext.newPage();
    await host.goto("/");
    await host.getByLabel("你的称呼").fill("主人");
    await host.getByRole("button", { name: "三人", exact: true }).click();
    await host.getByRole("button", { name: "创建房间", exact: true }).click();
    await expect(host.getByTestId("room-code")).toBeVisible();
    const code = await host.getByTestId("room-code").innerText();
    const guest = await guestContext.newPage();
    let connections = 0,
      accepted = false;
    const tokens: string[] = [];
    await guest.routeWebSocket("**/ws", (ws) => {
      const upstream = ws.connectToServer();
      const drop = connections++ === 0;
      ws.onMessage((message) => {
        const m = JSON.parse(String(message));
        if (m.type === "join") tokens.push(m.token);
        upstream.send(message);
      });
      upstream.onMessage((message) => {
        const m = JSON.parse(String(message));
        if (drop) {
          if (m.type === "session") accepted = true;
        } else ws.send(message);
      });
    });
    await guest.goto(`/?room=${code}`);
    await guest.getByLabel("你的称呼").fill("客人");
    await guest.getByRole("button", { name: "加入房间", exact: true }).click();
    await expect.poll(() => accepted).toBe(true);
    await guest.reload();
    await expect(guest.getByTestId("room-code")).toHaveText(code);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toBe(tokens[1]);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test("an idle table stops GPU redraws and wakes after a view change", async ({
  browser,
}) => {
  const context = await browser.newContext({ deviceScaleFactor });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      (window as any).__draws = 0;
      for (const proto of [
        WebGLRenderingContext.prototype,
        WebGL2RenderingContext.prototype,
      ])
        for (const name of [
          "drawArrays",
          "drawElements",
          "drawArraysInstanced",
          "drawElementsInstanced",
        ]) {
          const original = (proto as any)[name];
          if (!original) continue;
          (proto as any)[name] = function (...args: any[]) {
            (window as any).__draws++;
            return original.apply(this, args);
          };
        }
    });
    await page.goto("/");
    // Entering a room starts a second module graph and downloads the
    // tile atlas. Waiting a fixed interval from the room code can sample
    // the upload itself on cold connections.
    const assets = new Set<import("@playwright/test").Request>();
    const transfers: string[] = [];
    const failures: string[] = [];
    page.on("request", (req) => {
      if (req.resourceType() === "script") return;
      if (/\.(webp|bin)(\?|$)/.test(req.url())) {
        transfers.push(
          new URL(req.url()).pathname.split("/").pop()!.split(/[.-]/)[0],
        );
        assets.add(req);
      }
    });
    page.on("requestfinished", (req) => assets.delete(req));
    page.on("requestfailed", (req) => {
      if (assets.delete(req)) failures.push(new URL(req.url()).pathname);
    });
    page.on("response", (res) => {
      if (assets.has(res.request()) && !res.ok())
        failures.push(new URL(res.url()).pathname);
    });
    await page.getByLabel("你的称呼").fill("静止渲染测试");
    await page.getByRole("button", { name: "创建房间", exact: true }).click();
    await expect(page.getByTestId("room-code")).toBeVisible();
    await page.locator('canvas[aria-busy="false"]').waitFor();
    await expect.poll(() => assets.size, { timeout: 30000 }).toBe(0);
    expect(failures).toEqual([]);
    for (const name of ["faces", "resin", "baize", "interior"])
      expect(
        transfers.filter((n) => n === name),
        name,
      ).toHaveLength(1);
    expect(transfers).not.toContain("grasp");
    expect(transfers).not.toContain("portraits");
    // Allow the decoded images and the final shader warmup to draw.
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => (window as any).__draws);
    expect(before).toBeGreaterThan(0);
    await page.waitForTimeout(1050);
    expect(await page.evaluate(() => (window as any).__draws)).toBe(before);
    await page.getByRole("button", { name: "视角", exact: true }).click();
    await page.getByLabel("俯仰角", { exact: false }).fill("60");
    await expect
      .poll(() => page.evaluate(() => (window as any).__draws))
      .toBeGreaterThan(before);
    const visitor = await browser.newPage({ deviceScaleFactor });
    try {
      const code = await page.getByTestId("room-code").innerText();
      await visitor.goto(`/?room=${code}`);
      await visitor.getByLabel("你的称呼").fill("邻座");
      await visitor
        .getByRole("button", { name: "加入房间", exact: true })
        .click();
      await expect.poll(() => transfers).toContain("portraits");
      await expect.poll(() => transfers).toContain("grasp");
      await expect.poll(() => assets.size, { timeout: 30000 }).toBe(0);
      expect(transfers.filter((n) => n === "grasp")).toHaveLength(1);
      expect(failures).toEqual([]);
    } finally {
      await visitor.close();
    }
  } finally {
    await context.close();
  }
});

for (const scenario of ["claims", "win"] as const)
  test(`rules UI: ${scenario === "claims" ? "chow choices and pung priority" : "win, itemized settlement and audit replay"}`, async ({
    browser,
  }) => {
    const { fixture } = await import("./browser-fixture");
    const f = await fixture(scenario);
    const contexts = await Promise.all(
        Array.from({ length: 3 }, () =>
          browser.newContext({ deviceScaleFactor }),
        ),
      ),
      pages = await Promise.all(contexts.map((c) => c.newPage()));
    const states: Snapshot[] = [];
    const choices = new Map<string, string>();
    const accepted = new Set<string>();
    try {
      for (let i = 0; i < 3; i++) {
        await pages[i].addInitScript(
          ({ token, code }) =>
            localStorage.setItem(
              "oujian.session.v1",
              JSON.stringify({ token, code, name: "玩家" }),
            ),
          { token: f.tokens[i], code: f.code },
        );
        pages[i].on("websocket", (ws) => {
          ws.on("framesent", (frame) => {
            const m = JSON.parse(String(frame.payload));
            if (m.type === "choose")
              choices.set(m.requestId, `${i}:${m.optionId.split(":")[0]}`);
          });
          ws.on("framereceived", (frame) => {
            const m = JSON.parse(String(frame.payload));
            if (m.type === "snapshot") states[i] = m.snapshot;
            const choice = choices.get(m.requestId);
            if (m.type === "ack" && choice) accepted.add(choice);
          });
        });
        await pages[i].goto(f.url);
      }
      await pages[0]
        .getByRole("button", { name: "掷骰开牌", exact: true })
        .click();
      await expect(pages[0].getByTestId("hand-count")).toHaveText("17 张");
      // Start the timed offer with the deal visible on every seat.
      // Let each browser finish its own initial GPU upload before
      // starting the real 10-second response window.
      await Promise.all(
        pages.map((p) =>
          expect(p.locator("canvas")).toHaveAttribute("aria-busy", "false"),
        ),
      );
      if (scenario === "win") {
        await pages[0].getByRole("button", { name: "胡", exact: true }).click();
        for (const p of pages)
          await expect(p.getByLabel("本局结算")).toBeVisible();
        await expect(pages[0].getByLabel("本局结算")).toContainText("硬八对");
        for (const p of pages) {
          await expect(
            p.getByLabel("各家亮牌", { exact: true }).locator("img"),
          ).toHaveCount(49);
          await expect(p.locator(".winning-tile")).toHaveAttribute(
            "alt",
            "北风",
          );
          await expect(p.locator(".win-header")).toContainText("自摸");
          await expect(p.getByLabel("胡牌后各家亮牌俯视图")).toHaveAttribute(
            "aria-busy",
            "false",
          );
        }
        expect(states[0].game!.totals.reduce((a, b) => a + b, 0)).toBe(0);
        await pages[0]
          .getByRole("button", { name: "校验本局", exact: true })
          .click();
        await expect(
          pages[0].getByRole("dialog", { name: "牌墙校验" }),
        ).toContainText("逐次拿牌均通过重放校验");
        await pages[0]
          .getByRole("button", { name: "关闭校验", exact: true })
          .click();
        await expect(pages[0].locator("canvas")).toHaveAttribute(
          "aria-busy",
          "false",
        );
        await pages[0].screenshot({ path: "artifacts/settlement.png" });
        await pages[0].getByRole("button", { name: "重播推牌" }).click();
        if (process.env.RESULT_SHOTS) {
          await pages[0].waitForTimeout(775);
          await pages[0].screenshot({ path: "artifacts/tip.png" });
        }
        await expect(pages[0].locator("canvas")).toHaveAttribute(
          "aria-busy",
          "false",
        );
        await resizeTable(pages[1], 1024, 768);
        await expect(
          pages[1].getByLabel("各家亮牌", { exact: true }),
        ).toBeVisible();
        if (process.env.RESULT_SHOTS)
          await pages[1].screenshot({ path: "artifacts/result-ipad.png" });
        await pages[1].getByText("逐笔明细").click();
        await expect(pages[1].locator(".score-sheet details")).toHaveAttribute(
          "open",
          "",
        );
        await pages[0].getByRole("button", { name: "准备下一局" }).click();
        await expect(
          pages[2].getByLabel("各家亮牌", { exact: true }),
        ).toContainText("已准备");
        await Promise.all(
          pages
            .slice(1)
            .map((p) => p.getByRole("button", { name: "准备下一局" }).click()),
        );
        for (const p of pages) {
          await expect(p.getByLabel("各家亮牌", { exact: true })).toHaveCount(
            0,
          );
          await expect(p.getByTestId("commitment-status")).toBeVisible();
        }
      } else {
        const beforeCanvas = await pages[2].locator("canvas").boundingBox();
        await pages[0]
          .getByRole("button", { name: "展开手牌操作", exact: true })
          .click();
        await pages[0]
          .getByRole("button", { name: "二万", exact: true })
          .click();
        // Arm both seats before the discard. A GPU backlog on one browser
        // must not delay input on the other during the real ten-second window.
        const chow = async () => {
          await expect(
            pages[1].getByRole("button", { name: /^吃 / }),
          ).toHaveCount(2);
          if (!process.env.CI)
            await pages[1].screenshot({ path: "artifacts/claim-choices.png" });
          await pages[1]
            .getByRole("button", { name: "吃 一万、三万", exact: true })
            .press("Enter", { timeout: 5000 });
        };
        const pung = async () => {
          const option = pages[2].getByRole("button", { name: /^碰 / });
          await expect(option).toBeVisible();
          expect(await pages[2].locator("canvas").boundingBox()).toEqual(
            beforeCanvas,
          );
          await option.press("Enter", { timeout: 5000 });
        };
        await Promise.all([
          chow(),
          pung(),
          pages[0].getByRole("button", { name: "打出", exact: true }).click(),
        ]);
        // A timeout followed by an uncontested pung is not a priority test.
        await expect
          .poll(() => [...accepted].sort())
          .toEqual(["1:chow", "2:pung"]);
        await expect.poll(() => states[2].game?.melds[0]?.type).toBe("pung");
        expect(states[2].turnId).toBe(states[2].myId);
        expect(states[2].hand).toHaveLength(14);
        await resizeTable(pages[2], 1180, 820);
        await pages[2].screenshot({ path: "artifacts/meld-ipad.png" });
        await expect(pages[1].getByLabel("牌桌动态")).toContainText("碰");
        await pages[2]
          .getByRole("button", { name: "视角", exact: true })
          .click();
        for (const angle of [25, 80]) {
          await pages[2]
            .getByLabel("俯仰角", { exact: false })
            .fill(String(angle));
          await pages[2].waitForTimeout(1100);
          await pages[2].screenshot({
            path: `artifacts/meld-ipad-${angle}.png`,
          });
        }
        // The next discard and automatic draw can arrive together. Drop the
        // deal, keep the pung, and never print even the drawing seat's tile.
        await pages[2].getByLabel("展开手牌操作").click();
        await pages[2]
          .getByRole("button", { name: "二筒", exact: true })
          .click();
        await pages[2]
          .getByRole("button", { name: "打出", exact: true })
          .click();
        const recent = ["打出 二万", "碰 二万", "打出 二筒", "摸了一张牌"];
        for (const p of pages) {
          const log = p.getByRole("log", { name: "牌桌动态" });
          await expect(log.locator("span")).toHaveText(recent);
          await expect(log).toBeVisible();
        }
        if (!process.env.CI) {
          for (const [width, height] of [
            [1440, 900],
            [1024, 768],
            [844, 390],
          ]) {
            await resizeTable(pages[1], width, height);
            await expect(pages[1].getByLabel("牌桌动态")).toBeInViewport({
              ratio: 0.99,
            });
            await pages[1].screenshot({ path: `artifacts/feed-${width}.png` });
          }
        }
        await pages[1].reload();
        await expect(
          pages[1].getByLabel("牌桌动态").locator("span"),
        ).toHaveText(recent);
      }
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      await f.close();
    }
  });

test("development shadows keep the planted tile and elevated hand in either draw order", async ({
  page,
}) => {
  await page.goto("/");
  const p = await page.evaluate(async () => {
    const url = "/tests/light-fixture.ts";
    const { measureShadows }: typeof import("./light-fixture") = await import(
      url
    );
    return measureShadows();
  });
  expect(p.ground[0]).toBeGreaterThan(55);
  expect(p.raised[2]).toBeGreaterThan(55);
  expect(p.ground.slice(1)).toEqual([255, 0, 0]);
  expect(p.raised.slice(0, 2)).toEqual([0, 0]);
  expect(p.raised[3]).toEqual(255);
  expect(p.both).toEqual([...p.ground.slice(0, 2), ...p.raised.slice(2)]);
  expect(p.reverse).toEqual(p.both);
  expect(p.empty).toEqual([0, 0, 0, 0]);
});

async function interactiveScene(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    const modulePath = "/client/TableScene.ts";
    const { TableScene } = await import(modulePath);
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:96px 0 154px;z-index:100";
    document.body.append(host);
    const w = window as any;
    w.testState = {
      roomId: "test",
      roundId: "r",
      phase: "playing",
      myId: "me",
      turnId: "me",
      players: [{ id: "me", seat: 0, handCount: 1 }],
      hand: [{ id: "tile", kind: "m1", x: 0, z: 8, angle: 0 }],
      publicTiles: [],
      wallPositions: [],
      dice: null,
    };
    w.testScene = new TableScene(
      host,
      (c: any, done: any) => {
        if (c.type === "discard") {
          w.testCommand = c;
          w.testDone = done;
        }
      },
      () => {},
    );
    w.testScene.update(w.testState);
    w.testScene.setActive(true);
  });
  const box = (await page.locator("canvas").last().boundingBox())!;
  await page.waitForFunction(() => !(window as any).testScene.frame);
  return box;
}

test("development scene: long drags sharpen at rest and GPU loss releases fingers without playing a tile", async ({
  page,
}) => {
  const box = await interactiveScene(page);
  const from = project(box, 0, 8),
    to = project(box, 1.4, -0.6, 0.48);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.waitForFunction(() => !(window as any).testScene.frame);
  // Drive the desktop fallback at a known scale, even on the CI software GPU.
  await page.evaluate(() => {
    const w = window as any,
      o = w.testScene.optics;
    const software = o.software,
      economy = o.output.material.uniforms.economy,
      previous = economy.value,
      step = o.motionScale.step;
    w.exposures = [];
    o.software = economy.value = false;
    o.motionScale.step = (_: number, moving: boolean) => {
      w.exposures.push(moving);
      return moving ? 0.8 : 1;
    };
    w.resetScale = () => {
      o.software = software;
      economy.value = previous;
      o.motionScale.step = step;
    };
  });
  await page.mouse.move(to.x + 22, to.y);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  const before = await page.evaluate(() => {
    const w = window as any,
      s = w.testScene;
    w.resetScale();
    return [
      w.exposures,
      s.held.size,
      s.optics.buffer.viewport.z === s.renderer.domElement.width,
    ];
  });
  expect(before).toEqual([[true, false], 1, true]);
  await page.evaluate(() => {
    const w = window as any;
    w.contextControl = w.testScene.renderer
      .getContext()
      .getExtension("WEBGL_lose_context");
    w.contextControl.loseContext();
  });
  await page.waitForFunction(() => (window as any).testScene.contextLost);
  await page.mouse.up();
  expect(
    await page.evaluate(() => {
      const w = window as any,
        s = w.testScene;
      // The socket still delivers room changes while the GPU is unavailable.
      s.update({ ...w.testState, hand: [{ ...w.testState.hand[0], x: -1.5 }] });
      return [s.held.size, s.drags.size, s.frame, !!w.testCommand];
    }),
  ).toEqual([0, 0, 0, false]);
  await page.evaluate(() => (window as any).contextControl.restoreContext());
  await page.waitForFunction(() => {
    const s = (window as any).testScene;
    return !s.contextLost && !s.frame && s.renderer.info.render.calls > 0;
  });
  expect(
    await page.evaluate(
      () => (window as any).testScene.meshes.get("tile").position.x,
    ),
  ).toBeCloseTo(-1.5, 1);
  const moved = project(box, -1.5, 8);
  await page.mouse.move(moved.x, moved.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).testCommand?.x)).toBeCloseTo(
    1.4,
    1,
  );
  await page.evaluate(() => (window as any).testScene.dispose());
});

test("development scene: a dropped tile stays put through delayed acknowledgement and rolls back on rejection", async ({
  page,
}) => {
  const box = await interactiveScene(page);
  const from = project(box, 0, 8),
    to = project(box, 1.4, -0.6, 0.48);
  const drag = async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
  };
  const position = () =>
    page.evaluate(() => {
      const p = (window as any).testScene.meshes.get("tile").position;
      return { x: p.x, y: p.y, z: p.z };
    });
  const resting = await position();
  await drag();
  await expect
    .poll(() => page.evaluate(() => !!(window as any).testCommand))
    .toBe(true);
  const c = await page.evaluate(() => (window as any).testCommand);
  expect(c.x).toBeCloseTo(1.4, 1);
  expect(c.z).toBeCloseTo(-0.6, 1);
  for (const delay of [50, 300, 1100]) {
    await page.evaluate((ms) => {
      const s = (window as any).testScene;
      window.dispatchEvent(new Event("blur"));
      s.setActive(true, true);
      s.setActive(true, false);
      s.setView(ms === 300 ? 48 : 33);
    }, delay);
    await page.waitForTimeout(delay);
    expect(await position()).toEqual({ x: c.x, y: 0.24, z: c.z });
  }
  // Rejection restores the original hand without mutating the authoritative snapshot.
  await page.evaluate(() => (window as any).testDone(false));
  await expect.poll(position).toEqual(resting);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  // Twist the carried tile about the same release point on a tablet.
  // No finger is allowed to submit a second discard.
  const touch = await page.context().newCDPSession(page);
  const finger = { id: 1, ...to };
  const east = { id: 2, ...project(box, 3.2, -0.6, 0.48) };
  const south = { id: 2, ...project(box, 1.4, 1.2, 0.48) };
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ id: 1, ...from }],
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [finger],
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [finger, east],
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [finger, south],
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touch.detach();
  await expect
    .poll(() => page.evaluate(() => (window as any).testCommand.angle))
    .toBeCloseTo(Math.PI / 2, 1);
  const twisted = await page.evaluate(() => {
    const w = window as any;
    return {
      ...w.testCommand,
      held: w.testScene.held.size,
      active: !!w.testScene.twist,
    };
  });
  expect(twisted.x).toBeCloseTo(c.x, 1);
  expect(twisted.z).toBeCloseTo(c.z, 1);
  expect(twisted.held).toEqual(0);
  expect(twisted.active).toEqual(false);
  await page.evaluate(() => (window as any).testDone(false));
  await expect.poll(position).toEqual(resting);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  // The wheel is scoped to a held tile, and a normal release preserves yaw.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.wheel(0, 100);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).testScene.held.get("tile")?.pose.angle,
      ),
    )
    .toBeCloseTo(Math.PI / 12, 3);
  await page.mouse.up();
  const turned = await page.evaluate(() => (window as any).testCommand);
  expect(turned.angle).toBeCloseTo(Math.PI / 12, 3);
  expect(turned.x).toBeCloseTo(c.x, 3);
  expect(turned.z).toBeCloseTo(c.z, 3);
  await page.evaluate(() => (window as any).testDone(false));
  await expect.poll(position).toEqual(resting);
  await drag();
  await page.waitForTimeout(100);
  const confirmed = await position();
  await page.evaluate(() => {
    const w = window as any,
      c = w.testCommand;
    w.testDone(true);
    w.testScene.update({
      ...w.testState,
      hand: [],
      players: [{ id: "me", seat: 0, handCount: 0 }],
      publicTiles: [
        {
          id: "tile",
          kind: "m1",
          ownerId: "me",
          x: c.x,
          z: c.z,
          angle: c.angle,
        },
      ],
    });
  });
  await page.waitForTimeout(100);
  expect(await position()).toEqual(confirmed);
  expect(
    await page.evaluate(() => (window as any).testScene.flights.size),
  ).toBe(0);
  // Both near and far hand rows must remain in the actual camera frustum at every supported pitch.
  for (const pitch of [25, 33, 55, 80]) {
    await page.evaluate((p) => (window as any).testScene.setView(p), pitch);
    await page.waitForTimeout(1100);
    expect(
      await page.evaluate(() => {
        const scene = (window as any).testScene;
        const v = scene.camera.position.clone();
        for (const x of [-8.2, 8.2])
          for (const z of [-8.2, 8.2])
            for (const y of [0, 1.2]) {
              v.set(x, y, z).project(scene.camera);
              if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return false;
            }
        return true;
      }),
    ).toBe(true);
  }
  // A stationary table should re-use its exposure during hover, stop after
  // the focus transition, and ignore a finger moving without a drag.
  await page.waitForFunction(() => !(window as any).testScene.frame);
  await page.evaluate(() => {
    const w = window as any,
      optics = w.testScene.optics;
    w.passes = { render: 0, present: 0 };
    for (const key of ["render", "present"]) {
      const original = optics[key].bind(optics);
      optics[key] = (...args: unknown[]) => {
        w.passes[key]++;
        return original(...args);
      };
    }
  });
  await page.locator("canvas").last().dispatchEvent("pointermove", {
    pointerType: "touch",
    clientX: from.x,
    clientY: from.y,
  });
  expect(await page.evaluate(() => (window as any).testScene.frame)).toBe(0);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4);
  await page.waitForFunction(() => {
    const w = window as any;
    return w.passes.present > 0 && !w.testScene.frame;
  });
  const passes = await page.evaluate(() => (window as any).passes);
  expect(passes.render).toBe(0);
  expect(passes.present).toBeLessThanOrEqual(4);
  // Use a bright guard colour outside the scaled 3D viewport. Neither
  // the depth-of-field taps nor the centre pixel may sample the strip.
  const crops = await page.evaluate(() => {
    const s = (window as any).testScene;
    const r = s.renderer,
      o = s.optics,
      gl = r.getContext();
    const { width, height } = r.domElement;
    const samples = [];
    const step = o.motionScale.step;
    for (const scale of [1, 0.768, 1]) {
      o.motionScale.step = () => scale;
      o.buffer.scissorTest = false;
      r.setRenderTarget(o.buffer);
      r.setClearColor(0xff00ff, 1);
      r.clear();
      r.setClearColor(0x000000, 0);
      r.setRenderTarget(null);
      o.render(
        r,
        s.scene,
        s.camera,
        performance.now(),
        false,
        false,
        s.actor,
        true,
      );
      o.present(r, s.camera, true);
      const a = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, a);
      let guard = 0,
        brightness = 0,
        edge = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i] > 220 && a[i + 1] < 20 && a[i + 2] > 220) guard++;
        brightness += a[i] + a[i + 1] + a[i + 2];
        if (i >= (height - 2) * width * 4 || i % (width * 4) >= (width - 2) * 4)
          edge += a[i] + a[i + 1] + a[i + 2];
      }
      const aim = s.camera.position
        .clone()
        .set(1.4, 0.48, -0.6)
        .project(s.camera);
      s.pointer.set(aim.x, aim.y);
      const point = s.project();
      samples.push({
        guard,
        edge,
        brightness,
        texels: o.buffer.viewport.z,
        width,
        error: gl.getError(),
        hit: Math.hypot(point.x - 1.4, point.z + 0.6),
      });
    }
    o.motionScale.step = step;
    return samples;
  });
  for (const sample of crops) {
    expect(sample.error).toBe(0);
    expect(sample.hit).toBeLessThan(0.00001);
    expect(sample.guard).toBe(0);
    expect(sample.brightness / crops[0].brightness).toBeCloseTo(1, 1);
    expect(sample.edge / crops[0].edge).toBeGreaterThan(0.85);
  }
  expect(crops[1].texels).toBe(Math.round(0.768 * crops[0].width));
  expect(crops[2].texels).toBe(crops[0].width);
  // An occupied release waits on the neighbour, then comes down once
  // the authoritative collision response separates the two footprints.
  await page.evaluate(() => {
    const w = window as any,
      s = w.testScene;
    s.setView(33);
    s.update(null);
    s.setSelection(null);
    w.obstacle = {
      id: "other",
      kind: "m3",
      ownerId: "other",
      x: 1.4,
      z: -0.6,
      angle: 0.08,
      vx: 0,
      vz: 0,
    };
    s.update({ ...w.testState, publicTiles: [w.obstacle] });
  });
  await page.waitForFunction(() => !(window as any).testScene.frame);
  await drag();
  await expect.poll(async () => (await position()).y).toBeGreaterThan(0.72);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  const settled = await page.evaluate(() => {
    const w = window as any,
      c = w.testCommand;
    w.testDone(true);
    w.testScene.update({
      ...w.testState,
      hand: [],
      publicTiles: [
        { ...w.obstacle, x: 2.5 },
        {
          id: "tile",
          kind: "m1",
          ownerId: "me",
          x: c.x,
          z: c.z,
          angle: c.angle,
          vx: 0,
          vz: 0,
        },
      ],
    });
    return { x: c.x, y: 0.24, z: c.z };
  });
  await expect.poll(position).toEqual(settled);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  // A claim can remove the tile between pointerdown and the first move.
  await page.mouse.move(to.x, to.y);
  await page.mouse.down();
  const capture = await page.evaluate(() => {
    const w = window as any,
      s = w.testScene;
    const before = s.drags.size;
    s.update({
      ...w.testState,
      hand: [],
      publicTiles: [{ ...w.obstacle, x: 2.5 }],
    });
    return [before, s.drags.size, s.renderer.domElement.style.cursor];
  });
  await page.mouse.up();
  expect(capture).toEqual([1, 0, "grab"]);
  // Moving someone else's discard in a snapshot must use a smooth
  // path with no stale position left over once the scene has gone idle.
  await page.waitForFunction(() => !(window as any).testScene.frame);
  const slide = await page.evaluate(() => {
    const w = window as any,
      s = w.testScene;
    const update = (x: number, angle: number) =>
      s.update({
        ...w.testState,
        hand: [],
        publicTiles: [{ ...w.obstacle, x, angle }],
      });
    const root = s.items.get("other");
    update(3.18, Math.PI - 0.025);
    update(3.33, -Math.PI + 0.075);
    return [!!root.track, root === s.items.get("other"), root.x];
  });
  expect(slide).toEqual([true, true, 3.33]);
  await page.waitForFunction(() => !(window as any).testScene.frame);
  expect(
    await page.evaluate(() => {
      const s = (window as any).testScene;
      const tile = s.meshes.get("other");
      return [!!s.items.get("other").track, tile.position.x, tile.position.y];
    }),
  ).toEqual([false, 3.33, 0.24]);
  await page.evaluate(() => {
    const w = window as any;
    w.testScene.update(w.testState);
    w.testCommand = undefined;
  });
  await page.waitForFunction(() => !(window as any).testScene.frame);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 3 });
  expect(await page.evaluate(() => (window as any).testScene.held.size)).toBe(
    1,
  );
  await page.setViewportSize({ width: 1052, height: 756 });
  await page.waitForFunction(() => !(window as any).testScene.drags.size);
  await page.mouse.up();
  expect(await page.evaluate(() => !!(window as any).testCommand)).toBe(false);
  await page.evaluate(() => (window as any).testScene.dispose());
});

test("lobby observes reduced motion without downloading or playing the film", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const films: string[] = [];
  // Vite serves a tiny URL-exporting JS module at window.mp4?import.
  // Count the actual video request separately from that module.
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith(".mp4") && !url.searchParams.has("import"))
      films.push(url.href);
  });
  await page.goto("/");
  const video = page.locator("video.apartment");
  await expect(video).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(
    true,
  );
  expect(films).toHaveLength(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(video).toHaveAttribute("src", /mp4/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused))
    .toBe(true);
});

// Compare the same printed details on the last frame of the near-table
// replay. Higher squared neighbour contrast means a sharper tile face.
async function focusDetail(page: Page, x: number, y: number, shot: string) {
  await page.mouse.move(x, y);
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
  });
  const png = await page.screenshot({
    path: `artifacts/focus-${shot}.png`,
    scale: "css",
  });
  return page.evaluate(
    async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const ctx = document.createElement("canvas").getContext("2d")!;
      function detail(top: number) {
        ctx.drawImage(img, 520, top, 240, 52, 0, 0, 240, 52);
        const { data, width, height } = ctx.getImageData(0, 0, 240, 52);
        let sum = 0;
        // Green channel, excluding the boundary between scan lines.
        for (let row = 0; row < height; row++)
          for (let col = 1; col < width; col++) {
            const i = (row * width + col) * 4 + 1;
            sum += (data[i] - data[i - 4]) ** 2;
          }
        return sum / ((width - 1) * height);
      }
      return { near: detail(545), far: detail(170) };
    },
    "data:image/png;base64," + png.toString("base64"),
  );
}

test("table preview lets a visitor practise and retrieve one discard without a room", async ({
  page,
  hasTouch,
}) => {
  const sockets: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (entry) => {
    if (
      /Shader Error|program not valid|GL_INVALID_FRAMEBUFFER_OPERATION/i.test(
        entry.text(),
      )
    )
      errors.push(entry.text().slice(0, 300));
  });
  page.on("websocket", (socket) => {
    if (["/ws", "/ws/chat"].includes(new URL(socket.url()).pathname))
      sockets.push(socket.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript(() => {
    const a = window as any;
    a.hits = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      // Only count real decoded impacts, not the finger lift or rack click.
      if (
        this.buffer &&
        this.buffer.duration > 4 &&
        (args[1] === 0.855 || args[1] === 1.18)
      )
        a.hits.push(args[1]);
      return start.apply(this, args);
    };
  });
  await page.goto("/?preview=table&practice=1");
  const canvas = page.getByRole("img", { name: /试手牌桌/ });
  await expect(canvas).toHaveAttribute("aria-busy", "false", {
    timeout: 45000,
  });
  const box = (await canvas.boundingBox())!;
  // Warm the small bank through the same trusted control as a player.
  const bank = page.waitForResponse((res) =>
    /table-foley[^/]*\.wav($|\?)/.test(res.url()),
  );
  await page.getByRole("button", { name: "关闭音效" }).click();
  expect((await bank).ok()).toBe(true);
  await page.getByRole("button", { name: "开启音效" }).click();
  // A WebKit device context can deliver trusted touch events while
  // reporting zero hardware touch points on a desktop runner.
  if (hasTouch)
    await page.evaluate(() => {
      const w = window as any;
      w.receivedTouch = 0;
      document.addEventListener(
        "pointerdown",
        (event) => {
          if (event.isTrusted && event.pointerType === "touch")
            w.receivedTouch++;
        },
        true,
      );
    });
  for (const x of [0, 1.88]) {
    const a = project(box, x, 8);
    const b = project(box, -2.9, 3.31, 0.48);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    const back = page.getByRole("button", { name: "收回" });
    await expect(back).toBeEnabled();
    await expect(canvas).toHaveAttribute("aria-busy", "false", {
      timeout: 15000,
    });
    if (x === 0) await page.screenshot({ path: "artifacts/practice.png" });
    if (hasTouch) await back.tap();
    else await back.click();
    await expect(page.getByRole("button", { name: "重摆" })).toBeEnabled();
    await expect(canvas).toHaveAttribute("aria-busy", "false", {
      timeout: 15000,
    });
  }
  await expect
    .poll(() => page.evaluate(() => (window as any).hits))
    .toEqual([0.855, 1.18]);
  await page.getByRole("button", { name: "回放" }).click();
  await expect(
    page.getByRole("img", { name: "四人温州麻将的三维回放" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "试手" }).click();
  await expect(canvas).toBeVisible();
  if (hasTouch) {
    const top = page.getByRole("button", { name: "俯视" });
    await top.tap();
    await expect(top).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(() => (window as any).receivedTouch),
    ).toBeGreaterThanOrEqual(3);
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    });
    await page.screenshot({
      path: "artifacts/tablet-overhead.png",
      scale: "css",
    });
  }
  for (const [width, height] of [
    [1024, 768],
    [844, 390],
    [820, 680],
    [768, 680],
    [375, 680],
    [320, 680],
  ]) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll(".preview-tools button")].every(
            (button) => {
              const r = button.getBoundingClientRect();
              return (
                r.left >= 0 &&
                r.right <= innerWidth + 0.5 &&
                r.bottom <= innerHeight + 0.5 &&
                r.height >= 32
              );
            },
          ),
      ),
    ).toBe(true);
  }
  expect(errors).toEqual([]);
  expect(sockets).toEqual([]);
});

test("table preview plays without joining or replacing a saved game", async ({
  page,
}) => {
  const sockets: string[] = [],
    errors: string[] = [];
  page.on("websocket", (s) => {
    if (["/ws", "/ws/chat"].includes(new URL(s.url()).pathname))
      sockets.push(s.url());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("Shader Error")) errors.push(m.text());
  });
  await page.addInitScript(() => {
    if (location.search.includes("preview=table"))
      localStorage.setItem(
        "oujian.session.v1",
        JSON.stringify({
          name: "预览前",
          token: "e".repeat(64),
          code: "741063",
        }),
      );
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?preview=table");
  const replay = page.getByRole("button", { name: "重播" });
  await expect(replay).toBeEnabled({ timeout: 45000 });
  await expect(
    page.getByRole("img", { name: "四人温州麻将的三维回放" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "全桌" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.screenshot({ path: "artifacts/preview-wide.png" });
  await page.getByRole("button", { name: "近桌" }).click();
  await expect(page.getByRole("button", { name: "近桌" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(replay).toHaveAttribute("data-finished", "true", {
    timeout: 50000,
  });
  await page.screenshot({ path: "artifacts/preview-near.png" });
  const near = await focusDetail(page, 646, 573, "hand");
  const far = await focusDetail(page, 617, 180, "far");
  const home = await focusDetail(page, 646, 695, "home");
  console.log("Tile contrast", { near, far, home });
  expect(near.near).toBeGreaterThan(far.near * 1.15);
  expect(far.far).toBeGreaterThan(near.far * 1.15);
  expect(home.near).toBeGreaterThan(far.near * 1.15);
  await replay.click();
  await expect(replay).toHaveAttribute("data-finished", "false");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.reload();
  await expect(replay).toHaveAttribute("data-finished", "true", {
    timeout: 45000,
  });
  await page.screenshot({ path: "artifacts/preview-ipad.png" });
  await page.getByRole("button", { name: "俯视" }).click();
  await expect(page.getByRole("button", { name: "俯视" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.setViewportSize({ width: 375, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(sockets).toEqual([]);
  expect(errors).toEqual([]);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("oujian.session.v1")!).code,
    ),
  ).toBe("741063");
  await page.evaluate(() => localStorage.removeItem("oujian.session.v1"));
  await page.getByRole("link", { name: "去玩" }).click();
  await expect(page.getByLabel("你的称呼")).toBeVisible();
});

test("rules UI: restored four-player win shows all seats and the robbed tile", async ({
  browser,
}) => {
  const { fixture } = await import("./browser-fixture");
  const f = await fixture("rob");
  const context = await browser.newContext({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const p = await context.newPage();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (msg) => {
    if (
      ["error", "warning"].includes(msg.type()) &&
      !/GPU stall|automatic fallback to software WebGL/i.test(msg.text())
    )
      errors.push(msg.text());
  });
  try {
    await p.addInitScript(
      ({ code, token }) =>
        localStorage.setItem(
          "oujian.session.v1",
          JSON.stringify({ code, token, name: "测试" }),
        ),
      { code: f.code, token: f.tokens[0] },
    );
    await p.goto(f.url);
    await expect(p).toHaveTitle("瓯间 · 温州麻将");
    await expect(p).toHaveURL(f.url + "/?room=" + f.code);
    await expect(p.locator(".win-header")).toContainText("抢杠胡");
    await expect(p.locator(".shown-row")).toHaveCount(4);
    await expect(p.locator(".shown-tiles img")).toHaveCount(65);
    await expect(p.locator(".winning-tile")).toHaveAttribute("alt", "三条");
    await expect(
      p.getByRole("group", { name: "碰", exact: true }).locator("img"),
    ).toHaveCount(3);
    await expect(p.getByLabel("胡牌后各家亮牌俯视图")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(p.locator("vite-error-overlay")).toHaveCount(0);
    for (const [w, h] of [
      [1180, 820],
      [1440, 900],
      [844, 390],
    ]) {
      await resizeTable(p, w, h);
      const left = (await p.getByLabel("本局结算").boundingBox())!;
      const right = (await p.locator("canvas").boundingBox())!;
      expect(left.x + left.width).toBeLessThanOrEqual(right.x + 1);
      expect(right.x + right.width).toBeLessThanOrEqual(w + 1);
      expect(right.y + right.height).toBeLessThanOrEqual(h);
      expect(
        await p
          .locator(".shown-tiles")
          .evaluateAll((rows) =>
            rows.every((el) => el.scrollWidth <= el.clientWidth + 1),
          ),
      ).toBe(true);
      if (process.env.RESULT_SHOTS)
        await p.screenshot({ path: "artifacts/four-" + w + ".png" });
    }
    await p.getByText("逐笔明细").tap();
    await expect(p.locator(".score-sheet details")).toHaveAttribute("open", "");
    await p.reload();
    await expect(p.locator(".shown-tiles img")).toHaveCount(65);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await f.close();
  }
});

test("table chat: typed and swipe-up quick messages reach every seat without changing a hand", async ({
  browser,
}) => {
  const { fixture } = await import("./browser-fixture");
  const f = await fixture("claims");
  const pages = await Promise.all(
    [1440, 1024, 844].map((width, i) =>
      browser.newPage({
        viewport: { width, height: [900, 768, 390][i] },
        deviceScaleFactor,
        hasTouch: i !== 0,
      }),
    ),
  );
  try {
    for (const [i, p] of pages.entries()) {
      await p.addInitScript(
        ({ token, code }) =>
          localStorage.setItem(
            "oujian.session.v1",
            JSON.stringify({ token, code, name: "玩家" }),
          ),
        { token: f.tokens[i], code: f.code },
      );
      await p.goto(f.url);
      await expect(p.getByLabel("给同桌发消息")).toHaveAttribute(
        "placeholder",
        "发弹幕…",
      );
    }
    await pages[0].getByRole("button", { name: "掷骰开牌" }).click();
    await Promise.all(
      pages.map((p) =>
        expect(p.locator("canvas")).toHaveAttribute("aria-busy", "false", {
          timeout: 45000,
        }),
      ),
    );
    const before = f.view(0);
    const input = pages[0].getByLabel("给同桌发消息");
    await input.fill("我打出去的牌已经胡了！");
    await input.press("Enter");
    await expect(input).toHaveValue("");
    for (const p of pages) {
      const log = p.getByRole("log", { name: "同桌弹幕" });
      await expect(log).toContainText("我打出去的牌已经胡了！");
      await expect(log.locator("bdi b")).toHaveCount(0);
      expect(
        await log.evaluate((el) => getComputedStyle(el).pointerEvents),
      ).toBe("none");
    }
    const toggle = pages[1].getByRole("button", { name: "快捷消息" });
    const box = (await toggle.boundingBox())!;
    const touch = await pages[1].context().newCDPSession(pages[1]);
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y - 62 }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(pages[1].getByText("我听牌了，听你们打牌")).toBeVisible();
    if (!process.env.CI) {
      await pages[1].locator(".quick-panel").evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished));
      });
      await pages[1].screenshot({ path: "artifacts/chat-panel.png" });
    }
    await pages[1].getByText("这张牌要等全村签字吗？").tap();
    await expect(pages[0].getByLabel("同桌弹幕")).toContainText(
      "这张牌要等全村签字吗？",
    );
    await pages[2].getByRole("button", { name: "快捷消息" }).tap();
    await pages[2].getByText("这手打得漂亮！").tap({ timeout: 5000 });
    await expect(pages[0].getByLabel("同桌弹幕")).toContainText(
      "这手打得漂亮！",
    );
    if (!process.env.CI) {
      await pages[0].waitForTimeout(1250);
      await pages[0].screenshot({ path: "artifacts/chat-desktop.png" });
      await pages[2].screenshot({ path: "artifacts/chat-compact.png" });
    }
    expect(f.view(0).hand).toEqual(before.hand);
    expect(f.view(0).version).toEqual(before.version);
    for (const p of pages) {
      const bar = p.locator(".bottom-bar");
      expect(
        await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
    }
    await pages[0].reload();
    await expect(pages[0].getByLabel("给同桌发消息")).toHaveAttribute(
      "placeholder",
      "发弹幕…",
    );
    await expect(pages[0].locator(".chat-bubble")).toHaveCount(0);
    await expect(pages[2].locator(".chat-bubble")).toHaveCount(0, {
      timeout: 12000,
    });
  } finally {
    await Promise.all(pages.map((p) => p.close()));
    await f.close();
  }
});
test("development scene: a held rack tile cannot turn into a discard, even across a pause or a second contact", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const box = await interactiveScene(page);
  const from = project(box, 0, 8),
    to = project(box, 1.2, 1.3, 0.48);
  const set = async (turnId: string, turnIndex: number, paused = false) =>
    page.evaluate(
      (data) => {
        const w = window as any;
        w.testScene.update({ ...w.testState, ...data });
      },
      { turnId, turnIndex, paused },
    );
  const idle = () =>
    page.waitForFunction(() => !(window as any).testScene.frame);
  const begin = async () => {
    await idle();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 });
  };
  const hint = page.locator(".drag-label");
  const safe = async () => {
    await idle();
    await expect(hint).toBeHidden();
    expect(
      await page.evaluate(() => (window as any).testCommand),
    ).toBeUndefined();
  };
  await set("them", 10);
  await begin();
  await expect(hint).toContainText("只能理牌");
  await set("me", 11);
  await expect(hint).toContainText("重新拿牌");
  await page.mouse.up();
  await safe();
  await begin();
  await expect(hint).toContainText("松手打出");
  await set("me", 11, true);
  await set("me", 11, false);
  await page.mouse.up();
  await safe();
  await begin();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await safe();
  await begin();
  await expect(hint).toContainText("松手打出");
  await page.evaluate(() => (window as any).testScene.setActive(true, true));
  await expect(hint).toBeHidden();
  await page.evaluate(() => (window as any).testScene.setActive(true, false));
  await page.mouse.up();
  await safe();
  await begin();
  await page.evaluate(() => {
    const menu = document.createElement("button");
    menu.textContent = "邀请好友";
    document.body.append(menu);
    menu.focus();
    menu.remove();
  });
  await page.mouse.up();
  await safe();
  await page.evaluate(() => {
    const w = window as any;
    w.testScene.update({ ...w.testState, turnIndex: 11, pendingAction: true });
  });
  await begin();
  await expect(hint).toContainText("等待确认");
  await set("me", 11);
  await page.mouse.up();
  await safe();
  const cdp = await page.context().newCDPSession(page);
  const first = { id: 1, ...to },
    second = { id: 2, ...project(box, 2.95, 1.35, 0.48) };
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ id: 1, ...from }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [first],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [first, second],
  });
  await expect(hint).toContainText("松手打出");
  await set("me", 13);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
  await safe();
  await begin();
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).testCommand)).toMatchObject({
    type: "discard",
    turnIndex: 13,
  });
  await page.evaluate(() => (window as any).testScene.dispose());
});

test("table actions: timed choices stay visible, keep chat drafts and survive slow rack acknowledgements", async ({
  page,
  hasTouch,
}) => {
  const positions = JSON.parse(
    (await import("node:fs")).readFileSync(
      "client/preview/positions.json",
      "utf8",
    ),
  ) as Snapshot[];
  const last = positions.at(-1)!;
  const s = {
    ...last,
    code: "168888",
    version: 111,
    capacity: 4,
    hostId: last.myId,
    turnIndex: 32,
    ackCount: 4,
    roundNumber: 3,
    remaining: 43,
    commitment: null,
    audit: null,
    allOfflineSince: null,
    turnId: "p3",
    players: last.players.map((p, i) => ({
      ...p,
      name: ["瓯江慢慢打", "阿舟", "小鹿", "江心屿边一起喝茶的老朋友"][i],
      ready: false,
      rolls: [],
      online: true,
    })),
    game: {
      ...last.game,
      mode: "wenzhou",
      base: 2,
      streak: 1,
      circle: 1,
      matchEnded: false,
      totals: [8, 5, -6, -7],
      wild: "p4",
      luckyDice: [3, 5],
      options: [],
      response: null,
      revision: 32,
      settlement: null,
      win: null,
    },
  } as unknown as Snapshot;
  // An intentionally dense synthetic offer. Keep the feed and the face
  // on the felt consistent with the action bar in layout captures.
  const offerTile = s.publicTiles.at(-1)!;
  offerTile.kind = "m5";
  s.game!.motions = [
    {
      kind: "discard",
      seat: 3,
      id: 56,
      tile: { id: offerTile.id, kind: "m5" },
    },
  ];
  const { reorderHand } = await import("../shared/hand-row");
  const changes: {
    type: string;
    requestId: string;
    tileId: string;
    x: number;
    optionId: string;
    revision: number;
  }[] = [];
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let emit!: (data: unknown) => void;
  const send = () =>
    emit({ type: "snapshot", snapshot: { ...s, version: ++s.version } });
  const ack = (requestId: string) => emit({ type: "ack", requestId });
  await page.routeWebSocket("**/ws", (ws) => {
    emit = (v) => ws.send(JSON.stringify(v));
    ws.onMessage((v) => {
      const m = JSON.parse(String(v));
      if (m.type === "resume") {
        emit({ type: "session", code: s.code, playerId: s.myId });
        send();
        ack(m.requestId);
      } else changes.push(m);
    });
  });
  await page.routeWebSocket("**/ws/chat", (ws) =>
    ws.onMessage(() => ws.send('{"type":"ready"}')),
  );
  await page.addInitScript(() => {
    localStorage.setItem(
      "oujian.session.v1",
      JSON.stringify({ code: "168888", name: "玩家", token: "d".repeat(64) }),
    );
    localStorage.setItem("oujian.economy", "1");
    const a = window as any;
    a.clips = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      a.clips.push({
        at: args[1],
        length: args[2],
        frames: this.buffer?.length,
      });
      return start.apply(this, args);
    };
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const tap = async (name: string) => {
    if (hasTouch) await button(name).tap();
    else await button(name).click();
  };
  await expect(page.getByTestId("hand-count")).toBeVisible();
  await expect(page.locator(".table-canvas canvas")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 45000 },
  );
  const clips = () =>
    page.evaluate(
      () =>
        (window as any).clips as {
          at: number;
          length: number;
          frames: number;
        }[],
    );
  for (const width of [940, 744, 1366, 1180]) {
    await page.setViewportSize({ width, height: width === 1180 ? 820 : 625 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const status = document
            .querySelector(".turn-status strong")!
            .getBoundingClientRect();
          const rack = document
            .querySelector(".bottom-actions button")!
            .getBoundingClientRect();
          return status.right < rack.left && rack.right <= innerWidth;
        }),
      )
      .toBe(true);
  }
  await tap("关闭音效");
  await expect(button("开启音效")).toBeVisible();
  await tap("开启音效");
  await tap("展开手牌操作");
  const tile = s.hand[4];
  const choice = page.locator(`[data-tile-id="${tile.id}"]`);
  if (hasTouch) await choice.tap();
  else await choice.click();
  await tap("向右移动");
  await tap("关闭手牌操作");
  await tap("展开手牌操作");
  await page.keyboard.press("ArrowRight");
  await tap("向右移动");
  await expect.poll(() => changes.length).toBe(3);
  expect(changes.map((m) => m.x)).toEqual(s.hand.slice(5, 8).map((t) => t.x));
  await expect(page.getByTestId("selection-position")).toContainText("第 8 张");
  for (const m of changes.splice(0)) {
    reorderHand(s.hand, m.tileId, m.x);
    send();
    ack(m.requestId);
  }
  await expect(page.getByTestId("selection-position")).toContainText("第 8 张");
  await expect(page.locator(".tile-buttons button").nth(7)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const at = async (index: number) => {
    const b = (await page
      .locator(".tile-buttons button")
      .nth(index)
      .boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const first = await at(7),
    lastSlot = await at(14);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(lastSlot.x, lastSlot.y, { steps: 5 });
  await expect(page.getByTestId("selection-position")).toContainText(
    "第 15 张",
  );
  await expect(page.locator(".tile-buttons [data-shift=left]")).toHaveCount(7);
  expect(changes).toHaveLength(0);
  await page.screenshot({ path: "artifacts/rack-insertion.png", scale: "css" });
  await page.mouse.up();
  await expect.poll(() => changes.length).toBe(1);
  expect(changes[0]).toMatchObject({
    type: "moveHand",
    roundId: s.roundId,
    tileId: tile.id,
    x: s.hand[14].x,
  });
  const moved = changes.shift()!;
  reorderHand(s.hand, moved.tileId, moved.x);
  send();
  ack(moved.requestId);
  await expect(page.locator(".tile-buttons button").nth(14)).toHaveAttribute(
    "data-tile-id",
    tile.id,
  );
  await page.mouse.move(lastSlot.x, lastSlot.y);
  await page.mouse.down();
  await page.mouse.move(first.x, first.y, { steps: 3 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".hand-tray")).toHaveCount(0);
  await tap("展开手牌操作");
  await expect(page.getByTestId("selection-position")).toContainText(
    "第 15 张",
  );
  expect(changes).toHaveLength(0);
  await tap("关闭手牌操作");
  const chat = page.getByLabel("给同桌发消息");
  await chat.fill("这句还没写完");
  await tap("快捷消息");
  await expect(page.getByRole("region", { name: "快捷消息" })).toBeVisible();
  s.turnId = s.myId;
  s.turnIndex++;
  send();
  await expect(page.getByRole("region", { name: "快捷消息" })).toHaveCount(0);
  await expect(chat).toHaveValue("这句还没写完");
  await tap("邀请好友");
  await expect(page.getByLabel("邀请链接")).toBeVisible();
  const options = [
    ["win"],
    ["pung", "m5", "m5"],
    ["kong", "m5", "m5", "m5"],
    ["chow", "m3", "m4"],
    ["chow", "m4", "m6"],
    ["chow", "m6", "m7"],
    ["pass"],
  ] as const;
  const mixed = [
    ["win"],
    ["pung", "m5", "m5"],
    ["pung", "m5", "z7"],
    ["pung", "z7", "z7"],
    ["kong", "m5", "m5", "z7"],
    ["kong", "m5", "z7", "z7"],
    ["kong", "z7", "z7", "z7"],
    ["chow", "m3", "m4"],
    ["chow", "m4", "m6"],
    ["chow", "m6", "m7"],
    ["pass"],
  ] as const;
  function offer(rob: boolean) {
    s.turnId = "p3";
    s.turnIndex++;
    const g = s.game!;
    g.phase = "response";
    g.revision = s.turnIndex;
    g.response = {
      source: 3,
      kind: rob ? "robKong" : "discard",
      tile: { id: "offer" + s.turnIndex, kind: "m5" },
      remainingMs: 9750,
      answered: false,
    };
    g.options = options
      .filter(([t]) => !rob || t === "pass" || t === "win")
      .map(([type, ...kinds], i) => ({
        id: type + i,
        type,
        kinds,
        tileIds: [],
      }));
    send();
  }
  offer(false);
  await expect(page.getByLabel("邀请链接")).toHaveCount(0);
  await expect(button("邀请好友")).toBeDisabled();
  await expect(button("胡")).toBeEnabled();
  async function checkChoices(count: number, width: number, height: number) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".claim-bar button")).toHaveCount(count);
    await page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    });
    const missed = await page
      .locator(".claim-bar button")
      .evaluateAll((buttons) =>
        buttons
          .filter((b) => {
            const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(
              r.x + r.width / 2,
              r.y + r.height / 2,
            );
            return (
              r.left < 0 ||
              r.right > innerWidth + 0.5 ||
              r.bottom > innerHeight + 0.5 ||
              r.height < 42 ||
              !b.contains(hit)
            );
          })
          .map((b) => b.getAttribute("aria-label")),
      );
    expect(missed, "every action must be tappable at " + width).toEqual([]);
    const fits = await page
      .locator(".claim-choices")
      .evaluate(
        (x) =>
          x.scrollWidth <= x.clientWidth + 1 &&
          x.scrollHeight <= x.clientHeight + 1,
      );
    expect(fits, "visible actions at " + width).toBe(true);
    if (width === 1180 || width === 844)
      await page.screenshot({
        path: "artifacts/choices-" + count + "-" + width + ".png",
        scale: "css",
      });
  }
  const screens = [
    [1180, 820],
    [1024, 768],
    [1366, 768],
    [844, 390],
    [667, 375],
  ] as const;
  for (const [w, h] of screens) await checkChoices(7, w, h);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect
    .poll(async () => (await clips()).filter((c) => c.at === 0.39).length)
    .toBeGreaterThan(0);
  expect((await clips()).every((c) => c.frames > 90000)).toBeTruthy();
  const hitCount = (await clips()).length;
  // Withhold all incoming packets beyond a short sample. The display
  // can count down locally, but only the server may pass for a player.
  s.game!.response!.remainingMs = 475;
  send();
  await expect(page.getByRole("timer")).toContainText("等结果");
  await expect(button("过")).toBeDisabled();
  expect(changes).toHaveLength(0);
  s.paused = true;
  s.game!.response!.remainingMs = 2950;
  send();
  await expect(button("过")).toBeDisabled();
  await expect(page.getByRole("timer")).toContainText("暂停");
  s.paused = false;
  send();
  await expect(page.getByRole("timer")).toContainText("3");
  await tap("吃 四万、六万");
  await expect.poll(() => changes.length).toBe(1);
  await expect(page.getByRole("timer")).toContainText("确认中");
  await expect(button("过")).toBeDisabled();
  expect(changes[0]).toMatchObject({
    optionId: "chow4",
    roundId: s.roundId,
    revision: s.game!.revision,
  });
  expect((await clips()).length).toBe(hitCount);
  s.game!.options = [];
  s.game!.response!.answered = true;
  send();
  ack(changes.shift()!.requestId);
  await expect(page.getByText("已选吃，等其他家")).toBeVisible();
  await expect(chat).toHaveValue("这句还没写完");
  await tap("视角");
  await tap("沉浸牌桌");
  await expect(page.locator(".immersive-turn")).toContainText("已选吃");
  const beforePause = (await clips()).length;
  s.paused = true;
  s.game!.wild = "m5";
  offer(false);
  s.game!.options = mixed.map(([type, ...kinds], i) => ({
    type,
    id: type + i,
    kinds,
    tileIds: [],
  }));
  send();
  await expect(button("过")).toBeDisabled();
  expect((await clips()).length).toBe(beforePause);
  s.paused = false;
  send();
  await expect(button("过")).toBeEnabled();
  await expect.poll(async () => (await clips()).length).toBe(beforePause + 2);
  for (const [w, h] of screens) await checkChoices(11, w, h);
  await page.setViewportSize({ width: 1180, height: 820 });
  await tap("明杠 五万、白板、白板");
  await expect.poll(() => changes.length).toBe(1);
  expect(changes[0].optionId).toBe("kong5");
  s.game!.options = [];
  s.game!.response!.answered = true;
  send();
  ack(changes.shift()!.requestId);
  await expect(page.locator(".immersive-turn")).toContainText("已选明杠");
  await tap("显示操作栏");
  await tap("牌墙校验");
  await expect(page.getByRole("dialog")).toBeVisible();
  await tap("关闭校验");
  await tap("关闭音效");
  const prior = await clips();
  await tap("牌墙校验");
  offer(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button("胡")).toBeEnabled();
  await tap("过");
  await expect.poll(() => changes.length).toBe(1);
  expect(changes[0].optionId).toBe("pass1");
  expect(await clips()).toEqual(prior);
  expect(
    await page.evaluate(() => localStorage.getItem("oujian.table-volume")),
  ).toBe("0");
  expect(errors).toEqual([]);
});
