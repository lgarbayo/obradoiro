import "@fontsource/departure-mono/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("There is no #root to draw in.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
