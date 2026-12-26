import {
  Channel,
  describe,
  installedChannel,
  type Release,
  releases,
  type SettingsChanges,
  Updater,
} from "@speechify/core";
import { invoke } from "@tauri-apps/api/core";
import { Effect, Layer } from "effect";
import { useState } from "react";

const desktop = Layer.succeed(Updater, {
  page: (page) => invoke<string>("release_page", { page }),
  install: (version) => invoke<void>("install_update", { version }),
});

interface Props {
  readonly version: string;
  readonly preference: Channel | undefined;
  readonly change: (changes: SettingsChanges) => Promise<void>;
  readonly dictating: boolean;
}

export const Updates = ({ version, preference, change, dictating }: Props) => {
  const installed = installedChannel(version);
  const channel = preference ?? installed;
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [items, setItems] = useState<readonly Release[]>();
  const [next, setNext] = useState<number>();
  const [selected, setSelected] = useState<string>();

  const reset = () => {
    setSelected(undefined);
    setError(undefined);
    setItems(undefined);
    setNext(undefined);
  };

  const switchTo = async (value: Channel) => {
    reset();
    setBusy("Saving channel…");
    await change({ channel: value });
    setBusy(undefined);
  };

  const check = async (page = 1) => {
    if (page === 1) reset();
    setError(undefined);
    setBusy("Checking GitHub…");
    try {
      const result = await Effect.runPromise(releases(channel, page).pipe(Effect.provide(desktop)));
      setItems((previous) => [
        ...(previous ?? []),
        ...result.releases.filter(
          (release) => !previous?.some((old) => old.version === release.version),
        ),
      ]);
      setNext(result.next);
    } catch (cause) {
      setError(`Could not check for updates. ${describe(cause)}`);
    } finally {
      setBusy(undefined);
    }
  };

  const install = async () => {
    if (!selected || dictating) return;
    setError(undefined);
    setBusy(`Installing ${selected}…`);
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const updater = yield* Updater;
          yield* Effect.tryPromise(() => updater.install(selected));
        }).pipe(Effect.provide(desktop)),
      );
      setBusy("Restarting…");
    } catch (cause) {
      setError(`Could not install ${selected}. ${describe(cause)}`);
      setBusy(undefined);
    }
  };

  return (
    <section className="updates" aria-label="Updates">
      <div>
        <h2>Updates</h2>
        <small>
          Installed {version} ({installed})
        </small>
      </div>
      <div className="update-controls">
        <label className="choice">
          <strong>Update channel</strong>
          <select
            disabled={!!busy}
            value={channel}
            onChange={(event) => switchTo(event.target.value as Channel)}
          >
            {Channel.literals.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <button type="button" disabled={!!busy} onClick={() => check()}>
          {channel === "Preview" ? "Browse previews" : "Check for updates"}
        </button>
      </div>
      {items?.length === 0 && (
        <small>No signed {channel.toLowerCase()} releases are available yet.</small>
      )}
      {items?.map((item) => (
        <label className="release" key={item.version}>
          <input
            type="radio"
            name="release"
            disabled={!!busy || version === item.version}
            checked={selected === item.version}
            onChange={() => {
              setSelected(item.version);
              setError(undefined);
            }}
          />
          <span>
            {item.branch && <strong>{item.branch}</strong>}
            {item.version}
            {version === item.version && " (installed)"}
            <small>
              <time dateTime={item.date}>{item.date.slice(0, 10)}</time>
            </small>
          </span>
        </label>
      ))}
      {next && (
        <button type="button" disabled={!!busy} onClick={() => check(next)}>
          Load older previews
        </button>
      )}
      {selected && (
        <>
          <small>
            {dictating
              ? "Finish dictating before installing."
              : `This replaces ${version} with ${selected} and restarts the app.`}
          </small>
          <button
            className="install"
            type="button"
            disabled={!!busy || dictating}
            onClick={install}
          >
            Install {selected} and restart
          </button>
        </>
      )}
      {busy && <small role="status">{busy}</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};
