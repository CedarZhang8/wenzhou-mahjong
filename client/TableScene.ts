import { tableRow, WALL_SCALE, NEAR_RACK } from "../shared/hand-row";
import {
  type Anchor,
  type PlacementPath,
  type ReturnPath,
  RackRail,
  TileTwist,
  wheelTurn,
  wrapAngle,
  carry,
  crossing,
  foot,
  pickupProgress,
  slideSlot,
  inField,
  insertSlot,
  landingDuration,
  landingHeight,
  liftFlat,
  place,
  recover,
} from "./handling";
import * as THREE from "three";
import { Dice, diceMs } from "./dice";
import { TileBatch } from "./tile-batch";
import { Movements } from "./movements";
import { MeldTurn } from "./meld-turn";
import { overlap } from "../shared/tile-overlap";
import { layoutUpdate } from "./layout-update";
import { discardTurn, stillEligible } from "./play-intent";
import { DragLabel } from "./drag-label";
import { playCue } from "./sounds";
import { FeltTrack, slideMs } from "./felt-track";
import { approachVector } from "./transfer";
import { Hands } from "./hands";
import gripURL from "./art/grasp.bin?url";
import { Optics } from "./optics";
import type { Showdown } from "./showdown";
import { frameTable } from "./camera";
import { viewPath, viewProgress } from "./views";
import { makeTable } from "./table-model";
import type { Snapshot, Pose } from "../shared/protocol";
import {
  grain,
  localRackOffset,
  rackSlotX,
  adjacentSlots,
  wallPlacement,
  concealedRack,
  rackTilt,
  rackOffset,
} from "./placement";
// The renderer only sees a seat's physical state. A read-only replay
// does not need room credentials, scores, wall faces or game options.
export type TablePosition = Pick<
  Snapshot,
  | "roomId"
  | "roundId"
  | "phase"
  | "myId"
  | "paused"
  | "turnId"
  | "hand"
  | "publicTiles"
  | "wallPositions"
  | "dice"
  | "cut"
