import { Channel, describe } from "@speechify/protocol";
import { installedChannel, type Release, releases, update, Updater } from "@speechify/updates";
import { invoke } from "@tauri-apps/api/core";
import { Cause, Effect, Layer } from "effect";
import { useState } from "react";
import { changeSettings } from "../commands.ts";

const desktop = Layer.succeed(Updater, {
  page: (page) => invoke<string>("release_page", { page }),
  download: (version) => invoke<void>("download_update", { version }),
  install: (version) => invoke<void>("install_update", { version }),
});

interface Props {
  readonly version: string;
  readonly preference: Channel | undefined;
  readonly visible: boolean;
  readonly dictating: boolean;
}

export const Updates = ({ version, preference, visible, dictating }: Props) => {
  const installed = installedChannel(version);
  const channel = preference ?? installed;
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [items, setItems] = useState<readonly Release[]>();
  const [next, setNext] = useState<number>();
  const [downloaded, setDownloaded] = useState<string>();
  const [selected, setSelected] = useState<string>();

  if (!visible) return null;

  const reset = () => {
    setSelected(undefined);
    setError(undefined);
    setItems(undefined);
    setNext(undefined);
  };

  const start = (work: Effect.Effect<void, string>) =>
    Effect.runPromise(
      work.pipe(
        Effect.catchCause((cause) => Effect.sync(() => setError(describe(Cause.squash(cause))))),
        Effect.ensuring(Effect.sync(() => setBusy(undefined))),
      ),
    );

  const save = (value: Channel) =>
    Effect.suspend(() => {
      reset();
      setBusy("Saving channel…");
      return Effect.tryPromise({
        try: () => changeSettings({ channel: value }),
        catch: (cause) => `Could not save the update channel. ${describe(cause)}`,
      });
    });

  const search = (from: Channel, page = 1) =>
    Effect.suspend(() => {
      if (page === 1) reset();
      setError(undefined);
      setBusy("Checking GitHub…");
      return releases(from, page).pipe(
        Effect.provide(desktop),
        Effect.mapError((cause) => `Could not check for updates. ${describe(cause)}`),
        Effect.andThen((result) => Effect.sync(() => show(from, result))),
      );
    });

  const show = (from: Channel, result: Effect.Success<ReturnType<typeof releases>>) => {
    setItems((previous) => [
      ...(previous ?? []),
      ...result.releases.filter(
        (release) => !previous?.some((old) => old.version === release.version),
      ),
    ]);
    setNext(result.next);
    const latest = result.releases[0]?.version;
    if (from !== "Preview" && latest !== version) setSelected(latest);
  };

  const switchTo = (value: Channel) => start(save(value).pipe(Effect.andThen(search(value))));

  const check = (page?: number) => start(search(channel, page));

  const ready = selected !== undefined && downloaded === selected;

  const proceed = async () => {
    if (!selected || (ready && dictating)) return;
    const step = ready ? "install" : "download";
    setError(undefined);
    setBusy(`${ready ? "Installing" : "Downloading"} ${selected}…`);
    try {
      setDownloaded(undefined);
      await Effect.runPromise(update(step, selected).pipe(Effect.provide(desktop)));
      if (ready) setBusy("Restarting…");
      else {
        setDownloaded(selected);
        setBusy(undefined);
      }
    } catch (cause) {
      setError(`Could not ${step} ${selected}. ${describe(cause)}`);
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
        <small>
          No signed {channel.toLowerCase()} releases are available yet.
          {installed !== channel && ` You still have ${version} (${installed}).`}
        </small>
      )}
      {items && items.length > 0 && (
        <div className="release-list" role="radiogroup" aria-label="Available releases">
          {items.map((item) => (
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
        </div>
      )}
      {next && (
        <button type="button" disabled={!!busy} onClick={() => check(next)}>
          Load older previews
        </button>
      )}
      {selected && !busy && (
        <>
          {ready && (
            <small>
              {dictating
                ? "Finish dictating before installing."
                : `This replaces ${version} with ${selected} and restarts the app.`}
            </small>
          )}
          <button className="install" type="button" disabled={ready && dictating} onClick={proceed}>
            {ready ? `Install ${selected} and restart` : `Download ${selected}`}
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
