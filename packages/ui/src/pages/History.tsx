import { type Entry, historyShown } from "@speechify/protocol";
import { useEffect, useState } from "react";
import { EvenGrid } from "../EvenGrid.tsx";
import { loadHistory } from "../commands.ts";
import { tilesFor } from "../tiles.ts";

const timeOf = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

interface Loaded {
  readonly entries: ReadonlyArray<Entry>;
  readonly at: number;
}

const useHistory = () => {
  const [loaded, setLoaded] = useState<Loaded>({ entries: [], at: 0 });
  const [error, setError] = useState<string>();
  useEffect(() => {
    loadHistory().then(
      (entries) => setLoaded({ entries, at: Date.now() }),
      (cause: unknown) => setError(String(cause)),
    );
  }, []);
  return { ...loaded, error };
};

export const History = () => {
  const { entries, at, error } = useHistory();
  return (
    <section className="page">
      <h1>History</h1>
      <EvenGrid label="Totals">
        {tilesFor(entries, at).map((tile) => (
          <li className="tile" key={tile.label}>
            <span className="tile-value">{tile.value}</span>
            <span className="tile-label">{tile.label}</span>
          </li>
        ))}
      </EvenGrid>
      <p className="last">Totals cover your latest {historyShown} dictations.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {entries.length === 0 && !error && <p className="last">Nothing dictated yet.</p>}
      <ol className="history" aria-label="Dictations">
        {entries.map((entry) => (
          <li key={`${entry.at}-${entry.text}`}>
            <time dateTime={new Date(entry.at).toISOString()}>{timeOf(entry.at)}</time>
            <p>{entry.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
};
