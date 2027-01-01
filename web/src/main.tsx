import "./environment";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { reportTab, takeToken } from "./api";
import { App } from "./App";
import "./styles.css";

takeToken();
reportTab();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
