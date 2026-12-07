import { tableRow } from "../shared/hand-row";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { TileFactory, surfaceTexture, diceTexture } from "./tiles";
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
};
export type SceneCommand = (
  c: Record<string, unknown>,
  onResult?: (ok: boolean) => void,
) => void;
export class TableScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 150);
  private factory = new TileFactory(() => this.invalidate());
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
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
  private frame = 0;
  private animateUntil = 0;
  private needsRender = true;
  private lastRender = 0;
  private invalidate = () => {
    this.animateUntil = performance.now() + 1000;
    this.needsRender = true;
  };
  private observer: ResizeObserver;
  private dice = new THREE.Group();
  private lastDice = "";
  private selected: string | null = null;
  private pitch = 33;
  private flights = new Map<
    string,
    { from: THREE.Vector3; started: number; duration: number }
  >();
  private ghosts: {
    mesh: THREE.Group;
    from: THREE.Vector3;
    to: THREE.Vector3;
    started: number;
    target: string;
  }[] = [];
  private lastMotion = 0;
  private lastDiscard: { id: string; at: number } | null = null;
  private discardRing: THREE.Mesh;

  private resources: (THREE.Material | THREE.BufferGeometry | THREE.Texture)[] =
    [];
  private anonymous: THREE.InstancedMesh[] = [];
  private diceRollAt = 0;
  private selectionRing = new THREE.Mesh(
    new THREE.RingGeometry(0.51, 0.55, 40),
    new THREE.MeshBasicMaterial({
      color: 0xe2c381,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
    }),
  );
  constructor(
    private host: HTMLDivElement,
    private send: SceneCommand,
    private select: (id: string | null) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x152322);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.domElement.setAttribute("aria-label", "可拖动的三维麻将桌");
    this.renderer.domElement.setAttribute("role", "img");
    this.host.append(this.renderer.domElement);
    this.scene.fog = new THREE.Fog(0x152322, 38, 75);
    this.camera.position.set(0, 11, 18);
    this.camera.lookAt(0, 0, 0.8);
    this.scene.add(new THREE.HemisphereLight(0xe6f4ef, 0x1e332e, 1.6));
    const light = new THREE.DirectionalLight(0xfff4e0, 2.5);
    light.position.set(-9, 20, 10);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    Object.assign(light.shadow.camera, {
      left: -15,
      right: 15,
      top: 15,
      bottom: -15,
      near: 0.1,
      far: 60,
    });
    light.shadow.bias = -0.0003;
    light.shadow.normalBias = 0.035;
    this.scene.add(light);
    const rim = new THREE.DirectionalLight(0xc1ded5, 0.8);
    rim.position.set(8, 12, -10);
    this.scene.add(rim);
    const woodMap = surfaceTexture("wood"),
      feltMap = surfaceTexture("felt");
    this.resources.push(woodMap, feltMap);
    const wood = new THREE.MeshStandardMaterial({
        map: woodMap,
        roughness: 0.52,
      }),
      felt = new THREE.MeshStandardMaterial({
        map: feltMap,
        color: 0xffffff,
        roughness: 1,
      }),
      edge = new THREE.MeshStandardMaterial({
        color: 0x161b17,
        roughness: 0.5,
      });
    this.resources.push(wood, felt, edge);
    const box = (
      w: number,
      h: number,
      d: number,
      r: number,
      mat: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
    ) => {
      const geo = new RoundedBoxGeometry(w, h, d, 4, r);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.resources.push(geo);
      this.scene.add(mesh);
      return mesh;
    };
    box(23.5, 1.05, 18.5, 0.5, wood, 0, -0.64, 0);
    box(22.35, 0.18, 17.5, 0.45, edge, 0, -0.15, 0);
    box(21.95, 0.12, 17.1, 0.4, felt, 0, -0.03, 0);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0d1715,
      roughness: 1,
    });
    this.resources.push(floorMat);
    box(150, 0.2, 150, 0.05, floorMat, 0, -2, 0);
    // Quiet room details, generated as geometry so lighting and parallax remain real.
    const brass = new THREE.MeshStandardMaterial({
      color: 0x927548,
      roughness: 0.38,
      metalness: 0.55,
    });
    this.resources.push(brass);
    for (let i = 0; i < 8; i++)
      box(0.09, 8, 0.09, 0.02, wood, -15 + i * 0.35, 2, -10);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffdfa0,
      emissive: 0xffc565,
      emissiveIntensity: 0.5,
      roughness: 0.8,
    });
    this.resources.push(lampMat);
    box(1, 2.2, 1, 0.08, lampMat, -12.7, 1, -7);
    box(1.25, 0.15, 1.25, 0.04, brass, -12.7, -0.16, -7);
    box(1.25, 0.15, 1.25, 0.04, brass, -12.7, 2.2, -7);
    const glow = new THREE.PointLight(0xffce7c, 15, 12);
    glow.position.set(-12.5, 2, -7);
    this.scene.add(glow);
    for (const [geometry, material] of [
      [this.factory.geometry, this.factory.ivory],
      [this.factory.backGeometry, this.factory.back],
    ] as const) {
      const mesh = new THREE.InstancedMesh(geometry, material, 192);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.count = 0;
      this.anonymous.push(mesh);
      this.scene.add(mesh);
    }
    this.scene.add(this.dice);
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
    this.discardRing = this.selectionRing.clone();
    this.discardRing.visible = false;
    this.discardRing.scale.setScalar(1.4);
    this.scene.add(this.discardRing);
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
    this.frame = requestAnimationFrame(this.animate);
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
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1.45 ? 48 : 42;
    this.camera.updateProjectionMatrix();
  }
  setView(pitch: number) {
    this.cancelAll();
    this.invalidate();
    this.pitch = Math.max(25, Math.min(80, pitch));
  }
  private wallPoint(index: number) {
    const side = Math.floor(index / 32),
      stack = Math.floor((index % 32) / 2);
    const p = this.rotate((stack - 7.5) * 0.86, 6.7, (side * Math.PI) / 2),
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
    this.invalidate();
    const previous = this.snapshot;
    const changedRound = previous?.roundId !== snapshot?.roundId;
    if (changedRound) {
      this.lastMotion = 0;
      this.lastDiscard = null;
      this.flights.clear();
      this.drops.clear();
      for (const g of this.ghosts) this.scene.remove(g.mesh);
      this.ghosts = [];
    }
    this.snapshot = snapshot;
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
        this.scene.add(mesh);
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
      const p = this.rotate((stack - 7.5) * 0.86, 6.7, (side * Math.PI) / 2);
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
        y: 0.26 + layer * 0.49,
        flat: true,
        hidden: snapshot?.game?.indicator?.position !== index,
        scale: 1,
      });
    }
    if (snapshot) {
      for (const t of snapshot.hand)
        next.push({ ...t, type: "hand", y: 0.63, flat: false });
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
      const rowFor = (seat: number) =>
        tableRow(
          snapshot.players.find((p) => p.seat === seat)!.handCount,
          (snapshot.game?.melds ?? [])
            .filter((m) => m.seat === seat)
            .map((m) => m.tiles.length),
        );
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
            y: 0.28,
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
    const dummy = new THREE.Object3D();
    for (let i = 0; i < anonymous.length; i++) {
      const item = anonymous[i];
      dummy.position.set(item.x, item.y, item.z);
      dummy.rotation.set(0, -item.angle, 0);
      if (item.flat) dummy.rotateX(Math.PI / 2);
      dummy.scale.setScalar(
        this.ghosts.some((g) => g.target === item.id) ? 0 : (item.scale ?? 1),
      );
      dummy.updateMatrix();
      this.anonymous[0].setMatrixAt(i, dummy.matrix);
      const backMatrix = dummy.matrix
        .clone()
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.23));
      this.anonymous[1].setMatrixAt(i, backMatrix);
    }
    for (const mesh of this.anonymous) {
      mesh.count = anonymous.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    const interactive = next.filter(
      (item) =>
        item.type === "hand" ||
        item.type === "public" ||
        item.type === "meld" ||
        item.type === "indicator",
    );
    const previousItems = this.items;
    this.items = new Map(interactive.map((item) => [item.id, item]));
    for (const [id, mesh] of this.meshes)
      if (!this.items.has(id)) {
        this.scene.remove(mesh);
        this.meshes.delete(id);
        this.flights.delete(id);
        for (const [pointer, drag] of this.drags)
          if (drag.id === id) this.drags.delete(pointer);
      }
    for (const item of interactive) {
      if (!this.meshes.has(item.id)) {
        const mesh = this.factory.make(item.kind);
        mesh.userData.id = item.id;
        mesh.traverse((child) => (child.userData.id = item.id));
        mesh.position.set(item.x, item.y, item.z);
        this.meshes.set(item.id, mesh);
        this.scene.add(mesh);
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
        (!old || old.type !== item.type) &&
        item.type !== "indicator" &&
        !dropped
      ) {
        let from = old
          ? mesh.position.clone()
          : new THREE.Vector3(item.x, item.y, item.z);
        if (item.type === "hand" && !old) {
          const draw = motions.find(
            (m) => m.kind === "draw" && m.tile?.id === item.id,
          );
          from = this.wallPoint(draw?.position ?? snapshot.cut ?? 0);
        } else if (item.type === "public") {
          if (!old)
            from = this.handPoint(
              snapshot.players.find((p) => p.id === item.owner)?.seat ?? 0,
            );
          this.lastDiscard = { id: item.id, at: performance.now() };
        }
        this.flights.set(item.id, {
          from,
          started: performance.now(),
          duration: item.type === "public" ? 220 : 650,
        });
      }
      mesh.scale.setScalar(item.scale ?? 1);
      mesh.userData.type = item.type;
    }
    const key = snapshot?.dice?.join(",") ?? "";
    if (key !== this.lastDice) {
      this.lastDice = key;
      this.diceRollAt = performance.now();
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
    if (!id) return;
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
    this.select(id);
    const offset = new THREE.Vector3(item.x, 0, item.z).sub(point);
    this.invalidate();
    this.drags.set(e.pointerId, {
      id,
      pointer: e.pointerId,
      offset,
      pose: { x: item.x, z: item.z, angle: item.angle },
      type: item.type as "hand" | "public",
      lastSent: 0,
    });
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grabbing";
    e.preventDefault();
  };
  private move = (e: PointerEvent) => {
    const drag = this.drags.get(e.pointerId);
    const point = this.project(e);
    if (!drag || !point) return;
    this.invalidate();
    const p = point.add(drag.offset);
    drag.pose.x = Math.max(-8.2, Math.min(8.2, p.x));
    drag.pose.z =
      drag.type === "hand" && p.z >= 6.1
        ? 8
        : Math.max(-4.5, Math.min(8.1, p.z));
    const mesh = this.meshes.get(drag.id);
    if (mesh) {
      mesh.position.set(
        drag.pose.x,
        drag.type === "hand" && drag.pose.z >= 6.1 ? 0.88 : 0.28,
        drag.pose.z,
      );
    }
    if (performance.now() - drag.lastSent > 65) {
      this.sendDrag(drag, false);
      drag.lastSent = performance.now();
    }
    e.preventDefault();
  };
  private sendDrag(drag: Drag, final: boolean) {
    if (!this.active) return;
    const { x, z, angle } = drag.pose;
    if (drag.type === "hand") {
      if (z >= 6.1) {
        this.send({ type: "moveHand", tileId: drag.id, x, z, angle });
      } else if (
        final &&
        this.snapshot?.turnId === this.snapshot?.myId &&
        !this.snapshot?.paused &&
        (!this.snapshot?.game || this.snapshot.game.phase === "turn") &&
        Math.abs(x) <= 5.8 &&
        Math.abs(z) <= 4.5
      ) {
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
    this.sendDrag(drag, true);
    this.drags.delete(e.pointerId);
    if (this.renderer.domElement.hasPointerCapture(e.pointerId))
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = "grab";
  };
  private cancel = (e: PointerEvent) => {
    this.invalidate();
    this.drags.delete(e.pointerId);
    this.renderer.domElement.style.cursor = "grab";
  };
  private cancelAll = () => {
    this.invalidate();
    this.drops.clear();
    for (const pointer of this.drags.keys())
      if (this.renderer.domElement.hasPointerCapture(pointer))
        this.renderer.domElement.releasePointerCapture(pointer);
    this.drags.clear();
  };
  private visibility = () => {
    if (document.hidden) this.cancelAll();
    else this.invalidate();
  };
  private animate = () => {
    this.frame = requestAnimationFrame(this.animate);
    const now = performance.now();
    if (
      document.hidden ||
      (!this.needsRender && now > this.animateUntil && !this.drags.size)
    )
      return;
    const finalFrame = now >= this.animateUntil;
    const seconds = this.lastRender ? (now - this.lastRender) / 1000 : 1 / 60;
    this.lastRender = now;
    this.needsRender = !finalFrame;
    // Pull back as the table becomes vertical in screen space, keeping both hand rows visible.
    const distance = 20.4 + 6 * Math.max(0, (this.pitch - 33) / 47);
    const target = new THREE.Vector3(
      0,
      Math.sin((this.pitch * Math.PI) / 180) * distance,
      0.8 + Math.cos((this.pitch * Math.PI) / 180) * distance,
    );
    this.camera.position.lerp(
      target,
      finalFrame ? 1 : 1 - Math.exp(-seconds * 4),
    );
    this.camera.lookAt(0, 0, 0.8);
    const dragging = new Set([...this.drags.values()].map((d) => d.id));
    for (const [id, mesh] of this.meshes) {
      const item = this.items.get(id)!;
      const drop = this.drops.get(id);
      if (drop) {
        mesh.position.set(drop.x, 0.28, drop.z);
        mesh.rotation.set(0, -drop.angle, 0);
        mesh.rotateX(-Math.PI / 2);
        continue;
      }
      if (!dragging.has(id)) {
        const flight = this.flights.get(id),
          to = new THREE.Vector3(item.x, item.y, item.z);
        if (flight) {
          const t = Math.min(1, (now - flight.started) / flight.duration),
            ease = t * t * (3 - 2 * t);
          mesh.position.copy(flight.from).lerp(to, ease);
          mesh.position.y +=
            Math.sin(t * Math.PI) *
            (item.type === "meld" ? 2.2 : item.type === "public" ? 0.25 : 1.2);
          if (t >= 1) this.flights.delete(id);
        } else
          mesh.position.lerp(to, finalFrame ? 1 : 1 - Math.exp(-seconds * 18));
      } else this.flights.delete(id);
      mesh.rotation.set(0, -item.angle, 0);
      const drag = [...this.drags.values()].find((d) => d.id === id);
      if (item.flat || (drag?.type === "hand" && drag.pose.z < 6.1))
        mesh.rotateX(item.hidden ? Math.PI / 2 : -Math.PI / 2);
    }
    let landed = false;
    this.ghosts = this.ghosts.filter((g) => {
      const t = Math.min(1, (now - g.started) / 650);
      g.mesh.position.copy(g.from).lerp(g.to, t * t * (3 - 2 * t));
      g.mesh.position.y += Math.sin(t * Math.PI) * 1.3;
      if (t >= 1) {
        this.scene.remove(g.mesh);
        landed = true;
        return false;
      }
      return true;
    });
    if (landed) this.update(this.snapshot);
    const recent =
      this.lastDiscard && now - this.lastDiscard.at < 900
        ? this.meshes.get(this.lastDiscard.id)
        : null;
    this.discardRing.visible = !!recent;
    if (recent)
      this.discardRing.position.set(recent.position.x, 0.14, recent.position.z);
    const selected = this.selected && this.meshes.get(this.selected);
    this.selectionRing.visible = !!selected;
    if (selected)
      this.selectionRing.position.set(
        selected.position.x,
        0.13,
        selected.position.z,
      );
    const t = Math.min(1, (performance.now() - this.diceRollAt) / 850);
    this.dice.visible = !!this.snapshot?.dice && t < 1;
    this.dice.position.y = Math.sin(t * Math.PI) * 1.5;
    this.dice.rotation.set((1 - t) * Math.PI * 2, (1 - t) * Math.PI * 3, 0);
    this.renderer.render(this.scene, this.camera);
  };
  dispose() {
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
    this.anonymous.forEach((m) => m.dispose());
    this.factory.dispose();
    this.resources.forEach((r) => r.dispose());
    this.selectionRing.geometry.dispose();
    (this.selectionRing.material as THREE.Material).dispose();
    this.renderer.dispose();
    c.remove();
  }
}
