import { useEffect, useRef, useState } from "react";
import { TableScene, type TablePosition } from "../TableScene";
import { Icon } from "../components/Icon";
import positions from "./positions.json";
import "./preview.css";

// Opened only by a preview link. There is no useRoom, seat token, clock
// from a live match, or command sender here. See tools/capture/preview.mts.
const shots = positions as TablePosition[];
const views = [
  { name: "全桌", pitch: 25, zoom: 75, yaw: -7 },
  { name: "近桌", pitch: 33, zoom: 98, yaw: 0 },
  { name: "俯视", pitch: 68, zoom: 97, yaw: 0 },
];
const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function TablePreview() {
  const host = useRef<HTMLDivElement>(null);
  const table = useRef<TableScene | null>(null);
  const [ready, setReady] = useState(false),
    [failed, setFailed] = useState(false);
  const [view, setView] = useState(0),
    [take, setTake] = useState(0);
  const [finished, setFinished] = useState(false);
  const camera = useRef({ ...views[0] });
  useEffect(() => {
    const el = host.current!;
    let scene: TableScene;
    try {
      scene = new TableScene(
        el,
        () => {},
        () => {},
        () => setReady(true),
      );
    } catch {
      setFailed(true);
      return;
    }
    table.current = scene;
    const canvas = el.querySelector("canvas")!;
    canvas.setAttribute("aria-label", "四人温州麻将的三维回放");
    const { pitch, zoom, yaw } = camera.current;
    scene.setView(pitch, zoom, yaw);
    try {
      scene.setEconomy(localStorage.getItem("oujian.economy") === "1");
    } catch {
      // Private browsing can disable storage. The preview needs no account.
    }
    scene.update(shots[0]);
    return () => {
      table.current = null;
      scene.dispose();
    };
  }, []);
  useEffect(() => {
    const scene = table.current;
    if (!scene) return;
    const from = { ...camera.current },
      to = views[view];
    if (from.pitch === to.pitch && from.yaw === to.yaw && from.zoom === to.zoom)
      return;
    const start = performance.now();
    let id = 0;
    const move = (now: number) => {
      const t = reduced() ? 1 : Math.min(1, (now - start) / 548);
      const k = t * t * (3 - 2 * t);
      const lerp = (a: number, b: number) => a + (b - a) * k;
      const pose = (camera.current = {
        name: to.name,
        pitch: lerp(from.pitch, to.pitch),
        yaw: lerp(from.yaw, to.yaw),
        zoom: lerp(from.zoom, to.zoom),
      });
      scene.setView(pose.pitch, pose.zoom, pose.yaw);
      if (t < 1) id = requestAnimationFrame(move);
    };
    move(start);
    return () => cancelAnimationFrame(id);
  }, [view]);
  useEffect(() => {
    const scene = table.current;
    if (!scene || !ready) return;
    setFinished(false);
    // Clear the previous round before reusing motion IDs on replay.
    scene.update(null);
    scene.update(shots[0]);
    if (reduced() && !take) {
      scene.update(shots[shots.length - 1]);
      setFinished(true);
      return;
    }
    let next = 1,
      timer = 0;
    const play = () => {
      clearTimeout(timer);
      if (document.hidden || next > shots.length) return;
      const duration =
        next === 1
          ? 3650
          : next === shots.length
            ? 3470
            : Math.max(
                1580,
                (shots[next - 1].game?.motions.length ?? 0) * 1620,
              );
      scene.animateFor(duration);
      timer = window.setTimeout(() => {
        if (next === shots.length) {
          setFinished(true);
          next++;
          return;
        }
        scene.update(shots[next++]);
        play();
      }, duration);
    };
    play();
    document.addEventListener("visibilitychange", play);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", play);
    };
  }, [ready, take]);
  return (
    <main className="preview">
      <div className="preview-stage" ref={host}>
        {(!ready || failed) && (
          <p className="preview-loading" role="status">
            {failed
              ? "浏览器无法启用 3D，请使用支持 WebGL 的浏览器"
              : "正在摆桌…"}
          </p>
        )}
      </div>
      <footer className="preview-tools">
        <div className="preview-title">
          <strong>瓯间</strong>
          <span>牌局回放</span>
        </div>
        <div role="group" aria-label="回放视角" className="preview-cameras">
          {views.map(({ name }, i) => (
            <button
              key={name}
              aria-pressed={view === i}
              onClick={() => setView(i)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="preview-actions">
          <button
            disabled={!ready}
            onClick={() => setTake((n) => n + 1)}
            aria-label="重播"
            title="重播"
            data-finished={finished}
          >
            <Icon name="rotate" size={18} />
            <span>重播</span>
          </button>
          <a href="/">
            去玩 <Icon name="exit" size={17} />
          </a>
        </div>
      </footer>
    </main>
  );
}
