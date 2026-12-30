import { useEffect, useSyncExternalStore } from "react";
import {
  getVolume,
  mountSound,
  playCue,
  setVolume,
  subscribeVolume,
  toggleSound,
} from "../sounds";
import { Icon } from "./Icon";

export function SoundButton() {
  const volume = useSyncExternalStore(subscribeVolume, getVolume);
  useEffect(mountSound, []);
  const action = volume ? "关闭音效" : "开启音效";
  return (
    <button
      className="sound-toggle"
      aria-label={action}
      title={volume ? `关闭音效（${volume}%）` : "开启音效"}
      onClick={toggleSound}
    >
      <Icon name={volume ? "speaker" : "muted"} size={22} />
    </button>
  );
}

export function Volume() {
  const volume = useSyncExternalStore(subscribeVolume, getVolume);
  return (
    <>
      <label htmlFor="table-volume">
        牌桌音效 <b>{volume ? volume + "%" : "静音"}</b>
      </label>
      <input
        id="table-volume"
        type="range"
        min="0"
        max="100"
        step="1"
        value={volume}
        onChange={(e) => setVolume(+e.target.value)}
        onPointerUp={() => playCue("rack")}
        onKeyUp={(e) => {
          if (e.key.startsWith("Arrow")) playCue("rack");
        }}
      />
    </>
  );
}
