import assert from "node:assert/strict";
import test from "node:test";
import { publishIfMerged } from "./dependabot-pages.mjs";

const repo = "owner/project";
const bot = { login: "github-actions[bot]" };
const merged = {
  number: 42,
  user: { login: "dependabot[bot]" },
  head: { sha: "tested", repo: { full_name: repo } },
  base: { ref: "main" },
  state: "closed",
  merged: true,
  merged_by: bot,
  merge_commit_sha: "merged",
};
const open = { ...merged, state: "open", merged: false, auto_merge: { enabled_by: bot } };

async function dispatches({ match = merged, polls = [merged], main = "merged", runs = [] } = {}) {
  const calls = [];
  const run = (command, ...args) => {
    if (command === "workflow") return calls.push(args);
    assert.equal(command, "api");
    const path = args[0].slice(`repos/${repo}/`.length);
    switch (path) {
      case "commits/tested/pulls":
        return JSON.stringify([match]);
      case "pulls/42":
        return JSON.stringify(polls.length > 1 ? polls.shift() : polls[0]);
      case "git/ref/heads/main":
        return JSON.stringify({ object: { sha: main } });
      case "actions/workflows/publish-pages.yml/runs?branch=main&head_sha=merged":
        return JSON.stringify({ workflow_runs: runs });
      default:
        assert.fail(path);
    }
  };
  await publishIfMerged(repo, "tested", run, async () => {});
  return calls;
}

test("waits for bot merge and allows retry after a failed deployment", async () => {
  const runs = [{ status: "completed", conclusion: "failure" }];
  assert.deepEqual(await dispatches({ polls: [open, merged], runs }), [
    ["run", "publish-pages.yml", "--repo", repo, "--ref", "main", "-f", "expected_sha=merged"],
  ]);
});

test("ignores other authors, forks, targets, changed heads and manual merges", async () => {
  for (const patch of [
    { user: { login: "other" } },
    { head: { ...merged.head, repo: { full_name: "fork/project" } } },
    { base: { ref: "next" } },
  ]) {
    assert.deepEqual(await dispatches({ match: { ...merged, ...patch } }), []);
  }
  for (const patch of [
    { head: { sha: "new" } },
    { merged_by: { login: "human" } },
    { merged: false },
  ]) {
    assert.deepEqual(await dispatches({ polls: [open, { ...merged, ...patch }] }), []);
  }
});

test("skips superseded, active or successful deployments", async () => {
  assert.deepEqual(await dispatches({ main: "newer" }), []);
  for (const run of [{ status: "queued" }, { status: "completed", conclusion: "success" }]) {
    assert.deepEqual(await dispatches({ runs: [run] }), []);
  }
});

test("surfaces delayed auto-merge but skips PRs without auto-merge", async () => {
  await assert.rejects(dispatches({ polls: [open] }), /Timed out/);
  assert.deepEqual(await dispatches({ polls: [{ ...open, auto_merge: null }] }), []);
});
