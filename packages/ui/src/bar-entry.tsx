import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Bar } from "./Bar.tsx";
import "./styles.css";
import "./bar.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Bar />
    </StrictMode>,
  );
}
