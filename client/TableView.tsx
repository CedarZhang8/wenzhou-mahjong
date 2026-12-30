import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TableScene, type SceneCommand } from "./TableScene";
import type { Showdown } from "./showdown";
import type { Snapshot } from "../shared/protocol";
export default function TableView({
  snapshot,
  reveal,
  replay,
  active,
  covered,
  pendingAction,
  send,
  selected,
  onSelect,
  pitch,
  zoom,
  yaw,
  economy,
}: {
  snapshot: Snapshot | null;
  reveal: Showdown | null;
  replay: number;
  active: boolean;
  covered: boolean;
  pendingAction: boolean;
  send: SceneCommand;
  selected: string | null;
  onSelect: (id: string | null) => void;
  pitch: number;
  zoom: number;
  yaw: number;
  economy: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    scene = useRef<TableScene | null>(null),
    sendRef = useRef(send),
    selectRef = useRef(onSelect);
  const [error, setError] = useState("");
  sendRef.current = send;
  selectRef.current = onSelect;
  useLayoutEffect(() => {
    try {
      scene.current = new TableScene(
        ref.current!,
        (c, onResult) => sendRef.current(c, onResult),
        (id) => selectRef.current(id),
      );
    } catch {
      setError("当前浏览器无法启用 3D。请使用支持 WebGL 的 Safari 或 Chrome。");
    }
    return () => scene.current?.dispose();
  }, []);
  useEffect(() => scene.current?.setEconomy(economy), [economy]);
  useLayoutEffect(
    () => scene.current?.setActive(active, covered),
    [active, covered],
  );
  useLayoutEffect(() => {
    scene.current?.update(
      snapshot && (reveal || pendingAction)
        ? { ...snapshot, ...(reveal ? { reveal, replay } : {}), pendingAction }
        : snapshot,
    );
  }, [snapshot, reveal, replay, pendingAction]);
  useEffect(() => scene.current?.setSelection(selected), [selected]);
  useEffect(
    () => scene.current?.setView(pitch, zoom, yaw, true),
    [pitch, zoom, yaw],
  );
  return (
    <div className="table-canvas" ref={ref}>
      {error && (
        <div className="graphics-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
