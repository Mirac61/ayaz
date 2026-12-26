import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./theme/tokens.css";
import { isMac } from "./core/keymap";
import { backend } from "./core/backend";
import { setPlatform } from "./editor/platform";

void backend
  .platform()
  .then((p) => p && setPlatform(p))
  .catch(() => {});

// Adjust the top bar height on macOS to center on the traffic lights (tokens.css --bar).
if (isMac) {
  document.documentElement.dataset.mac = "";
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
