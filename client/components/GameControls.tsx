import { ClaimBar } from "./ClaimBar";
import type { ActionOption } from "../../shared/game";
import type { Showdown } from "../showdown";
import { RevealedHands, SeatLabels, WinHeader } from "./RevealedHands";
import type { Snapshot } from "../../shared/protocol";
import { tileAsset, tileName } from "../tile-names";
export function GameControls({
  s,
  enabled,
  submitting = false,
  reveal,
  choose,
}: {
  s: Snapshot;
  enabled: boolean;
  submitting?: boolean;
  reveal?: Showdown | null;
  choose?: (option: ActionOption) => void;
}) {
  const g = s.game;
  if (!g) return null;
  return (
    <>
      {s.phase === "playing" && g.options.length > 0 && choose && (
        <ClaimBar
          s={s}
          enabled={enabled}
          submitting={submitting}
          choose={choose}
        />
      )}
      {g.settlement && (
        <section className="score-sheet" aria-label="本局结算">
          {reveal ? (
            <WinHeader s={s} result={reveal} />
          ) : (
            <>
              <h2>
                {g.settlement.winner === null
                  ? "流局"
                  : `${s.players.find((p) => p.seat === g.settlement!.winner)?.name} 胡牌`}
              </h2>
              <p>
                {g.win
                  ? `${g.win.multiplier} 倍 · ${g.win.patterns.join(" / ")}`
                  : "余牌 8 张 · 本局不计胡分、杠分"}
              </p>
            </>
          )}
          <table>
            <thead>
              <tr>
                <th>玩家</th>
                <th>胡牌</th>
                <th>财神</th>
                <th>杠</th>
                <th>本局</th>
                <th>累计</th>
              </tr>
            </thead>
            <tbody>
              {g.settlement.rows.map((r) => (
                <tr
                  key={r.seat}
                  className={r.seat === reveal?.winner ? "score-winner" : ""}
                >
                  <th>{s.players.find((p) => p.seat === r.seat)?.name}</th>
                  {[r.win, r.wild, r.kong, r.total, g.totals[r.seat]].map(
                    (v, i) => (
                      <td
                        key={i}
                        className={v > 0 ? "positive" : v < 0 ? "negative" : ""}
                      >
                        {v > 0 ? "+" : ""}
                        {v}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {reveal && <RevealedHands s={s} result={reveal} />}
          <details>
            <summary>逐笔明细</summary>
            {g.settlement.transfers.map((t, i) => (
              <p key={i}>
                {s.players.find((p) => p.seat === t.from)?.name} →{" "}
                {s.players.find((p) => p.seat === t.to)?.name}：{t.reason}{" "}
                {t.amount} 分
              </p>
            ))}
          </details>
          <small>最高 4 倍不叠加；单吊、全球神、双财神归位暂不额外加番。</small>
        </section>
      )}
      {reveal && <SeatLabels s={s} result={reveal} />}
    </>
  );
}

export function GameStatus({ s }: { s: Snapshot }) {
  const g = s.game;
  if (!g) return null;
  return (
    <div className="match-status">
      {s.roundNumber ? (
        <>
          <span>第 {g.circle} 圈</span>
          <span>第 {s.roundNumber} 局</span>
        </>
      ) : (
        <span>{s.capacity} 人桌</span>
      )}
      {g.wild && (
        <>
          <span>
            余牌 <b>{s.remaining}</b>
          </span>
          <span className="base">底 {g.base}</span>
          <aside
            className="wild-card"
            aria-label="财神"
            title={`白板代原牌 · 翻财 ${g.luckyDice?.join(" + ")}`}
          >
            财神 <img src={tileAsset(g.wild)} alt={tileName(g.wild)} />
          </aside>
        </>
      )}
    </div>
  );
}

export function ActionFeed({ s }: { s: Snapshot }) {
  const g = s.game;
  if (!g?.motions.length) return null;
  const motions: Record<(typeof g.motions)[number]["kind"], string> = {
    deal:
      s.dice && g.luckyDice
        ? `开牌 ${s.dice.join("+")} · 翻财 ${g.luckyDice.join("+")}`
        : "发牌完成",
    draw: "摸了一张牌",
    discard: "打出",
    chow: "吃",
    pung: "碰",
    kong: "杠",
    win: "胡牌",
  };
  return (
    <div className="action-feed" role="log" aria-label="牌桌动态">
      {g.motions.slice(-4).map((m, row) => (
        <div
          key={`${s.roundId}:${m.id}`}
          style={{ transform: `translateY(${row * 100}%)` }}
        >
          <b>{s.players.find((p) => p.seat === m.seat)?.name}</b>{" "}
          <span>
            {motions[m.kind]}
            {m.tile && m.kind !== "draw" && ` ${tileName(m.tile.kind)}`}
          </span>
        </div>
      ))}
    </div>
  );
}
