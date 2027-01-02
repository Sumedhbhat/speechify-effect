import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { violations } from "./project-types.mjs";

const project = (...tags) => ({ data: { tags } });
const edge = (from, to, type = "static") =>
  violations({
    nodes: { source: project("type:" + from), target: project("type:" + to) },
    dependencies: { source: [{ target: "target", type }] },
  });

test("every Nx workspace project has a valid type and respects the dependency rules", () => {
  const nx = fileURLToPath(import.meta.resolve("nx"));
  const { graph } = JSON.parse(
    execFileSync(process.execPath, [nx, "graph", "--print"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }),
  );
  assert.ok(Object.keys(graph.nodes).length > 0, "Nx returned an empty workspace");
  const problems = violations(graph);
  assert.equal(problems.length, 0, problems.join("\n"));
});

test("a missing, unknown or conflicting type fails even without imports", () => {
  for (const tags of [[], ["npm:private"], ["type:other"], ["type:feature", "type:util"]]) {
    assert.equal(violations({ nodes: { example: project(...tags) }, dependencies: {} }).length, 1);
  }
});

test("lower layers cannot import features, and production cannot depend on tests", () => {
  for (const from of ["feature", "ui", "data-access", "adapter", "contract", "util"]) {
    assert.equal(edge(from, "feature").length, 1);
    assert.equal(edge(from, "test").length, 1);
  }
  assert.equal(edge("feature", "adapter", "dynamic").length, 1);
  assert.equal(edge("app", "test", "implicit").length, 1);
  assert.equal(edge("app", "app").length, 1);
  assert.deepEqual(edge("app", "app", "implicit"), []);
  assert.deepEqual(edge("test", "app"), []);
  assert.deepEqual(edge("feature", "data-access"), []);
  assert.deepEqual(edge("util", "util"), []);
});
