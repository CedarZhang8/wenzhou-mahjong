import { useEffect, useRef } from "react";
import rain from "../art/window.mp4";
import still from "../art/window.webp";

// The film is a short, silent render of the room. It only lives on the
// welcome screen. Weak connections and reduced motion keep the still.
export function WindowLight() {
  const pane = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = pane.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    function update() {
      if (
        document.hidden ||
        reduced.matches ||
        connection?.saveData ||
        localStorage.getItem("oujian.economy") === "1"
      ) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) video.src = rain;
      video.muted = true;
      void video.play().catch(() => {
        /* Low power mode leaves the poster visible. */
      });
    }
    update();
    reduced.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      reduced.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, []);
  return (
    <video
      aria-hidden="true"
      ref={pane}
      className="apartment"
      poster={still}
      preload="none"
      playsInline
      muted
      loop
      disablePictureInPicture
    />
  );
}
