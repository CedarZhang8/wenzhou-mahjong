import type { ActionOption } from "../../shared/game";
import { useLayoutEffect, useState } from "react";
import type { Snapshot } from "../../shared/protocol";
import { tileAsset, tileName } from "../tile-names";

export const actionNames = {
  pass: "过",
  win: "胡",
  chow: "吃",
  pung: "碰",
  kong: "明杠",
  concealedKong: "暗杠",
  addedKong: "补杠",
};

// The server owns the deadline, including a pause for an offline player.
// A stalled connection can expire our display but never send a pass.
function useRemaining(ms: number | undefined, paused: boolean) {
  const [left, setLeft] = useState(ms ?? 0);
  useLayoutEffect(() => {
    if (ms === undefined || paused) {
      setLeft(ms ?? 0);
      return;
    }
    const end = performance.now() + ms;
    let timer: number | undefined;
    function tick() {
      window.clearTimeout(timer);
      const now = Math.max(0, Math.ceil(end - performance.now()));
      setLeft(now);
      if (now > 0 && !document.hidden)
        timer = window.setTimeout(tick, Math.min(250, now % 1000 || 1000));
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms, paused]);
  return left;
}

export function ClaimBar({
  s,
  enabled,
  submitting,
  choose,
}: {
  s: Snapshot;
  enabled: boolean;
  submitting: boolean;
  choose: (option: ActionOption) => void;
}) {
  const g = s.game!;
  const response = g.response;
  const source = response && s.players.find((p) => p.seat === response.source);
  const remaining = useRemaining(response?.remainingMs, s.paused);
  const seconds = Math.ceil(remaining / 1000);
  const expired = !!response && !s.paused && seconds === 0;
  const label = s.paused
    ? "暂停"
    : submitting
      ? "确认中"
      : expired
        ? "等结果"
        : "";
  const urgent = !label && seconds <= 3;
  const alternatives = g.options.filter(
    (o) => o.type !== "pass" && o.type !== "win",
  );
  const win = g.options.find((o) => o.type === "win");
  const pass = g.options.find((o) => o.type === "pass");
  function button(o: ActionOption) {
    const same = o.kinds.length >= 3 && o.kinds.every((k) => k === o.kinds[0]);
    return (
      <button
        key={o.id}
        type="button"
        data-action={o.type}
        disabled={!enabled || s.paused || submitting || expired}
        onClick={() => choose(o)}
        aria-label={
          actionNames[o.type] +
          (o.kinds.length ? " " + o.kinds.map(tileName).join("、") : "")
        }
      >
        <strong>{actionNames[o.type]}</strong>
        {(same ? o.kinds.slice(0, 1) : o.kinds).map((k, i) => (
          <img
            key={i}
            src={tileAsset(k)}
            alt={tileName(k)}
            draggable={false}
            title={
              k === "z7" && g.wild && g.wild !== "z7"
                ? "白板代" + tileName(g.wild)
                : tileName(k)
            }
          />
        ))}
        {same && <small>×{o.kinds.length}</small>}
      </button>
    );
  }
  return (
    <section
      className={`claim-bar${response ? " timed" : ""}${alternatives.length >= 4 ? " dense" : ""}`}
      aria-label="吃碰杠胡操作"
    >
      {response && (
        <div className="response-source" aria-live="polite">
          <div
            className={`turn-clock${urgent ? " urgent" : ""}${label ? " labeled" : ""}`}
            role="timer"
            aria-live="off"
            aria-label={label ? "响应" + label : `剩余 ${seconds} 秒`}
          >
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <circle cx="20" cy="20" r="17" />
              <circle
                cx="20"
                cy="20"
                r="17"
                pathLength="100"
                strokeDasharray={`${Math.min(100, remaining / 100)} 100`}
              />
            </svg>
            <span>{label || seconds}</span>
          </div>
          <img
            className="offered-tile"
            src={tileAsset(response.tile.kind)}
            alt={tileName(response.tile.kind)}
          />
          <div className="response-name">
            <span>{source?.name}</span>
            <b>
              {response.kind === "robKong" ? "抢杠" : "打出"}{" "}
              {tileName(response.tile.kind)}
            </b>
          </div>
        </div>
      )}
      {!response && (
        <span className="turn-prompt">
          {submitting ? "等待确认" : "轮到你出牌"}
        </span>
      )}
      {alternatives.length > 0 && (
        <div className="claim-choices" role="group" aria-label="可选牌组">
          {alternatives.map(button)}
        </div>
      )}
      {(win || pass) && (
        <div className="claim-fixed">
          {win && button(win)}
          {pass && button(pass)}
        </div>
      )}
    </section>
  );
}
