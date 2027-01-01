#!/usr/bin/env node
/**
 * Follow the upstream project (aldegad/sprite-gen) without the fork drifting into a mess.
 *
 * The rule this enforces: **a dedicated mirror branch points at upstream, and nothing is ever
 * committed on it.** `main` is left alone — it belongs to the fork (it is what origin/main is), so a
 * `main` that is also an upstream mirror would be a branch with two owners, and the day one of them
 * writes to it the fast-forward stops being possible.
 *
 *   upstream/main      remote-tracking ref, where upstream actually is (fetched, read-only)
 *   upstream-mirror    local branch, only ever fast-forwarded to upstream/main, never committed on
 *   feat/…             our work; upstream lands here as one `git merge upstream-mirror`
 *
 *   node scripts/sync-upstream.mjs            report only: what is new upstream, which of it touches
 *                                             files this branch also touched
 *   node scripts/sync-upstream.mjs --merge     move the mirror up, then merge it into the current
 *                                             branch and list the conflicts if any
 *   --mirror=<name>                           use another mirror branch name
 *
 * Zero dependencies on purpose: this has to run on a machine that has git and nothing else.
 */
import { spawnSync } from "node:child_process";
import process from "node:process";

const UPSTREAM_NAME = "upstream";
const UPSTREAM_URL = "https://github.com/aldegad/sprite-gen.git";
const UPSTREAM_BRANCH = "main";
const DEFAULT_MIRROR = "upstream-mirror";
const WANT_MERGE = process.argv.includes("--merge");
const mirrorArg = process.argv.find((one) => one.startsWith("--mirror="));
const MIRROR = mirrorArg ? mirrorArg.slice("--mirror=".length) : DEFAULT_MIRROR;

