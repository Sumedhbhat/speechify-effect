import type { ReactNode } from "react";
import "./even-grid.css";

export const EvenGrid = ({
  children,
  label,
}: {
  readonly children: ReactNode;
  readonly label: string;
}) => (
  <div className="even-grid-frame">
    <ul className="even-grid" aria-label={label}>
      {children}
    </ul>
  </div>
);
