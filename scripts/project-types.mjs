// These are direct dependencies. Features meet in an app, never through each other.
const allowed = {
  app: ["feature", "ui", "data-access", "adapter", "contract", "util"],
  feature: ["ui", "data-access", "contract", "util"],
  ui: ["ui", "contract", "util"],
  "data-access": ["data-access", "contract", "util"],
  adapter: ["contract", "util"],
  contract: ["contract", "util"],
  util: ["util"],
  test: ["app", "feature", "ui", "data-access", "adapter", "contract", "util", "test"],
};

export const violations = ({ nodes, dependencies }) => {
  const problems = [];
  const types = new Map();
  for (const [name, project] of Object.entries(nodes)) {
    const tags = (project.data.tags ?? []).filter((tag) => tag.startsWith("type:"));
    const type = tags[0]?.slice("type:".length);
    if (tags.length !== 1 || !Object.hasOwn(allowed, type)) {
      problems.push(
        `${name} needs exactly one known type tag. Found ${tags.join(", ") || "none"}.`,
      );
    } else {
      types.set(name, type);
    }
  }

  for (const [source, edges] of Object.entries(dependencies)) {
    const from = types.get(source);
    if (!from) continue;
    for (const { target, type } of edges) {
      const to = types.get(target);
      // External packages have no workspace type. Invalid tags were reported above.
      if (!to) continue;
      // The desktop build packages the window and sidecar without importing either.
      if (type === "implicit" && from === "app" && to === "app") continue;
      if (!allowed[from].includes(to)) {
        problems.push(`${source} (type:${from}) cannot depend on ${target} (type:${to}).`);
      }
    }
  }
  return problems;
};