function git(args, { allowFail = false } = {}) {
  // A repo that needs a credential must fail instead of hanging on a prompt.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" };
  const r = spawnSync("git", args, { encoding: "utf8", env });
  if (r.status !== 0 && !allowFail) {
    const why = (r.stderr || r.stdout || "").trim() || `git ${args.join(" ")} exited ${r.status}`;
    throw new Error(why);
  }
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

const lines = (text) => text.split("\n").map((one) => one.trim()).filter(Boolean);
const upstreamRef = `${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`;
const exists = (ref) => git(["rev-parse", "--verify", "--quiet", ref], { allowFail: true }).ok;

function ensureRemote() {
  const have = git(["remote", "get-url", UPSTREAM_NAME], { allowFail: true });
  if (!have.ok) {
    git(["remote", "add", UPSTREAM_NAME, UPSTREAM_URL]);
    console.log(`+ 加了远端 ${UPSTREAM_NAME} → ${UPSTREAM_URL}`);
    return;
  }
  if (have.out !== UPSTREAM_URL) {
    git(["remote", "set-url", UPSTREAM_NAME, UPSTREAM_URL]);
    console.log(`~ 把 ${UPSTREAM_NAME} 的地址改成 ${UPSTREAM_URL}（原来是 ${have.out}）`);
  }
}

const currentBranch = () => git(["rev-parse", "--abbrev-ref", "HEAD"]).out;

function countBetween(a, b) {
  const [left, right] = git(["rev-list", "--left-right", "--count", `${a}...${b}`]).out.split(/\s+/);
  return { ahead: Number(left), behind: Number(right) };
}

const names = (spec) => new Set(lines(git(["diff", "--name-only", spec], { allowFail: true }).out));

/** Point the mirror branch at upstream, refusing if anyone committed on it. */
function moveMirror() {
  if (!exists(MIRROR)) {
    git(["branch", MIRROR, upstreamRef]);
    console.log(`+ 建了镜像分支 ${MIRROR} → ${git(["rev-parse", "--short", upstreamRef]).out}`);
    return;
  }
  if (currentBranch() === MIRROR) {
    throw new Error(`当前就在 ${MIRROR} 上；这个分支只做上游镜像，先切回功能分支`);
  }
  const { ahead } = countBetween(MIRROR, upstreamRef);
  if (ahead > 0) {
    throw new Error(
      `${MIRROR} 有 ${ahead} 个不属于上游的提交，镜像没法再快进。要么把它们挪到功能分支，要么 --mirror=<另一个名字> 换个镜像`,
    );
  }
  const before = git(["rev-parse", "--short", MIRROR]).out;
  if (git(["rev-parse", MIRROR]).out === git(["rev-parse", upstreamRef]).out) {
    console.log(`= 镜像分支 ${MIRROR} 已在上游最新（${before}）`);
    return;
  }
  git(["branch", "-f", MIRROR, upstreamRef]);
  console.log(`→ 镜像分支 ${MIRROR}: ${before} → ${git(["rev-parse", "--short", upstreamRef]).out}`);
}

function main() {
  ensureRemote();
  console.log(`fetch ${UPSTREAM_NAME}…`);
  git(["fetch", UPSTREAM_NAME, "--prune", "--quiet"], { allowFail: true });
  if (!exists(upstreamRef)) {
    throw new Error(`拿不到 ${upstreamRef}：检查网络或这个远端是否还存在`);
  }

  const branch = currentBranch();
  const mirrorAt = exists(MIRROR) ? git(["rev-parse", MIRROR]).out : null;
  const forkPoint = git(["merge-base", branch, upstreamRef], { allowFail: true }).out;
  // Before the mirror exists, "behind" is measured from where this branch forked off upstream.
  const cursor = mirrorAt ?? (forkPoint || upstreamRef);
  const cursorLabel = mirrorAt ? MIRROR : `分叉点 ${cursor.slice(0, 7)}`;
  const { behind } = countBetween(cursor, upstreamRef);
  console.log(`\n上游 ${upstreamRef}：${cursorLabel} 之后还有 ${behind} 个提交`);
  console.log(`当前分支：${branch}`);

  if (behind > 0) {
    console.log("\n上游新增的提交：");
    for (const one of lines(git(["log", "--oneline", "--no-decorate", `${cursor}..${upstreamRef}`]).out)) {
      console.log(`  ${one}`);
    }

    // The useful number is not "how many upstream commits", it is "how many of them touch files I touched".
    const theirs = names(`${cursor}...${upstreamRef}`);
    const ours = names(forkPoint ? `${forkPoint}..HEAD` : "HEAD");
    const both = [...theirs].filter((one) => ours.has(one));
    console.log(`\n上游动了 ${theirs.size} 个文件，本分支自 ${forkPoint ? forkPoint.slice(0, 7) : "?"} 起动了 ${ours.size} 个`);
    if (both.length === 0) {
      console.log("两边没有重叠文件，合过来应该是干净的。");
    } else {
      console.log(`重叠 ${both.length} 个（合并时可能冲突）：`);
      for (const one of both.slice(0, 20)) console.log(`  ! ${one}`);
      if (both.length > 20) console.log(`  … 还有 ${both.length - 20} 个`);
    }
  }

  if (!WANT_MERGE) {
    if (behind > 0 || !mirrorAt) console.log("\n只报告，没动分支。要真的同步：npm run sync:upstream -- --merge");
    else console.log("\n上游没有新东西，不用同步。");
    return 0;
  }

  moveMirror();

  if (branch === MIRROR) {
    console.log(`\n当前在镜像分支上，不在这里合并。切到功能分支再跑 --merge。`);
    return 1;
  }
  if (behind === 0 && mirrorAt && git(["merge-base", "--is-ancestor", MIRROR, "HEAD"], { allowFail: true }).ok) {
    console.log(`\n${branch} 已经包含镜像 ${MIRROR} 的全部内容，不用合并。`);
    return 0;
  }

  console.log(`\n把 ${MIRROR} 合进 ${branch}…`);
  const merge = git(["merge", "--no-edit", MIRROR], { allowFail: true });
  if (merge.ok) {
    console.log("合并完成，无冲突。");
    console.log("接着做：npm run typecheck && npm run check:dsh && npm run build");
    return 0;
  }
  const conflicts = lines(git(["diff", "--name-only", "--diff-filter=U"], { allowFail: true }).out);
  if (conflicts.length === 0) {
    console.log(`合并失败：\n${merge.err || merge.out}`);
    return 1;
  }
  console.log(`\n${conflicts.length} 个文件有冲突，留着让你看：`);
  for (const one of conflicts) console.log(`  ! ${one}`);
  console.log("\n解开后：git add <文件> && git commit，然后 typecheck / check:dsh / build。想放弃：git merge --abort");
  return 2;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(`同步失败：${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
