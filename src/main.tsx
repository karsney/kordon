import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "./components/ui/tooltip";
import App from "./App";
import "./styles/globals.css";

window.addEventListener("contextmenu", (e) => {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable)
  ) {
    return;
  }
  e.preventDefault();
});

window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  const isBrowserShortcut =
    e.key === "F5" ||
    e.key === "F12" ||
    ((e.ctrlKey || e.metaKey) && (key === "s" || key === "p" || key === "r"));
  if (isBrowserShortcut) {
    e.preventDefault();
  }
});

for (const eventName of ["dragover", "drop"] as const) {
  window.addEventListener(eventName, (event) => {
    const types = event.dataTransfer?.types;
    if (types?.includes("Files") || types?.includes("text/uri-list")) {
      event.preventDefault();
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={250}>
      <App />
    </TooltipProvider>
  </StrictMode>
);
