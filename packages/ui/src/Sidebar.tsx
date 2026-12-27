import type { ReactNode } from "react";

const icons = {
  History: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  Status: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  Words: (
    <>
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h11" />
    </>
  ),
  Settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type Page = keyof typeof icons;
const pages = Object.keys(icons) as ReadonlyArray<Page>;

interface Props {
  readonly app: string;
  readonly version: string | undefined;
  readonly page: Page;
  readonly onChoose: (page: Page) => void;
}

export const Sidebar = ({ app, version, page, onChoose }: Props) => (
  <div className="sidebar">
    <strong className="brand">{app}</strong>
    <nav aria-label="Pages">
      {pages.map((name) => (
        <button
          key={name}
          type="button"
          aria-current={page === name ? "page" : undefined}
          onClick={() => onChoose(name)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {icons[name]}
          </svg>
          {name}
        </button>
      ))}
    </nav>
    {version && <footer className="version">Speechify {version}</footer>}
  </div>
);
