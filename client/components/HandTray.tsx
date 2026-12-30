import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "../../shared/protocol";
import { discardTurn, projectedHand, type RackStep } from "../play-intent";
import type { SceneCommand } from "../TableScene";
import { tileAsset, tileName } from "../tile-names";
import { Icon } from "./Icon";
import { playCue } from "../sounds";
import { useRackDrag } from "./useRackDrag";

export function HandTray({
  s,
  visible,
  enabled,
  selected,
  select,
  close,
  send,
}: {
  s: Snapshot;
  visible: boolean;
  enabled: boolean;
  selected: string | null;
  select: (id: string) => void;
  close: () => void;
  send: SceneCommand;
}) {
  // The service sends the authoritative hand immediately before its ack.
  // Replay only unacknowledged absolute slots. A repeated step can arrive
  // before the first snapshot, including while holding down an arrow key.
  const waiting = useRef<RackStep[]>([]);
  const [, refresh] = useState(0);
  const rack = projectedHand(s.hand, waiting.current);
  const index = rack.findIndex((t) => t.id === selected);
  const tile = rack[index];
  const strip = useRef<HTMLDivElement>(null);
  const move = (id: string, to: number) => {
    if (!enabled) return;
    const predicted = projectedHand(s.hand, waiting.current);
    const from = predicted.findIndex((t) => t.id === id);
    if (from < 0 || from === to || !s.hand[to]) return;
    const tile = predicted[from];
    const step = { id, to };
    waiting.current.push(step);
    refresh((n) => n + 1);
    playCue("tap");
    send(
      {
        type: "moveHand",
        roundId: s.roundId,
        tileId: tile.id,
        x: s.hand[to].x,
        z: tile.z,
        angle: tile.angle,
      },
      () => {
        waiting.current = waiting.current.filter((v) => v !== step);
        refresh((n) => n + 1);
      },
    );
  };
  const drag = useRackDrag(
    rack.map((t) => t.id),
    enabled && visible,
    select,
    move,
  );
  const shift = (by: -1 | 1) => {
    if (!tile || drag.held.current) return;
    const predicted = projectedHand(s.hand, waiting.current);
    const from = predicted.findIndex((t) => t.id === tile.id);
    if (from >= 0) move(tile.id, from + by);
  };
  useEffect(() => {
    if (!visible) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        (e.target as HTMLElement)?.closest?.(
          'input,textarea,[contenteditable="true"]',
        ) ||
        !tile
      )
        return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        shift(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    const el = strip.current?.children.item(index);
    if (el instanceof HTMLElement)
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index, selected, visible]);
  if (!visible) return null;
  return (
    <section className="hand-tray" aria-label="手牌操作">
      <div className="tray-title">
        <span>
          <span className="drag-hint">左右拖动，或</span>选牌后用箭头调整顺序
        </span>
        <button
          className="icon-button"
          aria-label="关闭手牌操作"
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </div>
      <div
        className="tile-buttons"
        data-sorting={drag.gap ? "" : undefined}
        ref={strip}
      >
        {rack.map((t, i) => (
          <button
            key={t.id}
            data-tile-id={t.id}
            aria-label={tileName(t.kind)}
            aria-pressed={selected === t.id}
            {...drag.bind(i)}
          >
            <img
              src={tileAsset(t.kind)}
              alt={tileName(t.kind)}
              draggable={false}
            />
          </button>
        ))}
      </div>
      <div className="tile-adjust">
        <span data-testid="selection-position" aria-live="polite">
          {tile
            ? tileName(tile.kind) +
              " · 第 " +
              ((drag.gap?.to ?? index) + 1) +
              " 张"
            : s.hand.length + " 张手牌"}
        </span>
        <button
          aria-label="向左移动"
          disabled={!enabled || !!drag.gap || index <= 0}
          onClick={() => shift(-1)}
        >
          <Icon name="back" />
        </button>
        <button
          aria-label="向右移动"
          disabled={
            !enabled || !!drag.gap || index < 0 || index === rack.length - 1
          }
          onClick={() => shift(1)}
        >
          <Icon name="arrow" />
        </button>
        <button
          className="tray-discard"
          disabled={
            !enabled || !tile || !!drag.gap || discardTurn(s, false) === null
          }
          onClick={() => {
            if (drag.held.current) return;
            close();
            send({
              type: "discard",
              roundId: s.roundId,
              turnIndex: s.turnIndex,
              tileId: tile.id,
              x: 0,
              z: 0,
              angle: 0,
            });
          }}
        >
          打出
        </button>
      </div>
    </section>
  );
}
