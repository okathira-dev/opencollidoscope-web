import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

function gh(...args) {
  return execFileSync("gh", args, { encoding: "utf8", timeout: 15000 });
}

// GITHUB_TOKEN によるマージでは push から Pages が起動しない。
export async function publishIfMerged(repo, head, trigger, run = gh, wait = sleep) {
  const get = (path) => JSON.parse(run("api", `repos/${repo}/${path}`));
  // 自動マージの設定が先に完了した場合は CI の完了イベントに任せる。
  if (trigger !== "Node.js CI") {
    const ci = get(
      `actions/workflows/node.js.yml/runs?event=pull_request&head_sha=${head}&per_page=1`,
    ).workflow_runs[0];
    if (ci?.conclusion !== "success" || ci.head_repository?.full_name !== repo) {
      return "Waiting for successful CI";
    }
  }
  const matches = (pr) =>
    pr.head.sha === head &&
    pr.head.repo?.full_name === repo &&
    pr.base.ref === "main" &&
    pr.user.login === "dependabot[bot]";

  // マージ後に workflow_run.pull_requests が空でも CI の対象 SHA で照合できる。
  const match = get(`commits/${head}/pulls`).find(matches);
  if (!match) return "No matching Dependabot PR";

  // CI の完了と自動マージの設定は前後する。
  const path = `pulls/${match.number}`;
  let pr = get(path);
  for (let i = 0; i < 24 && matches(pr) && pr.state === "open"; i++) {
    // 設定待ちなら後続の完了イベントで再照合する。対象外の更新では待ち続けない。
    if (i >= 2 && !pr.auto_merge) break;
    await wait(5000);
    pr = get(path);
  }
  if (!matches(pr)) return "PR changed since CI";
  if (pr.state === "open" && pr.auto_merge?.enabled_by.login === "github-actions[bot]") {
    throw new Error(`Timed out waiting for PR #${pr.number} to merge`);
  }
  if (!pr.merged || pr.merged_by?.login !== "github-actions[bot]") return "No bot merge";

  const sha = pr.merge_commit_sha;
  if (get("git/ref/heads/main").object.sha !== sha) return "Superseded on main";
  const runs = get(`actions/workflows/publish-pages.yml/runs?branch=main&head_sha=${sha}`);
  // dispatch までに main が進むと、別の SHA 向けの実行もこの一覧に入る。
  if (
    runs.workflow_runs.some(
      (r) =>
        r.display_title === `Pages ${sha}` &&
        (r.status !== "completed" || r.conclusion === "success"),
    )
  ) {
    return "Already publishing or published";
  }
  run(
    "workflow",
    "run",
    "publish-pages.yml",
    "--repo",
    repo,
    "--ref",
    "main",
    "-f",
    `expected_sha=${sha}`,
  );
  return `Dispatched Pages for ${sha}`;
}
