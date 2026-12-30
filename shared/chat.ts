export const chatLimit = 48;
export function chatText(text: string) {
  return text
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}
export type ChatLine = {
  type: "line";
  id: string;
  playerId: string;
  name: string;
  text: string;
};
export type ChatEvent =
  ChatLine | { type: "ready" } | { type: "error"; message: string };
