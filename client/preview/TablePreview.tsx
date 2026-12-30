import { useEffect, useRef, useState } from "react";
import { TableScene, type TablePosition } from "../TableScene";
import { Icon } from "../components/Icon";
import { SoundButton } from "../components/Sound";
import positions from "./positions.json";
import { views } from "../views";
import { Practice } from "./practice";
import "./preview.css";

// Only the public preview link mounts this scene. The rehearsal stays
// local to the tab even if a live game is saved. See tools/capture/preview.mts.
const shots = positions as TablePosition[];
const startHandsOn =
  new URLSearchParams(location.search).get("practice") === "1";
const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function TablePreview() {
  const host = useRef<HTMLDivElement>(null);
  const table = useRef<TableScene | null>(null);
  const [ready, setReady] = useState(false),
    [failed, setFailed] = useState(false);
  const bench = useRef<Practice | null>(null);
  const [practice, setPractice] = useState(startHandsOn),
    [played, setPlayed] = useState(false),
    [view, setView] = useState(startHandsOn ? 1 : 0),
    [take, setTake] = useState(0);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    const el = host.current!;
    let scene: TableScene;
    try {
      scene = new TableScene(
        el,
        (command, done) => {
          const local = bench.current;
          // As in a live room, finish pointer capture before the reply
          // can replace a hand tile with its public counterpart.
          queueMicrotask(() => {
            if (bench.current !== local || !local?.move(command))
              return done?.(false);
            scene.update(local.position);
            if (command.type === "discard") {
              scene.setSelection(null);
              setPlayed(true);
            }
            done?.(true);
          });
        },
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
    const { pitch, zoom, yaw } = views[startHandsOn ? 1 : 0];
    scene.setView(pitch, zoom, yaw);
    try {
      scene.setEconomy(localStorage.getItem("oujian.economy") === "1");
    } catch {
      // Private browsing can disable storage. The preview needs no account.
    }
    scene.update(startHandsOn ? shots.at(-1)! : shots[0]);
    return () => {
      table.current = null;
      bench.current = null;
      scene.dispose();
    };
  }, []);
  useEffect(() => {
    const scene = table.current;
    if (!scene) return;
    const { pitch, zoom, yaw } = views[view];
    scene.setView(pitch, zoom, yaw, true);
  }, [view]);
  useEffect(() => {
    const scene = table.current;
    if (!scene || !ready) return;
    setFinished(false);
    setPlayed(false);
    scene.setActive(false);
    scene.setSelection(null);
    // Clear the previous round before reusing motion IDs on replay.
    scene.update(null);
    const canvas = host.current!.querySelector("canvas")!;
    if (practice) {
      bench.current = new Practice(shots.at(-1)!);
      scene.update(bench.current.position);
      scene.setActive(true);
      canvas.setAttribute("aria-label", "试手牌桌，左右理牌，拖至桌心出牌");
      return;
    }
    bench.current = null;
    canvas.setAttribute("aria-label", "四人温州麻将的三维回放");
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
  }, [ready, take, practice]);
  const action = practice ? (played ? "收回" : "重摆") : "重播";
  function retry() {
    const local = bench.current;
    if (local?.takeBack()) {
      table.current?.setSelection(null);
      table.current?.update(local.position);
      setPlayed(false);
    } else setTake((n) => n + 1);
  }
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
          <span>
            {practice
              ? played
                ? "可收回再打"
                : "左右理牌 · 拖到桌心出牌"
              : "牌局回放"}
          </span>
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
          <SoundButton />
          <button
            disabled={!ready}
            onClick={() => {
              if (!practice) setView(1);
              setPractice(!practice);
            }}
          >
            {practice ? "回放" : "试手"}
          </button>
          <button
            disabled={!ready}
            onClick={retry}
            aria-label={action}
            title={action}
            data-finished={finished}
          >
            <Icon name="rotate" size={18} />
            <span>{action}</span>
          </button>
          <a href="/">
            去玩 <Icon name="exit" size={17} />
          </a>
        </div>
      </footer>
    </main>
  );
}
