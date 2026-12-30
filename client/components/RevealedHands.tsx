import type { Snapshot, Tile } from "../../shared/protocol";
import type { Showdown } from "../showdown";
import { tileAsset, tileName } from "../tile-names";

type Props = { s: Snapshot; result: Showdown };
const wind = (s: Snapshot, seat: number) =>
  "东南西北"[(seat - s.game!.dealer + s.capacity) % s.capacity];

export function WinHeader({ s, result }: Props) {
  const { winner, source, method, tile } = result;
  const name = (seat: number) => s.players.find((p) => p.seat === seat)?.name;
  const win = s.game!.win!;
  return (
    <header className="win-header" aria-live="polite">
      <img src={tileAsset(tile.kind)} alt={tileName(tile.kind)} />
      <div>
        <h2>
          <span>{name(winner)}</span>胡牌
        </h2>
        <p>
          <b>胡 {tileName(tile.kind)}</b>
          {method === "点炮"
            ? `${name(source)} 点炮`
            : method === "抢杠胡"
              ? `抢杠胡 · ${name(source)} 补杠`
              : method}
        </p>
        <p>{win.patterns.filter((p) => p !== method).join(" · ")}</p>
      </div>
      <strong>
        {win.multiplier}
        <small> 倍</small>
      </strong>
    </header>
  );
}

export function RevealedHands({ s, result }: Props) {
  const face = (t: Tile) => (
    <img
      key={t.id}
      className={t.id === result.tile.id ? "winning-tile" : undefined}
      src={tileAsset(t.kind)}
      alt={tileName(t.kind)}
      title={tileName(t.kind)}
    />
  );
  const players = [...s.players].sort(
    (a, b) =>
      ((a.seat - result.winner + s.capacity) % s.capacity) -
      ((b.seat - result.winner + s.capacity) % s.capacity),
  );
  return (
    <section className="shown-hands" aria-label="各家亮牌">
      {players.map((p) => {
        const melds = s.game!.melds.filter((m) => m.seat === p.seat);
        const won = p.seat === result.winner;
        const count =
          result.hands[p.seat].length +
          melds.reduce((n, m) => n + m.tiles.length, 0);
        return (
          <div
            key={p.id}
            className={won ? "shown-row won" : "shown-row"}
            role="group"
            aria-label={p.name + " 的牌"}
          >
            <div className="shown-name">
              <strong>
                {wind(s, p.seat)} · {p.name}
                {s.myId === p.id ? "（我）" : ""}
              </strong>
              {won && <b>胡</b>}
              {p.ready && <span>已准备</span>}
            </div>
            <div
              className="shown-tiles"
              style={{ fontSize: `${94 / Math.max(count, 17)}cqi` }}
            >
              {result.hands[p.seat].map(face)}
              {melds.map((m, i) => {
                const type =
                  m.type === "chow"
                    ? "吃"
                    : m.type === "pung"
                      ? "碰"
                      : m.concealed
                        ? "暗杠"
                        : "明杠";
                return (
                  <span
                    className="shown-meld"
                    key={i}
                    role="group"
                    aria-label={type}
                  >
                    <small>{type}</small>
                    {m.tiles.map((t) => t && face(t))}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function SeatLabels({ s, result }: Props) {
  return (
    <div className="result-compass" aria-hidden>
      {s.players.map((p) => (
        <div
          key={p.id}
          className={"result-seat side-" + ((p.seat - result.winner + 4) % 4)}
        >
          <b>{p.seat === result.winner ? "胡" : wind(s, p.seat)}</b>
          <span>
            {p.name}
            {s.myId === p.id ? "（我）" : ""}
          </span>
        </div>
      ))}
    </div>
  );
}