> & {
  turnIndex?: number;
  pendingAction?: boolean;
  reveal?: Showdown;
  replay?: number;
  players: Pick<Snapshot["players"][number], "id" | "seat" | "handCount">[];
  game?: Pick<
    NonNullable<Snapshot["game"]>,
    "phase" | "dealer" | "indicator" | "motions" | "melds"
  >;
};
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
  seat?: number;
  order?: number;
  owner?: string;
  track?: FeltTrack;
  scale?: number;
  tipDelay?: number;
};
type Drag = {
  id: string;
  turn: number | null;
  pointer: number;
  anchor: Anchor;
  rail?: RackRail;
  point: { x: number; z: number };
  slot: number;
  progress: number;
  liftAt: number;
  pickedUp: number;
  pose: Pose;
  type: "hand" | "public";
  lastSent: number;
  startX: number;
  startY: number;
  moved: boolean;
  touch: boolean;
  wasSelected: boolean;
};
export type SceneCommand = (
  c: Record<string, unknown>,
  onResult?: (ok: boolean) => void,
) => void;
export class TableScene {
  private models = new AbortController();
  private loadPlayers?: () => void;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 150);
  private optics: Optics;
  private actor: Hands;
  private yaw = 0;
  private economy = false;
  private readonly software: boolean;
  private pending: WebGLSync | null = null;
  private pendingSince = 0;
  private factory: TileBatch;
  private table: ReturnType<typeof makeTable>;
  private zoom = 98;
  private view?: ReturnType<typeof viewPath>;
  private viewPausedAt = 0;
  private readonly viewport = new THREE.Vector2();
  private readonly staticPose = new THREE.Object3D();
  private reorders = new Set<Drag>();
  private preview = new Map<string, number>();
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private disposed = false;
  private contextLost = false;
  private dragInput = false;
  private meshes = new Map<string, THREE.Group>();
  private items = new Map<string, Item>();
  private drags = new Map<number, Drag>();
  private label = new DragLabel();
  private held = new Map<string, Drag>();
  private twist?: { pointer: number; drag: Drag; dial: TileTwist };
  private returns = new Map<string, ReturnPath>();
  private publicMoves = new Map<string, Pose>();
  private lifted = new Map<
    string,
    { started: number | null; height: number }
  >();
  private readonly target = new THREE.Vector3();
  private readonly normalPose = new THREE.Quaternion();
  private readonly handOrientation = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly pointer = new THREE.Vector2();
  private readonly planePoint = new THREE.Vector3();
  private active = false;
  setActive(active: boolean, covered = false) {
    this.active = active && !covered;
    if (!active) this.resetInput();
    else if (covered) this.cancelAll();
  }
  private snapshot: TablePosition | null = null;
  private drops = new Map<string, Pose>();
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.48);
  private frame = 0;
  private focusOnly = false;
  private animateUntil = 0;
  private lastRender = 0;
  private revealAt = 0;
  private invalidate = (duration = 350) => {
    this.focusOnly = false;
    if (this.disposed || document.hidden || this.contextLost) return;
    this.animateUntil = Math.max(
      this.animateUntil,
      performance.now() + (this.reduced.matches ? 0 : duration),
    );
    if (!this.frame) this.frame = requestAnimationFrame(this.animate);
  };
  private observer: ResizeObserver;
  private dice: Dice;
  private lastDice = "";
  private diceRollAt = 0;
  private selected: string | null = null;
  private pitch = 33;
  private flights = new Map<string, PlacementPath>();
  private movements: Movements;
  private anonymous: Item[] = [];
  private lastMotion = 0;
  private drawn: string | null = null;
  private drawTimer?: ReturnType<typeof setTimeout>;
  private lastDiscard: { id: string; at: number } | null = null;
  constructor(
    private host: HTMLDivElement,
    private send: SceneCommand,
    private select: (id: string | null) => void,
    onSeated?: () => void,
    quality: "auto" | "desktop" = "auto",
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: "default",
    });

    // A CPU rasterizer may otherwise spend several seconds drawing a
    // single turn. Only identify local software drivers. Keep the normal
    // route if the browser withholds the renderer description.
    const context = this.renderer.getContext();
    const debug = context.getExtension("WEBGL_debug_renderer_info");
    const rasterizer = debug
      ? String(context.getParameter(debug.UNMASKED_RENDERER_WEBGL))
      : "";
    this.software =
      quality === "auto" &&
      /SwiftShader|llvmpipe|softpipe|Microsoft Basic Render|Software Rasterizer/i.test(
        rasterizer,
      );
    this.renderer.setClearColor(0, 0);
    this.renderer.domElement.setAttribute("aria-label", "可拖动的三维麻将桌");
    this.renderer.domElement.setAttribute("role", "img");
    this.host.append(this.renderer.domElement);
    this.label.mount(this.host);
    const loaded = () => this.invalidate(0);
    this.optics = new Optics(this.scene, loaded, this.software);
    this.factory = new TileBatch(this.scene, loaded, this.optics.light);
    this.table = makeTable(loaded, this.optics.light);
    this.actor = new Hands(this.scene, this.optics.light);
    this.optics.setSkin(this.actor.skin);
    this.movements = new Movements(this.actor, playCue);
    // A host can spend several minutes alone at the table. Load both
    // rigs together on the first join and share one hand mesh download.
    this.loadPlayers = () => {
      const hand = fetch(gripURL, { signal: this.models.signal }).then((r) => {
        if (!r.ok) throw Error("Hand geometry unavailable");
        return r.arrayBuffer();
      });
      this.actor.load(hand, loaded);
      const seats = this.optics.loadGuests(hand);
      if (onSeated)
        void seats.then(() => {
          if (!this.disposed) onSeated();
        });
      this.loadPlayers = undefined;
    };
    this.dice = new Dice(this.optics.light);
    this.scene.add(this.table.mesh, this.dice.mesh);
    const canvas = this.renderer.domElement;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", this.down);
    canvas.addEventListener("pointermove", this.move);
    canvas.addEventListener("pointerleave", this.homeFocus);
    canvas.addEventListener("pointercancel", this.homeFocus);
    canvas.addEventListener("pointerup", this.up);
    canvas.addEventListener("wheel", this.wheel, { passive: false });
    canvas.addEventListener("pointercancel", this.cancel);
    canvas.addEventListener("lostpointercapture", this.cancel);
    canvas.addEventListener("contextmenu", this.context);
    canvas.addEventListener("webglcontextlost", this.lost);
    canvas.addEventListener("webglcontextrestored", this.restored);
    window.addEventListener("blur", this.cancelAll);
    document.addEventListener("pointerdown", this.leaveTable, true);
    document.addEventListener("focusin", this.leaveTable, true);
    window.addEventListener("keydown", this.escape, true);
    document.addEventListener("visibilitychange", this.visibility);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.update(null);
  }
  animateFor(duration: number) {
    this.invalidate(duration);
  }
  private context = (e: Event) => e.preventDefault();
  private lost = (e: Event) => {
    // A suspended tablet can lose its GPU while the socket stays alive.
    // Stop using stale hit targets and keep processing room snapshots.
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pending = null;
    this.dragInput = false;
    this.cancelAll();
  };
  private restored = () => {
    this.contextLost = false;
    this.pending = null;
    this.lastRender = 0;
    this.optics.restore();
    this.actor.restore();
    this.resize();
  };
  private seat() {
    return (
      this.snapshot?.reveal?.winner ??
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
    if (this.contextLost) return;
    this.invalidate(0);
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    // A captured pointer is tied to the camera projection at pickup.
    // Rotating an iPad or hiding its split view can invalidate that ray
    // before the next pointerup. Never commit the old projected pose.
    if (this.drags.size && (w !== this.viewport.x || h !== this.viewport.y))
      this.cancelAll();
    if (!w || !h) return;
    const pixels = this.software
      ? this.economy
        ? 320_000
        : 580_000
      : this.economy
        ? 1_250_000
        : matchMedia("(pointer:coarse)").matches
          ? 2_100_000
          : 3_150_000;
    const scale = Math.min(
      devicePixelRatio,
      this.economy ? 1 : 1.5,
      Math.sqrt(pixels / (w * h)),
    );
    this.renderer.setDrawingBufferSize(w, h, scale);
    this.viewport.set(w, h);
    this.renderer.domElement.style.width = w + "px";
    this.renderer.domElement.style.height = h + "px";
    this.frameCamera(w, h);
  }
  private frameCamera(w: number, h: number) {
    if (!w || !h) return;
    if (!this.snapshot?.reveal) {
      frameTable(this.camera, w, h, this.pitch, this.zoom, this.yaw);
      return;
    }
    // Square-on view from above the winner. Keep the entire rail in frame,
    // without changing the player's own saved camera or another seat's view.
    const c = this.camera;
    c.clearViewOffset();
    c.aspect = w / h;
    c.position.set(0, 72, 0);
    c.rotation.set(-Math.PI / 2, 0, 0);
    c.fov = THREE.MathUtils.radToDeg(
      2 * Math.atan((10.15 / 72) * Math.max(1, h / w)),
    );
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }
  setEconomy(on: boolean) {
    if (this.economy === on) return;
    this.economy = on;
    this.optics.setEconomy(on);
    this.resize();
  }
  setView(pitch: number, zoom = 98, yaw = this.yaw, smooth = false) {
    this.cancelAll();
    const from = { pitch: this.pitch, zoom: this.zoom, yaw: this.yaw };
    const to = {
      pitch: THREE.MathUtils.clamp(pitch, 25, 80),
      zoom: THREE.MathUtils.clamp(zoom, 75, 100),
      yaw: THREE.MathUtils.clamp(yaw, -9, 9),
    };
    const now = performance.now();
    const tracking = !!this.view && now - this.view.started < 92;
    this.view = viewPath(from, to, now, tracking);
    if (
      !smooth ||
      !this.lastRender ||
      this.reduced.matches ||
      this.snapshot?.reveal
    )
      this.moveCamera(Infinity);
    this.invalidate(0);
  }
  private moveCamera(now: number) {
    const path = this.view;
    if (!path || this.drags.size) return;
    const t = this.reduced.matches ? 1 : viewProgress(path, now);
    const { from, to } = path;
    this.pitch = THREE.MathUtils.lerp(from.pitch, to.pitch, t);
    this.zoom = THREE.MathUtils.lerp(from.zoom, to.zoom, t);
    this.yaw = THREE.MathUtils.lerp(from.yaw, to.yaw, t);
    this.frameCamera(this.viewport.x, this.viewport.y);
    if (t >= 1) this.view = undefined;
  }
  // Match the first and last animated transforms to the actual visible
  // instances, including tiny variations in spacing, pitch and factory finish.
  private placement(item: Item) {
    const { patina, dx, dz, turn } = localRackOffset(item.id);
    const at = new THREE.Vector3(item.x, item.y, item.z);
    let yaw = -item.angle;
    let tilt = item.flat ? (item.hidden ? Math.PI / 2 : -Math.PI / 2) : 0;
    if (item.type === "hand") {
      tilt = rackTilt(this.pitch, patina - 0.5);
      at.x += dx;
      at.z += dz;
      at.y = foot(tilt);
      yaw += turn;
    }
    return { at, yaw, tilt, patina };
  }
  private route(src: Item, dst: Item) {
    const a = this.placement(src),
      b = this.placement(dst);
    return {
      from: a.at,
      to: b.at,
      startYaw: a.yaw,
      endYaw: b.yaw,
      startTilt: a.tilt,
      endTilt: b.tilt,
      startTone: a.patina,
      endTone: b.patina,
    };
  }
  private wallPoint(index: number) {
    const side = Math.floor(index / 32),
      stack = wallPlacement(index);
    const p = this.rotate(stack.x, stack.z, (side * Math.PI) / 2),
      q = this.toLocal(p.x, p.z);
    return new THREE.Vector3(q.x, 0.75, q.z);
  }
  private uncover(seat: number, next: Item[]) {
    // Only the public count and the newly exposed faces are known for
    // the other seats. Take backs from their open end. Never infer the
    // positions or kinds of their private tiles.
    const exposed = next.filter((t) => {
      if (t.type !== "meld" || t.seat !== seat) return false;
      const old = this.items.get(t.id);
      return !old || old.type === "hand";
    });
    if (!exposed.length) return;
    const backs = this.anonymous
      .filter((t) => t.type === "other" && t.seat === seat)
      .slice(-exposed.length);
    const paths = [];
    for (const [i, tile] of exposed.entries()) {
      const src = seat === this.seat() ? this.items.get(tile.id) : backs[i];
      if (!src) return;
      const route = this.route(src, tile);
      const current = this.meshes.get(tile.id);
      if (current?.userData.presented && !this.held.has(tile.id)) {
        route.from.copy(current.position);
        const e = this.handOrientation.setFromQuaternion(
          current.quaternion,
          "YXZ",
        );
        route.startYaw = e.y;
        route.startTilt = e.x;
      }
      paths.push({
        ...route,
        id: tile.id,
        kind: tile.kind,
        order: tile.order ?? 0,
      });
    }
    return new MeldTurn(paths);
  }
  private handPoint(seat: number, x = 0) {
    const p = this.rotate(x, NEAR_RACK, ((seat - this.seat()) * Math.PI) / 2);
    return new THREE.Vector3(p.x, 0.75, p.z);
  }
  setSelection(id: string | null) {
    if (this.selected === id) return;
    this.invalidate();
    this.selected = id;
  }
  private packStatic() {
    this.factory.beginStatic();
    const dummy = this.staticPose;
    for (const item of this.anonymous) {
      if (this.movements.has(item.id)) continue;
      dummy.position.set(item.x, item.y, item.z);
      dummy.userData.patina = grain(item.id);
      dummy.rotation.set(item.flat ? Math.PI / 2 : 0, -item.angle, 0, "YXZ");
      dummy.scale.setScalar(item.scale ?? 1);
      this.factory.add(dummy);
    }
    this.factory.endStatic();
  }
  update(snapshot: TablePosition | null) {
    const previous = this.snapshot;
    // Timer-only snapshots bypass the mesh update. They must still revoke
    // a pending throw when a turn ends or play is interrupted.
    for (const d of this.drags.values()) {
      if (!stillEligible(d.turn, snapshot, this.drops.size > 0)) d.turn = null;
      if (d.moved && d.type === "hand") this.describe(d, snapshot);
    }
    if (previous && snapshot) {
      const change = layoutUpdate(previous, snapshot);
      if (change !== "rebuild") {
        this.snapshot = snapshot;
        if (change === "discards") {
          const yaw = (this.seat() * Math.PI) / 2;
          const now = performance.now();
          let duration = slideMs;
          for (let i = 0; i < snapshot.publicTiles.length; i++) {
            const a = previous.publicTiles[i],
              b = snapshot.publicTiles[i];
            if (a.x === b.x && a.z === b.z && a.angle === b.angle) continue;
            const item = this.items.get(b.id)!;
            const local = this.rotate(b.x, b.z, -yaw);
            if (
              b.ownerId !== snapshot.myId &&
              !this.reduced.matches &&
              !this.flights.has(b.id) &&
              !this.movements.has(b.id)
            ) {
              item.track ??= new FeltTrack();
              item.track.move(now, item, local.x, local.z, b.angle - yaw);
            } else duration = 310;
            item.x = local.x;
            item.z = local.z;
            item.angle = b.angle - yaw;
          }
          this.invalidate(duration);
        } else if (
          this.held.size &&
          (previous.paused !== snapshot.paused ||
            previous.pendingAction !== snapshot.pendingAction ||
            previous.turnIndex !== snapshot.turnIndex ||
            previous.turnId !== snapshot.turnId ||
            previous.game?.phase !== snapshot.game?.phase)
        )
          this.invalidate(0);
        return;
      }
    }
    const changedRound =
      previous?.roundId !== snapshot?.roundId ||
      previous?.roomId !== snapshot?.roomId ||
      previous?.myId !== snapshot?.myId;
    if (changedRound) {
      this.lastMotion = 0;
      this.lastDiscard = null;
      this.drawn = null;
      clearTimeout(this.drawTimer);
      this.resetInput();
      this.flights.clear();
      this.returns.clear();
      this.lastDice = "";
      this.movements.clear();
    }
    this.snapshot = snapshot;
    const reveal = snapshot?.reveal;
    if (previous?.reveal !== reveal || previous?.replay !== snapshot?.replay) {
      this.resetInput();
      this.lastDiscard = null;
      this.revealAt = performance.now();
      this.renderer.domElement.setAttribute(
        "aria-label",
        reveal ? "胡牌后各家亮牌俯视图" : "可拖动的三维麻将桌",
      );
      this.resize();
      this.returns.clear();
      if (reveal) {
        this.invalidate(1750);
        if (previous?.roundId === snapshot.roundId)
          playCue("push", 0, this.reduced.matches ? 0 : 310);
      }
    }
    this.invalidate();

    const restoring = !previous?.roundId && snapshot?.phase !== "committed";
    const motions = (snapshot?.game?.motions ?? []).filter(
      (m) => m.id > this.lastMotion,
    );
    for (const m of motions) this.lastMotion = Math.max(this.lastMotion, m.id);
    if (snapshot && !restoring && snapshot.phase === "playing") {
      for (const m of motions) {
        const side = (m.seat - this.seat() + 4) % 4;
        if (m.kind === "kong" && m.from === undefined) playCue("meld", side);
        else if (this.reduced.matches && m.kind === "draw")
          playCue("settle", side);
        else if (
          this.reduced.matches &&
          (m.kind === "pung" || m.kind === "chow" || m.kind === "kong")
        )
          playCue("meld", side);
      }
    }
    const now = performance.now();
    if (this.reduced.matches || restoring || snapshot?.phase !== "playing")
      this.movements.clear();
    const seated = (side: number) =>
      !reveal &&
      !!snapshot?.players.some((p) => p.seat === (side + this.seat()) % 4);
    if (snapshot && snapshot.players.length > 1) this.loadPlayers?.();
    this.optics.setSeats(seated(1), seated(2), seated(3));
    const next: Item[] = [];

    // Four physical walls, independent of number of participating players.
    const positions = snapshot?.wallPositions.length
      ? snapshot.wallPositions
      : snapshot?.phase === "playing" || snapshot?.phase === "exhausted"
        ? []
        : Array.from({ length: 128 }, (_, i) => i);
    for (const index of positions) {
      const side = Math.floor(index / 32),
        stack = wallPlacement(index),
        layer = 1 - (index % 2);
      const p = this.rotate(stack.x, stack.z, (side * Math.PI) / 2);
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
        angle: stack.angle + (side * Math.PI) / 2 - (this.seat() * Math.PI) / 2,
        y: (0.24 + layer * 0.48) * WALL_SCALE,
        flat: true,
        hidden: snapshot?.game?.indicator?.position !== index,
        scale: WALL_SCALE,
      });
    }
    if (snapshot) {
      if (!reveal)
        for (const [i, t] of snapshot.hand.entries())
          next.push({
            ...t,
            type: "hand",
            x: rackSlotX(t.x, i, snapshot.hand.length),
            y: 0.57,
            z: NEAR_RACK,
            flat: false,
          });
      for (const t of snapshot.publicTiles) {
        const p = this.toLocal(t.x, t.z);
        next.push({
          ...t,
          ...p,
          type: "public",
          owner: t.ownerId,
          seat: snapshot.players.find((p) => p.id === t.ownerId)?.seat,
          angle: t.angle - (this.seat() * Math.PI) / 2,
          y: 0.24,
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
            NEAR_RACK,
            ((meld.seat - this.seat()) * Math.PI) / 2,
          );
          next.push({
            id: tile?.id ?? `concealed-${meld.seat}-${group}-${i}`,
            kind: tile?.kind,
            type: "meld",
            seat: meld.seat,
            order: i,
            ...pos,
            angle: ((meld.seat - this.seat()) * Math.PI) / 2,
            y: i === 3 ? 0.72 : 0.24,
            flat: true,
            hidden: !tile,
            scale: 1,
          });
        });
        groupIndices.set(meld.seat, group + 1);
      }
      for (const player of snapshot.players) {
        if (reveal) {
          const winner = player.seat === reveal.winner;
          const angle = ((player.seat - reveal.winner) * Math.PI) / 2;
          const slots = rowFor(player.seat).hand;
          reveal.hands[player.seat].forEach((tile, i) => {
            const winning = tile.id === reveal.tile.id;
            // Reserve a visible gap before the winning tile, inside the
            // original rack span, even with exposed melds on its right.
            const x =
              slots[i] -
              (winner && !winning
                ? (0.19 * i) / Math.max(1, slots.length - 2)
                : 0);
            const pos = this.rotate(x, 8.54, angle);
            next.push({
              ...tile,
              ...pos,
              angle,
              type: "hand",
              flat: true,
              y: 0.24,
              tipDelay: (winner ? 160 : 915) + i * 9,
            });
          });
          continue;
        }
        if (player.id === snapshot.myId) continue;
        // Only the public count drives a hidden rack. Draw against the
        // outside end, so the row never opens a gap by itself.
        const short = player.handCount % 3 === 1;
        const full = player.handCount + (short ? 1 : 0);
        const side = (player.seat - this.seat() + 4) % 4;
        const pick = side === 1 ? full - 1 : 0;
        const slots = concealedRack(
          tableRow(
            full,
            (snapshot.game?.melds ?? [])
              .filter((m) => m.seat === player.seat)
              .map((m) => m.tiles.length),
          ).hand,
          player.seat,
        );
        for (let i = 0; i < full; i++) {
          if (short && i === pick) continue;
          const id = `other-${player.id}-${i === pick ? "loose" : i}`;
          const offset = rackOffset(id, player.seat, i);
          const p = this.rotate(
            slots[i] + offset.x,
            NEAR_RACK + offset.z,
            (player.seat * Math.PI) / 2,
          );
          const q = this.toLocal(p.x, p.z);
          next.push({
            id,
            type: "other",
            seat: player.seat,
            ...q,
            angle: ((player.seat - this.seat()) * Math.PI) / 2 - offset.turn,
            y: 0.57,
            flat: false,
            hidden: true,
          });
        }
      }
    }
    const anonymous = next.filter(
      (item) => item.type === "wall" || item.type === "other",
    );
    if (this.movements.busy) {
      for (const motion of motions) {
        if (motion.kind !== "discard" || !motion.tile) continue;
        const player = snapshot?.players.find((p) => p.seat === motion.seat);
        if (player && player.id !== snapshot?.myId)
          this.movements.handoff(`other-${player.id}-loose`, motion.tile.id);
      }
      this.movements.reconcile(new Set(next.map((t) => t.id)), now);
    }
    if (
      !restoring &&
      !this.reduced.matches &&
      snapshot?.phase === "playing" &&
      previous?.roundId === snapshot.roundId
    ) {
      for (const m of motions) {
        const player = snapshot.players.find((p) => p.seat === m.seat);
        if (!player) continue;
        const side = (m.seat - this.seat() + 4) % 4;
        const loose = `other-${player.id}-loose`;
        const publicId = m.tile?.id;
        if (m.kind === "discard" && publicId && side === 0)
          this.movements.cancel(publicId, now);
        if (m.kind === "discard" && side !== 0 && publicId) {
          const src = this.anonymous.find((t) => t.id === loose);
          const dst = next.find((t) => t.id === publicId);
          if (!src || !dst) continue;
          const neighbors = next
            .filter(
              (t) =>
                t.type === "public" &&
                t !== dst &&
                Math.hypot(t.x - dst.x, t.z - dst.z) < 3.28,
            )
            .map(({ x, z, angle }) => ({ x, z, angle }));
          const slide = approachVector(src, dst, neighbors);
          this.invalidate(
            this.movements.enqueue(
              {
                side,
                draw: false,
                slide,
                neighbors,
                target: dst.id,
                kind: dst.kind,
                ...this.route(src, dst),
              },
              now,
            ) + 50,
          );
        }
        if (
          (m.kind === "chow" || m.kind === "pung" || m.kind === "kong") &&
          m.from !== undefined &&
          publicId
        ) {
          const src = this.items.get(publicId);
          const dst = next.find((t) => t.id === publicId);
          if (!src || src.type !== "public" || dst?.type !== "meld") continue;
          // An immediate claim can interrupt a remote drag. Start the
          // reach where that discard was actually visible on this client.
          const origin =
            src.track && src.track.sample(now)
              ? {
                  ...src,
                  x: src.track.x,
                  z: src.track.z,
                  angle: src.track.angle,
                }
              : src;
          this.invalidate(
            this.movements.enqueue(
              {
                side,
                draw: true,
                claim: true,
                uncover: this.uncover(m.seat, next),
                target: dst.id,
                kind: dst.kind,
                ...this.route(origin, dst),
              },
              now,
            ) + 50,
          );
        }
        if (m.kind === "draw" && m.position !== undefined) {
          const src = this.anonymous.find((t) => t.id === `wall-${m.position}`);
          const dst = next.find(
            (t) => t.id === (side === 0 ? publicId : loose),
          );
          if (!src || !dst) continue;
          const near = side === 0;
          const beside = near
            ? next.find((t) => t.type === "hand" && adjacentSlots(t.x, dst.x))
            : undefined;
          const delay = this.movements.enqueue(
            {
              side,
              draw: true,
              uncover: motions.some(
                (k) =>
                  k.kind === "kong" &&
                  k.seat === m.seat &&
                  k.from === undefined,
              )
                ? this.uncover(m.seat, next)
                : undefined,
              target: dst.id,
              kind: dst.kind,
              beside: beside
                ? { id: beside.id, ...this.placement(beside) }
                : undefined,
              ...this.route(src, dst),
            },
            now,
          );
          this.invalidate(delay + 35);
          if (near) {
            this.drawn = dst.id;
            clearTimeout(this.drawTimer);
            this.drawTimer = setTimeout(() => {
              this.drawn = null;
              this.invalidate();
            }, delay + 1200);
          }
        }
      }
    }
    this.anonymous = anonymous;
    this.packStatic();
    const interactive = next.filter(
      (item) =>
        item.type === "hand" ||
        item.type === "public" ||
        item.type === "meld" ||
        item.type === "indicator",
    );
    const previousItems = this.items;
    this.items = new Map(interactive.map((item) => [item.id, item]));
    // A tile can be claimed between pointerdown and the first move.
    // Release even an unmoved pointer before changing its hit proxy.
    for (const drag of this.drags.values())
      if (this.items.get(drag.id)?.type !== drag.type) this.forgetDrag(drag);
    for (const id of this.meshes.keys())
      if (!this.items.has(id)) {
        this.meshes.delete(id);
        this.drops.delete(id);
        this.publicMoves.delete(id);
        this.lifted.delete(id);
        this.returns.delete(id);
        this.flights.delete(id);
      }
    let dealIndex = 0;
    for (const item of interactive) {
      if (!this.meshes.has(item.id)) {
        const mesh = this.factory.make(item.kind);
        mesh.userData.id = item.id;
        Object.assign(mesh.userData, localRackOffset(item.id));
        mesh.traverse((child) => (child.userData.id = item.id));
        mesh.position.set(item.x, item.y, item.z);
        this.meshes.set(item.id, mesh);
      }
      const mesh = this.meshes.get(item.id)!;
      const old = previousItems.get(item.id);
      if (
        !changedRound &&
        old?.track &&
        item.type === "public" &&
        item.x === old.x &&
        item.z === old.z &&
        item.angle === old.angle
      )
        item.track = old.track;
      if (old && old.type !== item.type) {
        this.flights.delete(item.id);
        if (item.type !== "public") this.lifted.delete(item.id);
        this.returns.delete(item.id);
        this.publicMoves.delete(item.id);
      }
      const dropped = this.drops.has(item.id) && item.type !== "hand";
      if (dropped) {
        this.drops.delete(item.id);
        this.flights.delete(item.id);
        mesh.position.set(item.x, item.y, item.z);
        if (item.type === "public") {
          this.lastDiscard = { id: item.id, at: now };
          this.invalidate(936);
        }
      }
      if (
        snapshot &&
        !restoring &&
        snapshot.phase === "playing" &&
        (!old || old.type !== item.type) &&
        item.type !== "indicator" &&
        !dropped &&
        !this.movements.has(item.id)
      ) {
        let deal = false;
        let from = old
          ? mesh.position.clone()
          : new THREE.Vector3(item.x, item.y, item.z);
        const rotation = old
          ? mesh.quaternion.clone()
          : new THREE.Quaternion().setFromAxisAngle(
              THREE.Object3D.DEFAULT_UP,
              -item.angle,
            );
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
          this.lastDiscard = { id: item.id, at: now + 350 };
        }
        const duration = deal ? 370 : item.type === "public" ? 380 : 460;
        if (this.reduced.matches && item.type === "public")
          playCue("drop", ((item.seat ?? this.seat()) - this.seat() + 4) % 4);
        const delay = deal ? dealIndex++ * 18 : 0;
        this.invalidate(item.type === "public" ? 1286 : delay + duration + 30);
        if (!this.reduced.matches && (item.type !== "meld" || old))
          this.flights.set(item.id, {
            from,
            rotation,
            across: item.type !== "meld" || old?.type === "public",
            order: item.order ?? 0,
            deal,
            started: now + delay,
            duration,
          });
      }
      mesh.scale.setScalar(item.scale ?? 1);
      mesh.userData.type = item.type;
    }
    if (snapshot?.phase === "exhausted") {
      this.lifted.clear();
      this.flights.clear();
      this.returns.clear();
      this.publicMoves.clear();
      this.movements.clear();
      this.drawn = null;
    }
    this.previewRow();
    this.renderer.domElement.setAttribute("aria-busy", "true");
    const key = snapshot?.dice?.join(",") ?? "";
    if (key !== this.lastDice) {
      this.lastDice = key;
      this.diceRollAt = restoring ? -Infinity : performance.now();
      if (!restoring && snapshot?.dice) {
        this.invalidate(diceMs + 15);
        playCue("cast", 0, this.reduced.matches ? 0 : 206);
      }
    }
  }
  private project() {
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray.ray.intersectPlane(this.plane, this.planePoint);
  }
  // A mouse hovering over a still table only needs the lens pass. Any
  // pending scene change (including a drag) takes priority over this path.
  private requestFocusFrame() {
    if (this.frame || document.hidden || this.disposed || this.contextLost)
      return;
    this.focusOnly = true;
    this.frame = requestAnimationFrame(this.animate);
  }
  private homeFocus = () => {
    if (this.optics.focusAt()) this.requestFocusFrame();
  };
  private aim(e: PointerEvent) {
    if (this.contextLost) return false;
    const box = this.renderer.domElement.getBoundingClientRect();
    if (!box.width || !box.height) {
      this.cancelAll();
      return false;
    }
    const x = (e.clientX - box.left) / box.width;
    const y = 1 - (e.clientY - box.top) / box.height;
    this.pointer.set(2 * x - 1, 2 * y - 1);
    if (
      e.pointerType !== "mouse" ||
      this.snapshot?.phase !== "playing" ||
      !(x >= 0 && x < 1 && y > 0 && y <= 1)
    )
      this.homeFocus();
    else if (this.optics.focusAt(x, y)) this.requestFocusFrame();
    return true;
  }
  private flatDrag() {
    if (this.drags.size !== 1 || this.held.size !== 1) return;
    const drag = this.held.values().next().value;
    if (
      !drag ||
      (drag.type === "hand" && (drag.slot >= 0 || !this.canDiscard(drag)))
    )
      return;
    if (inField(drag.pose.x, drag.pose.z, this.seat())) return drag;
  }
  private wheel = (e: WheelEvent) => {
    if (!this.active || e.ctrlKey || e.metaKey || !e.deltaY) return;
    const drag = this.flatDrag();
    if (!drag || drag.touch) return;
    e.preventDefault();
    drag.pose.angle = wrapAngle(
      drag.pose.angle + wheelTurn(e.deltaY, e.deltaMode),
    );
    this.dragInput = true;
    this.invalidate(0);
  };
  private endTwist() {
    if (!this.twist) return;
    const { pointer } = this.twist;
    this.twist = undefined;
    const canvas = this.renderer.domElement;
    if (canvas.hasPointerCapture(pointer))
      canvas.releasePointerCapture(pointer);
  }
  private down = (e: PointerEvent) => {
    if (
      !this.aim(e) ||
      !this.active ||
      e.button !== 0 ||
      this.snapshot?.phase !== "playing"
    )
      return;
    const point = this.project();
    if (!point) return;
    const proxies: THREE.Group[] = [];
    for (const [id, mesh] of this.meshes) {
      if (!mesh.userData.presented || this.movements.arriving(id)) continue;
      mesh.updateMatrixWorld();
      proxies.push(mesh);
    }
    const hits = this.ray.intersectObjects(proxies, true);
    const id = hits[0]?.object.userData.id as string | undefined;
    // A second finger on a different tile always starts its own drag.
    // Only a finger on this tile or nearby empty felt twists the first.
    const flat =
      e.pointerType === "touch" && !this.twist ? this.flatDrag() : undefined;
    if (
      flat?.touch &&
      (!id || id === flat.id) &&
      Math.hypot(point.x - flat.pose.x, point.z - flat.pose.z) < 3.4
    ) {
      const dial = new TileTwist();
      dial.turn(flat.pose, point);
      this.twist = { pointer: e.pointerId, drag: flat, dial };
      this.renderer.domElement.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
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
    this.movements.cancel(id, performance.now());
    this.flights.delete(id);
    this.returns.delete(id);
    this.publicMoves.delete(id);
    this.lifted.delete(id);
    const wasSelected = this.selected === id;
    this.selected = id;
    this.drawn = null;
    this.select(id);
    const position = this.meshes.get(id)!.position;
    if (this.view && !this.drags.size) this.viewPausedAt = performance.now();
    this.invalidate();
    this.drags.set(e.pointerId, {
      id,
      turn: discardTurn(this.snapshot, this.drops.size > 0),
      pointer: e.pointerId,
      rail:
        item.type === "hand"
          ? new RackRail(this.camera, position, this.pointer)
          : undefined,
      anchor: {
        x: position.x,
        z: position.z,
        height: position.y,
        pointerX: point.x,
        pointerZ: point.z,
      },
      point: { x: point.x, z: point.z },
      slot: this.snapshot.hand.findIndex((t) => t.id === id),
      progress: 0,
      liftAt: 0,
      pickedUp: 0,
      pose: { x: item.x, z: item.z, angle: item.angle },
      type: item.type as "hand" | "public",
      lastSent: 0,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      touch: e.pointerType === "touch",
      wasSelected,
    });
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grabbing";
    e.preventDefault();
  };
  private move = (e: PointerEvent, releasing = false) => {
    if (!this.aim(e)) return;
    if (this.twist?.pointer === e.pointerId) {
      const point = this.project();
      if (point) {
        this.twist.dial.turn(this.twist.drag.pose, point);
        this.dragInput = true;
        this.invalidate(0);
      }
      e.preventDefault();
      return;
    }
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <
        (drag.touch ? 7 : 4)
    )
      return;
    const point = this.project();
    if (!point) return;
    const now = performance.now();
    this.dragInput = true;
    const first = !drag.moved;
    if (first) {
      drag.moved = true;
      playCue("pick");
      drag.liftAt = now;
      // A long press may have lifted the selection since pointerdown.
      drag.anchor.height = this.meshes.get(drag.id)!.position.y;
      this.held.set(drag.id, drag);
    }
    const { anchor } = drag;
    drag.point.x = THREE.MathUtils.clamp(point.x, -8.2, 8.2);
    drag.point.z = THREE.MathUtils.clamp(point.z, -8.2, 10.2);
    if (drag.type === "hand") {
      const hand = this.snapshot?.hand;
      if (!hand?.length) return;
      const horizontal = drag.rail!.follow(this.pointer.x);
      const x = drag.rail!.x;
      const previous = drag.slot;
      drag.progress = crossing(anchor, point.z, this.seat(), horizontal);
      // The decision to insert changes only after a deliberate forward
      // motion. The rendered tilt is continuous through this boundary.
      drag.slot =
        drag.progress < (previous < 0 ? 0.39 : 0.5)
          ? insertSlot(hand[0].x, hand.length, x, previous)
          : -1;
      drag.pose.x = drag.slot < 0 ? drag.point.x : hand[drag.slot].x;
      drag.pose.z = drag.slot < 0 ? drag.point.z : 8;
      if (drag.slot >= 0) {
        drag.pose.angle = 0;
        if (this.twist?.drag === drag) this.endTwist();
      }
      if (first || previous !== drag.slot) this.previewRow();
      if (!releasing) {
        const { x: width, y: height } = this.viewport;
        this.label.follow(
          e,
          ((1 + this.pointer.x) * width) / 2,
          ((1 - this.pointer.y) * height) / 2,
          width,
          height,
        );
        this.describe(drag, this.snapshot);
      }
      drag.pickedUp = Math.max(
        drag.pickedUp,
        pickupProgress(
          point.x - anchor.pointerX,
          point.z - anchor.pointerZ,
          x - anchor.x,
        ),
        drag.progress,
      );
      this.invalidate(first || previous !== drag.slot ? 190 : 0);
    } else {
      drag.pose.x = THREE.MathUtils.clamp(
        point.x + anchor.x - anchor.pointerX,
        -8.2,
        8.2,
      );
      drag.pose.z = THREE.MathUtils.clamp(
        point.z + anchor.z - anchor.pointerZ,
        -8.2,
        8.2,
      );
      this.invalidate(0);
    }
    if (this.twist?.drag === drag) this.twist.dial.turn(drag.pose);
    if (!releasing && drag.type === "public" && now - drag.lastSent > 90) {
      this.sendDrag(drag, false);
      drag.lastSent = now;
    }
    e.preventDefault();
  };
  private previewRow() {
    this.preview.clear();
    const hand = this.snapshot?.hand;
    if (
      !hand?.length ||
      (!this.reorders.size && !this.drags.size && !this.drops.size)
    )
      return;
    // The rack reserves the extra draw slot. Slide the remaining tiles
    // together immediately, without writing this prediction to the hand.
    const ids = hand.map((t) => t.id).filter((id) => !this.drops.has(id));
    for (const d of [...this.reorders, ...this.drags.values()]) {
      if (d.type !== "hand" || !d.moved || d.slot < 0) continue;
      const index = ids.indexOf(d.id);
      if (index < 0) continue;
      ids.splice(index, 1);
      ids.splice(d.slot, 0, d.id);
    }
    ids.forEach((id, i) =>
      this.preview.set(id, rackSlotX(hand[i].x, i, ids.length)),
    );
  }
  private canDiscard(drag: Drag) {
    return stillEligible(drag.turn, this.snapshot, this.drops.size > 0);
  }
  private describe(drag: Drag, snapshot: TablePosition | null) {
    const kind = this.items.get(drag.id)?.kind;
    if (!kind) return;
    const rack = drag.slot >= 0;
    const eligible = stillEligible(drag.turn, snapshot, this.drops.size > 0);
    const ready =
      !rack && eligible && inField(drag.pose.x, drag.pose.z, this.seat());
    const action = rack
      ? "第 " + (drag.slot + 1) + " 张"
      : ready
        ? "松手打出"
        : eligible
          ? "松手收回"
          : snapshot?.pendingAction
            ? "等待确认"
            : discardTurn(snapshot, false) !== null
              ? "重新拿牌再打"
              : "只能理牌";
    this.label.show(drag.pointer, kind, action, ready);
  }
  private sendDrag(drag: Drag, final: boolean) {
    if (!this.active || !drag.moved) return;
    const { x, z, angle } = drag.pose;
    if (drag.type === "hand") {
      if (drag.slot >= 0) {
        const hand = this.snapshot?.hand;
        if (
          !hand?.length ||
          (!this.reorders.size && hand[drag.slot]?.id === drag.id)
        )
          return;
        this.reorders.add(drag);
        this.send(
          {
            type: "moveHand",
            roundId: this.snapshot?.roundId,
            tileId: drag.id,
            x,
            z,
            angle,
          },
          () => {
            this.reorders.delete(drag);
            this.previewRow();
            this.invalidate();
          },
        );
      } else if (final && this.canDiscard(drag)) {
        const w = this.toWorld(x, z);
        if (inField(x, z, this.seat())) {
          const placement = { x, z, angle };
          this.drops.set(drag.id, placement);
          for (const other of this.drags.values())
            if (other !== drag) {
              other.turn = null;
              if (other.type === "hand" && other.moved)
                this.describe(other, this.snapshot);
            }
          this.pin(drag.id, placement);
          this.flights.delete(drag.id);
          const mesh = this.meshes.get(drag.id)!;
          mesh.position.set(x, 0.24, z);
          mesh.rotation.set(-Math.PI / 2, -angle, 0, "YXZ");
          this.send(
            {
              type: "discard",
              roundId: this.snapshot?.roundId,
              turnIndex: drag.turn,
              tileId: drag.id,
              ...w,
              angle: angle + (this.seat() * Math.PI) / 2,
            },
            (ok) => {
              if (!ok && this.drops.get(drag.id) === placement) {
                this.drops.delete(drag.id);
                this.lifted.delete(drag.id);
                this.previewRow();
                this.returnToRow(drag);
              }
            },
          );
          // A second event can arrive before React sees the new turn.
          // The send guard rejects that intent synchronously.
          if (this.drops.get(drag.id) === placement) playCue("drop");
        }
      }
    } else {
      const w = this.toWorld(x, z);
      if (inField(x, z, this.seat())) {
        // A late echo of the penultimate pointer sample must not pull a
        // public tile backwards while the final placement is in transit.
        const placement = { x, z, angle };
        if (final) {
          playCue("tap");
          this.publicMoves.set(drag.id, placement);
          this.pin(drag.id, placement);
        }
        this.send(
          {
            type: "movePublic",
            roundId: this.snapshot?.roundId,
            tileId: drag.id,
            ...w,
            angle: angle + (this.seat() * Math.PI) / 2,
          },
          final
            ? (ok) => {
                if (this.publicMoves.get(drag.id) !== placement) return;
                this.publicMoves.delete(drag.id);
                if (!ok) this.lifted.delete(drag.id);
                this.invalidate();
              }
            : undefined,
        );
      }
    }
  }
  private returnToRow(drag: Drag) {
    if (drag.type !== "hand" || !drag.moved || this.drops.has(drag.id)) return;
    const mesh = this.meshes.get(drag.id);
    const item = this.items.get(drag.id);
    if (!mesh || item?.type !== "hand" || this.returns.has(drag.id)) return;
    if (!drag.wasSelected && this.selected === drag.id) {
      this.selected = null;
      this.select(null);
    }
    const span = Math.hypot(
      mesh.position.x - (this.preview.get(drag.id) ?? item.x),
      mesh.position.z - item.z,
    );
    const insert = drag.slot >= 0;
    if (this.reduced.matches && insert) playCue("rack");
    const duration = insert
      ? 198 + Math.min(126, span * 15)
      : 144 + Math.min(212, span * 23);
    if (!this.reduced.matches)
      this.returns.set(drag.id, {
        from: mesh.position.clone(),
        rotation: mesh.quaternion.clone(),
        started: performance.now(),
        duration,
        insert,
      });
    this.invalidate(duration + 24);
  }
  private forgetDrag(drag: Drag) {
    this.label.hide(drag.pointer);
    if (this.twist?.drag === drag) this.endTwist();
    this.drags.delete(drag.pointer);
    if (this.view && !this.drags.size) {
      // Freeze the hit plane while a finger is down. Resume from the
      // exact projection the player used to choose the drop point.
      this.view.started += performance.now() - this.viewPausedAt;
    }
    this.held.delete(drag.id);
    const canvas = this.renderer.domElement;
    if (canvas.hasPointerCapture(drag.pointer))
      canvas.releasePointerCapture(drag.pointer);
    canvas.style.cursor = this.drags.size ? "grabbing" : "grab";
  }
  private up = (e: PointerEvent) => {
    if (this.twist?.pointer === e.pointerId) {
      this.move(e, true);
      this.endTwist();
      return;
    }
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    this.invalidate();
    this.move(e, true);
    if (!this.drags.has(e.pointerId)) return;
    this.sendDrag(drag, true);
    this.forgetDrag(drag);
    this.previewRow();
    this.returnToRow(drag);
  };
  private cancel = (e: PointerEvent) => {
    if (this.twist?.pointer === e.pointerId) {
      this.endTwist();
      return;
    }
    const drag = this.drags.get(e.pointerId);
    if (!drag) return;
    this.invalidate();
    this.forgetDrag(drag);
    this.previewRow();
    this.returnToRow(drag);
  };
  // The original pointer stays captured even when a second finger or
  // keyboard focus opens a menu. A release over that menu cannot play.
  private leaveTable = (e: Event) => {
    if (
      this.drags.size &&
      e.target !== this.renderer.domElement &&
      e.target instanceof Element &&
      e.target.closest("button,input,textarea,select,[role=dialog]")
    )
      this.cancelAll();
  };
  private cancelAll = () => {
    this.homeFocus();
    if (!this.drags.size) return;
    const active = [...this.drags.values()];
    for (const drag of active) this.forgetDrag(drag);
    this.previewRow();
    for (const drag of active) this.returnToRow(drag);
    this.invalidate();
  };
  private escape = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.isComposing && this.drags.size) {
      e.preventDefault();
      this.cancelAll();
    }
  };
  // Camera changes and tab switches only cancel fingers still down.
  // Commands already sent remain pinned until the server replies.
  private resetInput() {
    this.cancelAll();
    if (this.drops.size || this.reorders.size || this.publicMoves.size)
      this.invalidate();
    this.drops.clear();
    this.publicMoves.clear();
    this.lifted.clear();
    this.reorders.clear();
    this.preview.clear();
  }
  private visibility = () => {
    if (document.hidden) this.cancelAll();
    else this.invalidate();
  };
  private blocked(id: string, pose: Pose) {
    for (const other of this.items.values()) {
      if (other.type !== "public" || other.id === id || this.held.has(other.id))
        continue;
      const { x, z } = this.meshes.get(other.id)!.position;
      const dx = x - pose.x,
        dz = z - pose.z;
      if (
        dx * dx + dz * dz < 2.06 &&
        overlap(
          pose,
          { x, z, angle: other.track?.angle ?? other.angle },
          0.841,
          1.141,
        )
      )
        return true;
    }
    return false;
  }
  private pin(id: string, pose: Pose) {
    if (this.reduced.matches) return;
    if (this.blocked(id, pose)) {
      this.lifted.set(id, { started: null, height: 0.506 });
      return;
    }
    // If the last rendered pose was still upright (a very fast flick),
    // its centre height doesn't describe a drop. Only follow a flat face.
    const { position, quaternion: q } = this.meshes.get(id)!;
    const height = position.y - 0.24;
    if (height > 0.085 && 2 * (q.y * q.z - q.x * q.w) > 0.997)
      this.lifted.set(id, { started: performance.now(), height });
  }
  private settleDiscards(now: number) {
    // The server resolves neighbours around the pinned release. Until
    // their visible edges separate, rest the piece on top, not inside.
    // Don't run an animation loop while a network response is pending.
    for (const [id, landing] of this.lifted) {
      const pending = this.drops.get(id) ?? this.publicMoves.get(id);
      const pose = pending ?? this.items.get(id)!;
      const mesh = this.meshes.get(id)!;
      if (landing.started === null && !this.blocked(id, pose)) {
        landing.started = now;
        this.invalidate(landingDuration(landing.height) + 8);
      }
      const elapsed = now - (landing.started ?? now);
      if (this.reduced.matches || elapsed >= landingDuration(landing.height)) {
        this.lifted.delete(id);
        mesh.position.set(pose.x, 0.24, pose.z);
        continue;
      }
      liftFlat(
        mesh.position,
        this.camera.position,
        pose,
        landingHeight(elapsed, landing.height),
      );
    }
  }
  private carryTile(mesh: THREE.Group, drag: Drag, now: number) {
    if (drag.type === "public") {
      let lift = 0;
      if (!this.reduced.matches) {
        for (const t of this.items.values()) {
          if (t.type !== "public" || t.id === drag.id) continue;
          const { x, z } = this.meshes.get(t.id)!.position;
          const d = (x - drag.pose.x) ** 2 + (z - drag.pose.z) ** 2;
          if (d < 3.24)
            lift = Math.max(
              lift,
              0.506 * (1 - THREE.MathUtils.smoothstep(d, 2.04, 3.24)),
            );
        }
      }
      liftFlat(mesh.position, this.camera.position, drag.pose, lift);
      mesh.rotation.set(-Math.PI / 2, -drag.pose.angle, 0, "YXZ");
      return;
    }
    const pickup = this.reduced.matches
      ? 1
      : Math.max(drag.pickedUp, Math.min(1, (now - drag.liftAt) / 146));
    let over = 0;
    if (drag.progress > 0.55) {
      for (const t of this.items.values()) {
        if (t.type !== "public") continue;
        const dx = t.x - drag.point.x,
          dz = t.z - drag.point.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 4.84)
          over = Math.max(over, 1 - THREE.MathUtils.smoothstep(d2, 2.41, 4.84));
      }
    }
    const tilt = carry(
      mesh.position,
      this.camera.position,
      drag.anchor,
      drag.point,
      drag.progress,
      pickup,
      this.pitch,
      mesh.userData.patina - 0.5,
      over,
      drag.rail,
    );
    const yaw =
      mesh.userData.turn * (1 - drag.progress) -
      drag.pose.angle * THREE.MathUtils.smoothstep(drag.progress, 0.49, 0.945);
    mesh.rotation.set(tilt, yaw, 0, "YXZ");
  }
  // Software WebGL may take longer than a frame to draw a hand. Let
  // the browser process pointer events and socket updates in the meantime.
  // Submit the newest pose when the old frame is done, without waiting
  // synchronously or filling the GPU queue with obsolete drag positions.
  private frameAvailable(now: number) {
    if (!this.pending) return true;
    const gl = this.renderer.getContext();
    if ("clientWaitSync" in gl && !gl.isContextLost()) {
      const status = gl.clientWaitSync(this.pending, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED && now - this.pendingSince < 1250)
        return false;
      gl.deleteSync(this.pending);
    }
    this.pending = null;
    return true;
  }
  private animate = () => {
    this.frame = 0;
    if (document.hidden || this.disposed || this.contextLost) return;
    const now = performance.now(),
      finalFrame = now >= this.animateUntil;
    if (this.software && !this.frameAvailable(now)) {
      this.frame = requestAnimationFrame(this.animate);
      return;
    }
    if (this.focusOnly) {
      this.focusOnly = false;
      this.present(now);
      return;
    }
    // Cap passive animation, never the input, the network or the final pose.
    if (
      (this.economy || this.software) &&
      !finalFrame &&
      !this.drags.size &&
      !this.returns.size &&
      !this.view &&
      this.lastRender &&
      now - this.lastRender < (this.software ? (this.economy ? 82 : 49) : 31)
    ) {
      this.frame = requestAnimationFrame(this.animate);
      return;
    }
    // Never integrate time spent waiting for input as movement time.
    const seconds = this.lastRender
      ? Math.min(0.04, (now - this.lastRender) / 1000)
      : 1 / 60;
    this.lastRender = now;
    this.moveCamera(now);
    const target = this.target;
    const dragging = this.held;
    const reveal = this.snapshot?.reveal;
    const holdRow =
      !dragging.size && !this.reduced.matches && this.movements.holdRow(now);
    for (const [id, mesh] of this.meshes) {
      const item = this.items.get(id)!;
      if (item.tipDelay !== undefined) {
        const t = this.reduced.matches
          ? 1
          : THREE.MathUtils.clamp(
              (now - this.revealAt - item.tipDelay) / 585,
              0,
              1,
            );
        // Tip toward the felt. Speed up as gravity takes over and use
        // the support radius of the rounded tile to keep its toe grounded.
        const fall = Math.min(1, t / 0.84);
        const turn = fall * fall * (1.65 - 0.65 * fall);
        const tilt =
          (-Math.PI / 2) * turn +
          (t > 0.84 ? 0.044 * Math.sin(((t - 0.84) * Math.PI) / 0.16) : 0);
        const lift = 0.058 + 0.512 * Math.cos(tilt) - 0.182 * Math.sin(tilt);
        const shift = 0.28 * (1 - turn);
        mesh.position.set(
          item.x - Math.sin(item.angle) * shift,
          lift,
          item.z + Math.cos(item.angle) * shift,
        );
        mesh.rotation.set(tilt, -item.angle, 0, "YXZ");
        continue;
      }
      const drag = dragging.get(id);
      if (drag) {
        this.carryTile(mesh, drag, now);
        continue;
      }
      const drop = this.drops.get(id) ?? this.publicMoves.get(id);
      if (drop) {
        mesh.position.set(drop.x, 0.24, drop.z);
        mesh.rotation.set(0, -drop.angle, 0);
        mesh.rotateX(-Math.PI / 2);
        continue;
      }
      if (item.track) {
        const track = item.track;
        if (!this.reduced.matches && !finalFrame && track.sample(now)) {
          mesh.position.set(track.x, item.y, track.z);
          mesh.rotation.set(-Math.PI / 2, -track.angle, 0, "YXZ");
        } else {
          item.track = undefined;
          mesh.position.set(item.x, item.y, item.z);
          mesh.rotation.set(-Math.PI / 2, -item.angle, 0, "YXZ");
        }
        continue;
      }
      const rack = item.type === "hand";
      const turn = rack ? mesh.userData.turn : 0;
      let handTilt = rack
        ? rackTilt(this.pitch, mesh.userData.patina - 0.5)
        : 0;
      const support = rack ? foot(handTilt) : item.y;
      const flight = this.flights.get(id),
        to = target.set(
          (this.preview.get(id) ?? item.x) + (rack ? mesh.userData.dx : 0),
          support + (item.type === "hand" && this.selected === id ? 0.25 : 0),
          item.z + (rack ? mesh.userData.dz : 0),
        );
      const path = this.returns.get(id);
      if (path && rack) {
        const t = this.reduced.matches
          ? 1
          : Math.min(1, (now - path.started) / path.duration);
        if (t < 1) {
          const rest = this.normalPose.setFromEuler(
            this.handOrientation.set(handTilt, -item.angle + turn, 0, "YXZ"),
          );
          recover(path, mesh.position, mesh.quaternion, to, rest, t);
          continue;
        }
        this.returns.delete(id);
        if (now - path.started < path.duration + 160)
          playCue(path.insert ? "rack" : "tap");
        mesh.position.copy(to);
      } else if (flight) {
        const t = this.reduced.matches
            ? 1
            : THREE.MathUtils.clamp(
                (now - flight.started) / flight.duration,
                0,
                1,
              ),
          ease = t * t * (3 - 2 * t);
        if (t >= 1) {
          mesh.position.copy(to);
          if (
            item.type === "public" &&
            now - flight.started < flight.duration + 160
          )
            playCue("drop");
          this.flights.delete(id);
        } else if (!flight.deal) {
          const rest = this.normalPose.setFromEuler(
            this.handOrientation.set(
              item.flat ? (item.hidden ? Math.PI / 2 : -Math.PI / 2) : handTilt,
              -item.angle + turn,
              0,
              "YXZ",
            ),
          );
          place(flight, mesh.position, mesh.quaternion, to, rest, t);
          continue;
        } else {
          mesh.position.copy(flight.from).lerp(to, ease);
          handTilt = THREE.MathUtils.lerp(-Math.PI / 2, handTilt, ease);
          mesh.position.y = foot(handTilt) + Math.sin(t * Math.PI) * 0.14;
        }
      } else if (rack && holdRow) {
        continue;
      } else if (finalFrame) {
        // A blend of 1 can differ by an ulp, especially when a
        // rejected drop returns to a slot near the center line.
        mesh.position.copy(to);
      } else {
        const slot = rack ? slideSlot(mesh.position.x, to.x, seconds) : 0;
        mesh.position.lerp(to, 1 - Math.exp(-seconds * 18));
        if (rack) mesh.position.x = slot;
      }
      let yaw = -item.angle + turn;
      if (
        item.type === "public" &&
        !flight &&
        mesh.userData.presented &&
        !finalFrame
      ) {
        // The network normalises yaw to +/-pi. Travel along the short
        // arc even when the response crosses that seam.
        const q = mesh.quaternion;
        const last = 2 * Math.atan2(q.y, q.w);
        const delta = wrapAngle(last - yaw);
        if (Math.abs(delta) > 0.0001) yaw += delta * Math.exp(-seconds * 26);
      }
      mesh.rotation.set(0, yaw, 0);
      if (item.flat) mesh.rotateX(item.hidden ? Math.PI / 2 : -Math.PI / 2);
      else if (item.type === "hand") mesh.rotateX(handTilt);
    }
    if (this.lifted.size) this.settleDiscards(now);
    if (this.movements.advance(now, this.meshes)) this.packStatic();
    let targetZone = false;
    for (const d of dragging.values())
      if (d.type === "public" || (d.progress > 0.14 && this.canDiscard(d)))
        targetZone = true;
    this.table.setDropArea(targetZone, this.seat() % 2 !== 0);
    this.factory.begin();
    for (const [id, mesh] of this.meshes) {
      if (this.movements.has(id)) {
        // The last few frames are only the hand withdrawing. Keep the
        // proxy in sync so the newly landed draw can be picked up.
        mesh.userData.presented = !this.movements.arriving(id);
      } else {
        mesh.userData.presented = true;
        this.factory.add(
          dragging.has(id) || id === this.selected || this.flights.has(id)
            ? mesh
            : this.movements.rackPose(id, mesh),
          id === reveal?.tile.id
            ? "winner"
            : id === this.drawn ||
                id === this.selected ||
                (this.lastDiscard?.id === id &&
                  now - this.lastDiscard.at < 900),
        );
      }
    }
    this.movements.submit(this.factory);
    const updated = this.factory.flush();
    const dealerSide =
      ((this.snapshot?.game?.dealer ?? 0) - this.seat() + 4) % 4;
    this.dice.frame(
      this.reduced.matches || reveal || this.snapshot?.publicTiles.length
        ? null
        : this.snapshot?.dice,
      dealerSide,
      now - this.diceRollAt,
    );
    const last = this.lastDiscard;
    const landed =
      last &&
      now >= last.at &&
      now - last.at <= 930 &&
      this.items.get(last.id)?.type === "public"
        ? this.meshes.get(last.id)
        : null;
    const posture = this.optics.shutter(
      this.camera,
      now,
      this.actor.side,
      this.actor.grip,
      this.actor.lean,
      this.reduced.matches,
      this.actor.target,
      landed && last
        ? { point: landed.position, age: (now - last.at) * 0.001 }
        : undefined,
      (this.animateUntil - now) * 0.001,
    );
    this.actor.fitSleeve(posture, now * 0.001);
    // An uninterrupted drag outlives the pickup animation. Only a scaled
    // exposure needs an extra full-resolution frame when the finger stops.
    const scaled = this.optics.render(
      this.renderer,
      this.scene,
      this.camera,
      now,
      updated,
      this.actor.side >= 0 || this.dice.mesh.visible,
      this.actor,
      !this.reduced.matches &&
        !reveal &&
        (this.movements.busy ||
          this.flights.size > 0 ||
          this.returns.size > 0 ||
          (!!this.view && !this.drags.size) ||
          (dragging.size > 0 && (!finalFrame || this.dragInput))),
    );
    this.dragInput = false;
    const canvas = this.renderer.domElement;
    if (
      (!reveal || this.reduced.matches || now - this.revealAt >= 1700) &&
      !this.flights.size &&
      !this.returns.size &&
      !this.movements.busy &&
      canvas.getAttribute("aria-busy") !== "false"
    )
      canvas.setAttribute("aria-busy", "false");
    if (
      !this.frame &&
      (scaled ||
        !finalFrame ||
        this.flights.size > 0 ||
        (this.view && !this.drags.size) ||
        this.returns.size > 0 ||
        this.movements.busy)
    )
      this.frame = requestAnimationFrame(this.animate);
    this.present(now);
  };
  private present(now: number) {
    const moving = this.optics.present(
      this.renderer,
      this.camera,
      this.reduced.matches ||
        this.software ||
        !!this.drags.size ||
        !!this.snapshot?.reveal,
    );
    if (moving) this.requestFocusFrame();
    if (this.software) {
      const gl = this.renderer.getContext();
      if ("fenceSync" in gl && !gl.isContextLost()) {
        this.pending = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        this.pendingSince = now;
        gl.flush();
      }
    }
  }
  dispose() {
    this.disposed = true;
    this.models.abort();
    clearTimeout(this.drawTimer);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.resetInput();
    window.removeEventListener("blur", this.cancelAll);
    document.removeEventListener("pointerdown", this.leaveTable, true);
    document.removeEventListener("focusin", this.leaveTable, true);
    window.removeEventListener("keydown", this.escape, true);
    this.label.dispose();
    document.removeEventListener("visibilitychange", this.visibility);
    const c = this.renderer.domElement;
    c.removeEventListener("pointerdown", this.down);
    c.removeEventListener("pointermove", this.move);
    c.removeEventListener("pointerleave", this.homeFocus);
    c.removeEventListener("pointercancel", this.homeFocus);
    c.removeEventListener("pointerup", this.up);
    c.removeEventListener("wheel", this.wheel);
    c.removeEventListener("pointercancel", this.cancel);
    c.removeEventListener("lostpointercapture", this.cancel);
    c.removeEventListener("contextmenu", this.context);
    c.removeEventListener("webglcontextlost", this.lost);
    c.removeEventListener("webglcontextrestored", this.restored);
    const gl = this.renderer.getContext();
    if (this.pending && "deleteSync" in gl && !gl.isContextLost())
      gl.deleteSync(this.pending);
    this.pending = null;
    this.dice.dispose();
    this.table.dispose();
    this.actor.dispose();
    this.optics.dispose();
    this.factory.dispose();
    this.renderer.dispose();
    c.remove();
  }
}
