import "@fontsource/departure-mono/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../src/App.tsx";
import { connect } from "../src/workshop.ts";
import { About } from "./About.tsx";
import { inThisPage } from "./line.ts";
import "../src/style.css";
import "./demo.css";

const root = document.getElementById("root");
if (!root) throw new Error("There is no #root to draw in.");
connect(inThisPage());
createRoot(root).render(
  <StrictMode>
    <App />
    <About />
  </StrictMode>,
);
