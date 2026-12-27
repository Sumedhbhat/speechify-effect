import { Context, Effect, Schema } from "effect";
import { describe, PlatformError } from "./errors.ts";

export const Channel = Schema.Literals(["Stable", "Nightly", "Preview"]);
export type Channel = typeof Channel.Type;

export const installedChannel = (version: string): Channel =>
  version.includes("-preview.") ? "Preview" : version.includes("-nightly.") ? "Nightly" : "Stable";

export class Updater extends Context.Service<
  Updater,
  {
    readonly page: (page: number | null) => Promise<string>;
    readonly download: (version: string) => Promise<void>;
    readonly install: (version: string) => Promise<void>;
  }
>()("@speechify/core/Updater") {}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new PlatformError({ message: describe(cause) }),
  });

export const update = (step: "download" | "install", version: string) =>
  Effect.flatMap(Updater, (updater) => request(() => updater[step](version)));

const GitHubRelease = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  published_at: Schema.NullOr(Schema.String),
  assets: Schema.Array(Schema.Struct({ name: Schema.String })),
});

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(GitHubRelease)));

export interface Release {
  readonly version: string;
  readonly branch: string | undefined;
  readonly date: string;
}

const releaseOn = (channel: Channel, item: typeof GitHubRelease.Type): Release[] => {
  if (item.draft || !item.published_at || item.prerelease !== (channel !== "Stable")) return [];
  if (!item.assets.some((asset) => asset.name === "update.json")) return [];
  if (!/^v\d+\.\d+\.\d+(?:-(?:preview|nightly)\.\d+)?$/.test(item.tag_name)) return [];
  const version = item.tag_name.slice(1);
  if (installedChannel(version) !== channel) return [];
  const branch = item.name?.match(/ — Preview of (.+)$/)?.[1];
  return [{ version, date: item.published_at, branch }];
};

export const releases = (channel: Channel, start = 1) =>
  Effect.gen(function* () {
    const updater = yield* Updater;
    let page = start;
    while (true) {
      const data = yield* request(() => updater.page(channel === "Stable" ? null : page));
      const items = yield* Effect.try({
        try: () => decode(data),
        catch: (cause) => new PlatformError({ message: describe(cause) }),
      });
      const matches = items
        .flatMap((item) => releaseOn(channel, item))
        .toSorted((a, b) => b.date.localeCompare(a.date));
      const more = channel !== "Stable" && items.length === 100;
      if (matches.length || !more)
        return {
          releases: channel === "Preview" ? matches : matches.slice(0, 1),
          next: channel === "Preview" && more ? page + 1 : undefined,
        };
      page++;
    }
  });
