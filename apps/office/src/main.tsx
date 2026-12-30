import "@fontsource/departure-mono/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { overNetwork } from "./network.ts";
import { connect } from "./workshop.ts";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("There is no #root to draw in.");
connect(overNetwork);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
