export const tileName = (kind: string) =>
  kind[0] === "z"
    ? ({ z1: "东风", z2: "南风", z3: "西风", z4: "北风", z7: "白板" }[kind] ??
      kind)
    : `${["", "一", "二", "三", "四", "五", "六", "七", "八", "九"][Number(kind[1])]}${{ m: "万", p: "筒", s: "条" }[kind[0]]}`;
export function tileAsset(kind: string) {
  const stem =
    kind[0] === "z"
      ? { z1: "Ton", z2: "Nan", z3: "Shaa", z4: "Pei", z7: "Haku" }[kind]
      : ({ m: "Man", p: "Pin", s: "Sou" }[kind[0]] ?? "Man") + kind[1];
  return `/tiles/${stem}.svg`;
}
