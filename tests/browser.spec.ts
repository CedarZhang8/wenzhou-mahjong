import { test, expect } from "@playwright/test";
import * as THREE from "three";
import type { Snapshot } from "../shared/protocol";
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
  camera.position.set(0, 11, 18);
  camera.lookAt(0, 0, 0.8);
  camera.updateMatrixWorld();
  const p = new THREE.Vector3(x, y, z).project(camera);
  return {
    x: box.x + ((p.x + 1) * box.width) / 2,
    y: box.y + ((1 - p.y) * box.height) / 2,
  };
}
test("three browsers: fixed deal, real mouse drag/discard, multi-touch cancel, refresh recovery and layouts", async ({
  browser,
}) => {
  const contexts = await Promise.all(
    [0, 1, 2].map((i) =>
      browser.newContext({
        viewport:
          i === 2 ? { width: 1180, height: 820 } : { width: 1440, height: 960 },
        hasTouch: i === 2,
        isMobile: i === 2,
        deviceScaleFactor: 1,
      }),
    ),
  );
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  const states: Snapshot[] = [];
  const errors: string[] = [];
  const pending = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const [i, p] of pages.entries()) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("websocket", (ws) => {
      ws.on("framesent", (frame) => {
        try {
          const m = JSON.parse(String(frame.payload));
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
    await pages[0].getByLabel("你的称呼").fill("林间");
    await pages[0].getByRole("button", { name: "三人" }).click();
    await pages[0]
      .getByRole("button", { name: "创建房间", exact: true })
      .click();
    await expect(pages[0].getByTestId("room-code")).toBeVisible();
    const code = await pages[0].getByTestId("room-code").innerText();
    for (let i = 1; i < 3; i++) {
      await pages[i].goto(`/?room=${code}`);
      await pages[i].getByLabel("你的称呼").fill(["", "听雨", "知秋"][i]);
      await pages[i]
        .getByRole("button", { name: "加入房间", exact: true })
        .click();
    }
    for (const p of pages) {
      await expect(
        p.getByRole("button", { name: "准备", exact: true }),
      ).toBeVisible();
      await p.getByRole("button", { name: "准备", exact: true }).click();
    }
    for (const p of pages) {
      await expect(
        p.getByRole("button", { name: "掷骰换座", exact: true }),
      ).toBeVisible();
      await p.getByRole("button", { name: "掷骰换座", exact: true }).click();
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
    await dealer.getByRole("button", { name: "掷骰开牌", exact: true }).click();
    for (const p of pages)
      await expect(p.getByTestId("hand-count")).toContainText(/1[67]/);
    const commitment = states[0].commitment;
    expect(states.every((s) => s.commitment === commitment)).toBeTruthy();
    // Native pointer drag on an actual 3D tile; network snapshots are the observable server result.
    await dealer.waitForTimeout(1000);
    let box = (await dealer.locator("canvas").boundingBox())!;
    const original = { ...states[dealerIndex].hand[4] };
    let from = project(box, original.x, original.z),
      to = project(box, original.x + 0.25, 7.2);
    await dealer.mouse.move(from.x, from.y);
    await dealer.mouse.down();
    await dealer.mouse.move(to.x, to.y, { steps: 12 });
    await dealer.mouse.up();
    await expect
      .poll(() => states[dealerIndex].hand.find((t) => t.id === original.id)?.z)
      .toBeLessThan(7.7);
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
      ...project(box, t.x, 7.1),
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
        .poll(() => states[2].hand.find((h) => h.id === t.id)?.z)
        .toBeLessThan(7.7);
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
    // Discard by dragging the dealer's physical tile into the public area. Everybody sees the same object and pose.
    box = (await dealer.locator("canvas").boundingBox())!;
    const discarded = states[dealerIndex].hand[7];
    from = project(box, discarded.x, discarded.z);
    to = project(box, 1, 1);
    await dealer.mouse.move(from.x, from.y);
    await dealer.mouse.down();
    await dealer.mouse.move(to.x, to.y, { steps: 18 });
    await dealer.mouse.up();
    for (let i = 0; i < 3; i++)
      await expect
        .poll(() => states[i].publicTiles.some((t) => t.id === discarded.id))
        .toBeTruthy();
    expect(states[0].publicTiles).toEqual(states[1].publicTiles);
    expect(states[1].publicTiles).toEqual(states[2].publicTiles);
    expect(states[0].remaining).toBe(78);
    expect(states[0].commitment).toBe(commitment);
    await pages[0].setViewportSize({ width: 1536, height: 1024 });
    await pages[0].waitForTimeout(500);
    await pages[0].screenshot({ path: "artifacts/table-desktop.png" });
    await ipad.screenshot({ path: "artifacts/table-ipad.png" });
    for (const p of [pages[0], ipad])
      expect(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy();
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
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
