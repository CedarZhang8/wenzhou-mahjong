import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./shell.css";
import "./interaction.css";
const route = new URLSearchParams(location.search);
const preview = route.get("preview") === "table" && !route.has("room");
const TablePreview = lazy(() => import("./preview/TablePreview"));
createRoot(document.getElementById("root")!).render(
  preview ? (
    <Suspense fallback={<p className="graphics-error">正在摆桌…</p>}>
      <TablePreview />
    </Suspense>
  ) : (
    <App />
  ),
);
