import {
  tableRow,
  rackIndex,
  WALL_SCALE,
  WALL_Z,
  wallStackX,
  NEAR_RACK,
} from "../shared/hand-row";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { diceTexture } from "./tiles";
import { TileBatch } from "./tile-batch";
import { frameTable } from "./camera";
import { makeTable } from "./table-model";
import type { Snapshot, Pose } from "../shared/protocol";
type Item = {
  id: string;
  kind?: string;
  type: "hand" | "public" | "wall" | "other" | "meld" | "indicator";
  x: number;
  z: number;
  angle: number;
  y: number;
  flat: boolean;
  hidden?: boolean;
  owner?: string;
  scale?: number;
};
type Drag = {
  id: string;
  pointer: number;
  offset: THREE.Vector3;
  pose: Pose;
  type: "hand" | "public";
  lastSent: number;
  startX: number;
  startY: number;
  moved: boolean;
};
export type SceneCommand = (
  c: Record<string, unknown>,
  onResult?: (ok: boolean) => void,
) => void;
export class TableScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 150);
  private factory: TileBatch;
  private table: ReturnType<typeof makeTable>;
  private zoom = 98;
  private visualKey = "";
  private reorders = new Set<Drag>();
  private preview = new Map<string, number>();
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private disposed = false;
  private meshes = new Map<string, THREE.Group>();
  private items = new Map<string, Item>();
  private drags = new Map<number, Drag>();
  private active = false;
  setActive(active: boolean) {
    this.active = active;
    if (!active) this.cancelAll();
  }
  private snapshot: Snapshot | null = null;
  private drops = new Map<string, Pose>();
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.52);
  private frame = 0;
  private animateUntil = 0;
  private lastRender = 0;
  private invalidate = (duration = 350) => {
    if (this.disposed || document.hidden) return;
    this.animateUntil = Math.max(
      this.animateUntil,
      performance.now() + (this.reduced.matches ? 0 : duration),
    );
    if (!this.frame) this.frame = requestAnimationFrame(this.animate);
  };
  private observer: ResizeObserver;
  private dice = new THREE.Group();
  private lastDice = "";
  private diceRollAt = 0;
  private selected: string | null = null;
  private pitch = 33;
  private flights = new Map<
    string,
    { from: THREE.Vector3; started: number; duration: number; deal?: boolean }
  >();
  private ghosts: {
    mesh: THREE.Group;
    from: THREE.Vector3;
    to: THREE.Vector3;
    started: number;
    target: string;
  }[] = [];
  private lastMotion = 0;
  private drawn: string | null = null;
  private drawTimer?: ReturnType<typeof setTimeout>;
  private lastDiscard: { id: string; at: number } | null = null;
  constructor(
    private host: HTMLDivElement,
    private send: SceneCommand,
    private select: (id: string | null) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setClearColor(0, 0);
    this.renderer.domElement.setAttribute("aria-label", "可拖动的三维麻将桌");
    this.renderer.domElement.setAttribute("role", "img");
    this.host.append(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xfff6e9, 0x603e2b, 1.9));
    const key = new THREE.DirectionalLight(0xffedca, 2);
    key.position.set(-4, 9, 6);
    this.scene.add(key);
    this.table = makeTable(() => this.invalidate(0));
    this.factory = new TileBatch(this.scene, () => this.invalidate(0));
    this.scene.add(this.table.mesh, this.dice);
    const canvas = this.renderer.domElement;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", this.down);
    canvas.addEventListener("pointermove", this.move);
    canvas.addEventListener("pointerup", this.up);
    canvas.addEventListener("pointercancel", this.cancel);
    canvas.addEventListener("lostpointercapture", this.cancel);
    canvas.addEventListener("contextmenu", this.context);
    window.addEventListener("blur", this.cancelAll);
    document.addEventListener("visibilitychange", this.visibility);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.update(null);
  }
  private context = (e: Event) => e.preventDefault();
  private seat() {
    return (
      this.snapshot?.players.find((p) => p.id === this.snapshot?.myId)?.seat ??
      0
    );
  }
  private rotate(x: number, z: number, a: number) {
    return {
      x: x * Math.cos(a) - z * Math.sin(a),
      z: x * Math.sin(a) + z * Math.cos(a),
    };
  }
  private toLocal(x: number, z: number) {
    return this.rotate(x, z, (-this.seat() * Math.PI) / 2);
  }
  private toWorld(x: number, z: number) {
    return this.rotate(x, z, (this.seat() * Math.PI) / 2);
  }
  private resize() {
    this.invalidate();
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    frameTable(this.camera, w, h, this.pitch, this.zoom);
  }
  setView(pitch: number, zoom = 98) {
    this.cancelAll();
    this.pitch = Math.max(25, Math.min(80, pitch));
    this.zoom = Math.max(75, Math.min(100, zoom));
    frameTable(
      this.camera,
      this.host.clientWidth,
      this.host.clientHeight,
      this.pitch,
      this.zoom,
    );
    this.invalidate();
  }
  private wallPoint(index: number) {
    const side = Math.floor(index / 32),
      stack = Math.floor((index % 32) / 2);
    const p = this.rotate(wallStackX(stack), WALL_Z, (side * Math.PI) / 2),
      q = this.toLocal(p.x, p.z);
    return new THREE.Vector3(q.x, 0.75, q.z);
  }
  private handPoint(seat: number, x = 0) {
    const p = this.rotate(x, 8, ((seat - this.seat()) * Math.PI) / 2);
    return new THREE.Vector3(p.x, 0.75, p.z);
  }
  setSelection(id: string | null) {
    this.invalidate();
    this.selected = id;
  }
  update(snapshot: Snapshot | null) {
    const previous = this.snapshot;
    const changedRound = previous?.roundId !== snapshot?.roundId;
    if (changedRound) {
      this.lastMotion = 0;
      this.lastDiscard = null;
      this.drawn = null;
      clearTimeout(this.drawTimer);
      this.cancelAll();
      this.flights.clear();
      this.lastDice = "";
      this.drops.clear();
      this.ghosts = [];
    }
    this.snapshot = snapshot;
    // Timer ticks and connection status updates don't change any physical tile.
    const key3d = snapshot
      ? JSON.stringify([
          snapshot.roomId,
          snapshot.roundId,
          snapshot.phase,
          this.seat(),
          snapshot.players.map((p) => [p.seat, p.handCount]),
          snapshot.wallPositions,
          snapshot.hand,
          snapshot.publicTiles,
          snapshot.game?.melds,
          snapshot.game?.indicator,
          snapshot.game?.motions.at(-1)?.id,
          snapshot.dice,
        ])
      : "menu";
    if (key3d === this.visualKey) return;
    this.visualKey = key3d;
    this.invalidate();

    const restoring = !previous?.roundId && snapshot?.phase !== "committed";
    const motions = (snapshot?.game?.motions ?? []).filter(
      (m) => m.id > this.lastMotion,
    );
    for (const m of motions) {
      this.lastMotion = Math.max(this.lastMotion, m.id);
      if (
        m.kind === "draw" &&
        snapshot &&
        snapshot.players.find((p) => p.seat === m.seat)?.id !== snapshot.myId &&
        m.position !== undefined &&
        previous?.roundId === snapshot.roundId
      ) {
        const player = snapshot.players.find((p) => p.seat === m.seat)!;
        const from = this.wallPoint(m.position),
          to = this.handPoint(
            m.seat,
            tableRow(
              player.handCount,
              (snapshot.game?.melds ?? [])
                .filter((group) => group.seat === m.seat)
                .map((m) => m.tiles.length),
            ).hand.at(-1),
          );
        const mesh = this.factory.make();
        mesh.rotation.y = (-(m.seat - this.seat()) * Math.PI) / 2;
        mesh.position.copy(from);

        this.invalidate(700);
        this.ghosts.push({
          mesh,
          from,
          to,
          started: performance.now(),
          target: `other-${player.id}-${player.handCount - 1}`,
        });
      }
    }
    const next: Item[] = [];
    // Four physical walls, independent of number of participating players.
    const positions = snapshot?.wallPositions.length
      ? snapshot.wallPositions
      : snapshot?.phase === "playing" || snapshot?.phase === "exhausted"
        ? []
        : Array.from({ length: 128 }, (_, i) => i);
    for (const index of positions) {
      const side = Math.floor(index / 32),
        stack = Math.floor((index % 32) / 2),
        layer = 1 - (index % 2);
      const p = this.rotate(wallStackX(stack), WALL_Z, (side * Math.PI) / 2);
      const q = this.toLocal(p.x, p.z);
      next.push({
        id: `wall-${index}`,
        type:
          snapshot?.game?.indicator?.position === index ? "indicator" : "wall",
        kind:
          snapshot?.game?.indicator?.position === index
            ? snapshot.game.indicator.tile.kind
            : undefined,
        ...q,
        angle: (side * Math.PI) / 2 - (this.seat() * Math.PI) / 2,
        y: (0.25 + layer * 0.485) * WALL_SCALE,
        flat: true,
        hidden: snapshot?.game?.indicator?.position !== index,
        scale: WALL_SCALE,
      });
    }
    if (snapshot) {
      for (const t of snapshot.hand)
        next.push({ ...t, type: "hand", y: 0.63, z: NEAR_RACK, flat: false });
      for (const t of snapshot.publicTiles) {
        const p = this.toLocal(t.x, t.z);
        next.push({
          ...t,
          ...p,
          type: "public",
          owner: t.ownerId,
          angle: t.angle - (this.seat() * Math.PI) / 2,
          y: 0.28,
          flat: true,
        });
      }
      const rows = new Map(
        snapshot.players.map(({ seat, handCount }) => [
          seat,
          tableRow(
            handCount,
            (snapshot.game?.melds ?? [])
              .filter((m) => m.seat === seat)
              .map((m) => m.tiles.length),
          ),
        ]),
      );
      const rowFor = (seat: number) => rows.get(seat)!;
      const groupIndices = new Map<number, number>();
      for (const meld of snapshot.game?.melds ?? []) {
        const group = groupIndices.get(meld.seat) ?? 0;
        meld.tiles.forEach((tile, i) => {
          const pos = this.rotate(
            rowFor(meld.seat).melds[group][i],
            8,
            ((meld.seat - this.seat()) * Math.PI) / 2,
          );
          next.push({
            id: tile?.id ?? `concealed-${meld.seat}-${group}-${i}`,
            kind: tile?.kind,
            type: "meld",
            ...pos,
            angle: ((meld.seat - this.seat()) * Math.PI) / 2,
            y: 0.18,
            flat: true,
            hidden: !tile,
            scale: 0.69,
          });
        });
        groupIndices.set(meld.seat, group + 1);
      }
      for (const player of snapshot.players) {
        if (player.id === snapshot.myId) continue;
        for (let i = 0; i < player.handCount; i++) {
          const p = this.rotate(
            rowFor(player.seat).hand[i],
            8,
            (player.seat * Math.PI) / 2,
          );
          const q = this.toLocal(p.x, p.z);
          next.push({
            id: `other-${player.id}-${i}`,
            type: "other",
            ...q,
            angle: ((player.seat - this.seat()) * Math.PI) / 2,
            y: 0.63,
            flat: false,
            hidden: true,
          });
        }
      }
    }
    const anonymous = next.filter(
      (item) => item.type === "wall" || item.type === "other",
    );
    this.factory.beginStatic();
    const dummy = new THREE.Object3D();
    for (let i = 0; i < anonymous.length; i++) {
      const item = anonymous[i];
      dummy.position.set(item.x, item.y, item.z);
      dummy.rotation.set(0, -item.angle, 0);
      dummy.scale.setScalar(item.scale ?? 1);
      if (item.flat) dummy.rotateX(Math.PI / 2);
      if (!this.ghosts.some((g) => g.target === item.id))
        this.factory.add(dummy);
    }
    this.factory.endStatic();
    const interactive = next.filter(
      (item) =>
        item.type === "hand" ||
        item.type === "public" ||
        item.type === "meld" ||
        item.type === "indicator",
    );
    const previousItems = this.items;
    this.items = new Map(interactive.map((item) => [item.id, item]));
    for (const id of this.meshes.keys())
      if (!this.items.has(id)) {
        this.meshes.delete(id);
        this.drops.delete(id);
        this.flights.delete(id);
        for (const [pointer, drag] of this.drags)
          if (drag.id === id) this.drags.delete(pointer);
      }
    let dealIndex = 0;
    for (const item of interactive) {
      if (!this.meshes.has(item.id)) {
        const mesh = this.factory.make(item.kind);
        mesh.userData.id = item.id;
        mesh.traverse((child) => (child.userData.id = item.id));
        mesh.position.set(item.x, item.y, item.z);
        this.meshes.set(item.id, mesh);
      }
      const mesh = this.meshes.get(item.id)!;
      const old = previousItems.get(item.id);
      const dropped = this.drops.has(item.id) && item.type !== "hand";
      if (dropped) {
        this.drops.delete(item.id);
        this.flights.delete(item.id);
        mesh.position.set(item.x, item.y, item.z);
      }
      if (
        snapshot &&
        !restoring &&
        snapshot.phase === "playing" &&
        (!old || old.type !== item.type) &&
        item.type !== "indicator" &&
        !dropped
      ) {
        let deal = false;
        let from = old
          ? mesh.position.clone()
          : new THREE.Vector3(item.x, item.y, item.z);
        if (item.type === "hand" && !old) {
          const draw = motions.find(
            (m) => m.kind === "draw" && m.tile?.id === item.id,
          );
          if (!draw && previous?.phase === "committed") {
            // Turn up the dealt row in place. Starting 17 opaque tiles at
            // the same cut point would hide the faces inside one another.
            deal = true;
            from.y = 0.25;
          } else from = this.wallPoint(draw?.position ?? snapshot.cut ?? 0);
          if (draw) {
            this.drawn = item.id;
            clearTimeout(this.drawTimer);
            this.drawTimer = setTimeout(() => {
              this.drawn = null;
              this.invalidate();
            }, 1900);
          }
        } else if (item.type === "public") {
          if (!old)
            from = this.handPoint(
              snapshot.players.find((p) => p.id === item.owner)?.seat ?? 0,
            );
          this.lastDiscard = { id: item.id, at: performance.now() };
        }
        this.invalidate(item.type === "public" ? 920 : 700);
        this.flights.set(item.id, {
          from,
          deal,
          started: performance.now() + (deal ? dealIndex++ * 18 : 0),
          duration: deal ? 370 : item.type === "public" ? 310 : 650,
        });
      }
      mesh.scale.setScalar(item.scale ?? 1);
      mesh.userData.type = item.type;
    }
    if (snapshot?.phase === "exhausted") {
      this.flights.clear();
      this.ghosts = [];
      this.drawn = null;
    }
    this.previewRow();
    this.renderer.domElement.setAttribute("aria-busy", "true");
    const key = snapshot?.dice?.join(",") ?? "";
    if (key !== this.lastDice) {
      this.lastDice = key;
      this.diceRollAt = restoring ? -1000 : performance.now();
      this.invalidate(900);
      this.clearDice();
      if (snapshot?.dice)
        snapshot.dice.forEach((d, i) => {
          const adjacent = [1, 2, 3, 4, 5, 6].filter(
            (n) => n !== d && n !== 7 - d,
          );
          const sides = [
            adjacent[0],
            7 - adjacent[0],
            d,
            7 - d,
            adjacent[1],
            7 - adjacent[1],
          ];
          const materials = sides.map(
            (n) =>
              new THREE.MeshStandardMaterial({
                map: diceTexture(n),
                roughness: 0.4,
              }),
          );
          const geo = new RoundedBoxGeometry(0.62, 0.62, 0.62, 3, 0.08);
          const die = new THREE.Mesh(geo, materials);
          die.castShadow = true;
          die.position.set(-0.46 + i * 0.9, 0.36, -0.25);
          die.rotation.set(0.04, i * 0.45 - 0.18, 0);
          this.dice.add(die);
        });
    }
  }
  private clearDice() {
    for (const child of [...this.dice.children]) {
      const m = child as THREE.Mesh;
      m.geometry.dispose();
      for (const mat of m.material as THREE.MeshStandardMaterial[]) {
        mat.map?.dispose();
        mat.dispose();
      }
      this.dice.remove(child);
    }
  }
  private project(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      ),
      this.camera,
    );
    return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
  }
  private down = (e: PointerEvent) => {
    if (!this.active || e.button !== 0 || this.snapshot?.phase !== "playing")
      return;
    this.project(e);
    const hits = this.ray.intersectObjects([...this.meshes.values()], true);
    const id = hits[0]?.object.userData.id as string | undefined;
    if (!id) {
      if (!this.drags.size) {
        this.select(null);
        this.setSelection(null);
      }
      return;
    }
    const item = this.items.get(id);
    if (
      !item ||
      this.drops.has(id) ||
      !["hand", "public"].includes(item.type) ||
      (item.type === "public" && item.owner !== this.snapshot.myId) ||
      [...this.drags.values()].some((d) => d.id === id)
    )
      return;
    const point = this.project(e);
    if (!point) return;
    this.selected = id;
    this.drawn = null;
    this.select(id);
    const offset = this.meshes.get(id)!.position.clone().sub(point);
    this.invalidate();
    this.drags.set(e.pointerId, {
      id,
      pointer: e.pointerId,
      offset,
      pose: { x: item.x, z: item.z, angle: item.angle },
      type: item.type as "hand" | "public",
      lastSent: 0,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    });
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grabbing";
    e.preventDefault();
  };
  private move = (e: PointerEvent, releasing = false) => {
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4
    )
      return;
    drag.moved = true;
    const point = this.project(e);
    if (!point) return;
    this.invalidate();
    // Keep the grab offset down the row, then put the tile's face directly
    // under the pointer once the player moves it into the discard area.
    const inRack = drag.type === "hand" && point.z + drag.offset.z >= 6.1;
    if (inRack || drag.type === "public") point.add(drag.offset);
    drag.pose.x = Math.max(-8.2, Math.min(8.2, point.x));
    drag.pose.z = inRack ? 8 : Math.max(-8.2, Math.min(8.2, point.z));
    if (drag.type === "hand") this.previewRow();
    const mesh = this.meshes.get(drag.id);
    if (mesh) {
      mesh.position.set(
        drag.pose.x,
        drag.type === "hand" && inRack ? 0.92 : 0.28,
        inRack ? NEAR_RACK : drag.pose.z,
      );
    }
    if (
      !releasing &&
      drag.type === "public" &&
      performance.now() - drag.lastSent > 90
    ) {
      this.sendDrag(drag, false);
      drag.lastSent = performance.now();
    }
    e.preventDefault();
  };
  private previewRow() {
    this.preview.clear();
    const hand = this.snapshot?.hand;
    if (!hand?.length || (!this.reorders.size && !this.drags.size)) return;
    const ids = hand.map((t) => t.id);
    for (const d of [...this.reorders, ...this.drags.values()]) {
      if (d.type !== "hand" || !d.moved || d.pose.z !== 8) continue;
      const index = ids.indexOf(d.id);
      if (index < 0) continue;
      const to = rackIndex(hand[0].x, ids.length, d.pose.x);
      ids.splice(index, 1);
      ids.splice(to, 0, d.id);
    }
    ids.forEach((id, i) => this.preview.set(id, hand[i].x));
  }
  private canDiscard() {
    const s = this.snapshot;
    return (
      !!s &&
      s.turnId === s.myId &&
      !s.paused &&
      (!s.game || s.game.phase === "turn") &&
      !this.drops.size
    );
  }
  private sendDrag(drag: Drag, final: boolean) {
    if (!this.active || !drag.moved) return;
    const { x, z, angle } = drag.pose;
    if (drag.type === "hand") {
      if (z === 8) {
        const hand = this.snapshot?.hand;
        if (
          !hand?.length ||
          (!this.reorders.size &&
            hand[rackIndex(hand[0].x, hand.length, x)].id === drag.id)
        )
          return;
        this.reorders.add(drag);
        this.send({ type: "moveHand", tileId: drag.id, x, z, angle }, () => {
          this.reorders.delete(drag);
          this.previewRow();
          this.invalidate();
        });
      } else if (final && this.canDiscard()) {
        const w = this.toWorld(x, z);
        if (Math.abs(w.x) <= 5.8 && Math.abs(w.z) <= 4.5) {
          this.drops.set(drag.id, { x, z, angle });
          this.flights.delete(drag.id);
          this.send(
            {
              type: "discard",
              tileId: drag.id,
              ...w,
              angle: angle + (this.seat() * Math.PI) / 2,
            },
            (ok) => {
              if (!ok) {
                this.drops.delete(drag.id);
                this.invalidate();
              }
            },
          );
        }
      }
    } else {
      const w = this.toWorld(x, z);
      if (Math.abs(w.x) <= 5.8 && Math.abs(w.z) <= 4.5)
        this.send({
          type: "movePublic",
          tileId: drag.id,
          ...w,
          angle: angle + (this.seat() * Math.PI) / 2,
        });
    }
  }
  private up = (e: PointerEvent) => {
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    this.invalidate();
    this.move(e, true);
    this.sendDrag(drag, true);
    this.drags.delete(e.pointerId);
    this.previewRow();
    if (this.renderer.domElement.hasPointerCapture(e.pointerId))
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grab";
  };
  private cancel = (e: PointerEvent) => {
    this.invalidate();
    this.drags.delete(e.pointerId);
    this.previewRow();
    this.renderer.domElement.style.cursor = "grab";
  };
  private cancelAll = () => {
    this.invalidate();
    this.drops.clear();
    for (const pointer of this.drags.keys())
      if (this.renderer.domElement.hasPointerCapture(pointer))
        this.renderer.domElement.releasePointerCapture(pointer);
    this.drags.clear();
    this.reorders.clear();
    this.preview.clear();
    this.renderer.domElement.style.cursor = "grab";
  };
  private visibility = () => {
    if (document.hidden) this.cancelAll();
    else this.invalidate();
  };
  private animate = () => {
    this.frame = 0;
    if (document.hidden || this.disposed) return;
    const now = performance.now(),
      finalFrame = now >= this.animateUntil;
    const seconds = this.lastRender ? (now - this.lastRender) / 1000 : 1 / 60;
    this.lastRender = now;
    const target = new THREE.Vector3();
    const dragging = new Map<string, Drag>();
    this.drags.forEach((d) => {
      if (d.moved) dragging.set(d.id, d);
    });
    for (const [id, mesh] of this.meshes) {
      const item = this.items.get(id)!;
      const drop = this.drops.get(id);
      if (drop) {
        mesh.position.set(drop.x, 0.28, drop.z);
        mesh.rotation.set(0, -drop.angle, 0);
        mesh.rotateX(-Math.PI / 2);
        continue;
      }
      let handTilt = ((-this.pitch * Math.PI) / 180) * 0.86;
      if (!dragging.has(id)) {
        const flight = this.flights.get(id),
          to = target.set(
            this.preview.get(id) ?? item.x,
            item.y +
              (item.type === "hand" &&
              (this.selected === id || this.drawn === id)
                ? 0.25
                : 0),
            item.z,
          );
        if (flight) {
          const t = this.reduced.matches
              ? 1
              : THREE.MathUtils.clamp(
                  (now - flight.started) / flight.duration,
                  0,
                  1,
                ),
            ease = t * t * (3 - 2 * t);
          mesh.position.copy(flight.from).lerp(to, ease);
          if (flight.deal) {
            handTilt = THREE.MathUtils.lerp(-Math.PI / 2, handTilt, ease);
            mesh.position.y += Math.sin(t * Math.PI) * 0.29;
          } else
            mesh.position.y +=
              Math.sin(t * Math.PI) *
              (item.type === "meld"
                ? 2.2
                : item.type === "public"
                  ? 1.45
                  : 1.2);
          if (t >= 1) this.flights.delete(id);
        } else
          mesh.position.lerp(to, finalFrame ? 1 : 1 - Math.exp(-seconds * 18));
      } else this.flights.delete(id);
      mesh.rotation.set(0, -item.angle, 0);
      const drag = dragging.get(id);
      if (item.flat || (drag?.type === "hand" && drag.pose.z !== 8))
        mesh.rotateX(item.hidden ? Math.PI / 2 : -Math.PI / 2);
      else if (item.type === "hand") mesh.rotateX(handTilt);
    }
    let landed = false;
    this.ghosts = this.ghosts.filter((g) => {
      const t = this.reduced.matches ? 1 : Math.min(1, (now - g.started) / 650);
      g.mesh.position.copy(g.from).lerp(g.to, t * t * (3 - 2 * t));
      g.mesh.position.y += Math.sin(t * Math.PI) * 1.3;
      if (t >= 1) {
        landed = true;
        return false;
      }
      return true;
    });
    if (landed) {
      this.visualKey = "";
      this.update(this.snapshot);
    }
    const targetZone = [...dragging.values()].some(
      (d) => d.type === "public" || this.canDiscard(),
    );
    this.table.setDropArea(targetZone, this.seat() % 2 !== 0);
    this.factory.begin();
    for (const [id, mesh] of this.meshes)
      this.factory.add(
        mesh,
        id === this.drawn ||
          id === this.selected ||
          (this.lastDiscard?.id === id && now - this.lastDiscard.at < 900),
      );
    for (const g of this.ghosts) this.factory.add(g.mesh);
    this.factory.flush();
    const t = Math.min(1, (performance.now() - this.diceRollAt) / 850);
    this.dice.visible = !this.reduced.matches && !!this.snapshot?.dice && t < 1;
    this.dice.position.y = Math.sin(t * Math.PI) * 1.5;
    this.dice.rotation.set((1 - t) * Math.PI * 2, (1 - t) * Math.PI * 3, 0);
    this.renderer.render(this.scene, this.camera);
    const canvas = this.renderer.domElement;
    if (
      !this.flights.size &&
      !this.ghosts.length &&
      canvas.getAttribute("aria-busy") !== "false"
    )
      canvas.setAttribute("aria-busy", "false");
    if (!finalFrame && !this.frame)
      this.frame = requestAnimationFrame(this.animate);
  };
  dispose() {
    this.disposed = true;
    clearTimeout(this.drawTimer);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.cancelAll();
    window.removeEventListener("blur", this.cancelAll);
    document.removeEventListener("visibilitychange", this.visibility);
    const c = this.renderer.domElement;
    c.removeEventListener("pointerdown", this.down);
    c.removeEventListener("pointermove", this.move);
    c.removeEventListener("pointerup", this.up);
    c.removeEventListener("pointercancel", this.cancel);
    c.removeEventListener("lostpointercapture", this.cancel);
    c.removeEventListener("contextmenu", this.context);
    this.clearDice();
    this.table.dispose();
    this.factory.dispose();
    this.renderer.dispose();
    c.remove();
  }
}
