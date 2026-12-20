import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "./index.css";

import { OmnitrixDesktopDialRoot } from "./components/omnitrix/OmnitrixDesktopDialRoot";

document.documentElement.dataset.omnitrixOverlay = "dial";
document.documentElement.classList.add("dark");
document.documentElement.style.backgroundColor = "transparent";

export const startup = Promise.resolve().then(() => {
  const root = document.getElementById("root");
  if (!root) return;
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <OmnitrixDesktopDialRoot />
    </React.StrictMode>,
  );
});
