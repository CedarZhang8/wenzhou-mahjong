import type { Snapshot } from "../../shared/protocol";

export function Seat({
  s,
  seat,
  relative,
}: {
  s: Snapshot;
  seat: number;
  relative: number;
}) {
  const player = s.players.find((p) => p.seat === seat);
  const dealer = s.game?.dealer ?? 0;
  const status = !player
    ? ""
    : !player.online
      ? "离线"
      : s.phase === "lobby"
        ? player.ready
          ? "已准备"
          : ""
        : s.phase === "seating"
          ? player.rolls.map((r) => r.join("+")).join(" / ")
          : seat === dealer
            ? "庄"
            : "";
  return (
    <div
      className={`seat seat-${relative} ${player?.id === s.turnId ? "active" : ""}`}
      title={player?.name}
    >
      <i>{"东南西北"[(seat - dealer + s.capacity) % s.capacity]}</i>
      <span>{player?.name ?? "等待入座"}</span>
      {status && <small>{status}</small>}
      {s.game && player && <b>{s.game.totals[seat]} 分</b>}
    </div>
  );
}
