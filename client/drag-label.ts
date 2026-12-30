import { tileAsset, tileName } from "./tile-names";

// This lives in the canvas host, outside React and the picking scene. Keep
// the tile name above the finger without uploading a new texture per move.
export class DragLabel {
  private badge = document.createElement("div");
  private face = document.createElement("img");
  private action = document.createElement("span");
  private kind?: string;
  private owner?: number;
  private message = "";
  constructor() {
    this.badge.className = "drag-label";
    this.badge.hidden = true;
    this.badge.setAttribute("role", "status");
    this.face.alt = "";
    this.badge.append(this.face, this.action);
  }
  mount(host: HTMLElement) {
    host.appendChild(this.badge);
  }
  follow(e: PointerEvent, x: number, y: number, width: number, height: number) {
    this.owner = e.pointerId;
    const top = y - (e.pointerType === "touch" ? 108 : 83);
    const center = Math.max(105, Math.min(width - 105, x));
    const offset = top < 4 ? y + 48 : top;
    this.badge.style.transform =
      "translate3d(" +
      Math.round(center) +
      "px," +
      Math.round(Math.min(height - 44, Math.max(4, offset))) +
      "px,0) translateX(-50%)";
  }
  show(pointer: number, kind: string, action: string, ready: boolean) {
    if (this.owner !== pointer) return;
    if (this.kind !== kind) {
      this.kind = kind;
      this.face.src = tileAsset(kind);
    }
    const message = tileName(kind) + " · " + action;
    if (this.message !== message) {
      this.action.textContent = this.message = message;
      this.badge.classList.toggle("is-drop", ready);
    }
    this.badge.hidden = false;
  }
  hide(pointer: number) {
    if (this.owner !== pointer) return;
    this.owner = undefined;
    this.badge.hidden = true;
  }
  dispose() {
    this.badge.remove();
  }
}
