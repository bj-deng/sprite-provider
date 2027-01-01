#!/usr/bin/env node
/**
 * Follow the upstream project (aldegad/sprite-gen) without the fork drifting into a mess.
 *
 * The rule this enforces: **local `main` is a mirror, never a working branch.** It only ever
 * fast-forwards to `upstream/main`. Our work lives on feature branches, so when upstream moves we
 * merge `main` into the feature branch and deal with conflicts in one place, at one moment.
 *
 *   node scripts/sync-upstream.mjs            report only: what is new upstream, which of it touches
 *                                             files this branch also touched
 *   node scripts/sync-upstream.mjs --merge    also fast-forward main, then merge main into the current
 *                                             branch and list the conflicts if any
 *
 * Zero dependencies on purpose: this has to run on a machine that has git and nothing else.
 */
import { spawnSync } from "node:child_process";
import process from "node:process";

const UPSTREAM_NAME = "upstream";
const UPSTREAM_URL = "https://github.com/aldegad/sprite-gen.git";
const UPSTREAM_BRANCH = "main";
const BASE = "354ca26"; // the fork point recorded in the README; only a fallback for the overlap report
const WANT_MERGE = process.argv.includes("--merge");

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

function currentBranch() {
  return git(["rev-parse", "--abbrev-ref", "HEAD"]).out;
}

function countBetween(a, b) {
  const [left, right] = git(["rev-list", "--left-right", "--count", `${a}...${b}`]).out.split(/\s+/);
  return { behind: Number(right), ahead: Number(left) };
}

function names(spec) {
  return new Set(lines(git(["diff", "--name-only", spec], { allowFail: true }).out));
}

function main() {
  ensureRemote();
  console.log(`fetch ${UPSTREAM_NAME}…`);
  git(["fetch", UPSTREAM_NAME, "--prune", "--quiet"], { allowFail: true });
  if (!git(["rev-parse", "--verify", "--quiet", `${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`], { allowFail: true }).ok) {
    throw new Error(`拿不到 ${UPSTREAM_NAME}/${UPSTREAM_BRANCH}：检查网络或这个远端是否还存在`);
  }

  const branch = currentBranch();
  const base = git(["merge-base", "main", `${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`], { allowFail: true }).out || BASE;
  const { behind, ahead } = countBetween("main", `${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`);

  console.log(`\n上游 ${UPSTREAM_NAME}/${UPSTREAM_BRANCH} 相对本地 main：落后 ${behind} 个提交，本地独有 ${ahead} 个`);
  console.log(`当前分支：${branch}${branch === "main" ? "（注意：main 只做镜像，不要在这里提交）" : ""}`);

  if (behind === 0) {
    console.log("\n上游没有新提交，不用同步。");
    return 0;
  }

  console.log(`\n上游新增的提交：`);
  for (const one of lines(git(["log", "--oneline", "--no-decorate", `main..${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`]).out)) {
    console.log(`  ${one}`);
  }

  // The useful number is not "how many upstream commits", it is "how many of them touch files I touched".
  const theirs = names(`main...${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`);
  const ours = names(`${base}..HEAD`);
  const both = [...theirs].filter((one) => ours.has(one));
  console.log(`\n上游动了 ${theirs.size} 个文件，本分支自 ${base.slice(0, 7)} 起动了 ${ours.size} 个`);
  if (both.length === 0) {
    console.log("两边没有重叠文件，合过来应该是干净的。");
  } else {
    console.log(`重叠 ${both.length} 个（合并时可能冲突）：`);
    for (const one of both.slice(0, 20)) console.log(`  ! ${one}`);
    if (both.length > 20) console.log(`  … 还有 ${both.length - 20} 个`);
  }

  if (!WANT_MERGE) {
    console.log("\n只报告，没动分支。要真的同步：npm run sync:upstream -- --merge");
    return 0;
  }
  if (branch === "main") {
    console.log("\n当前在 main 上，先切到功能分支再跑 --merge。");
    return 1;
  }
  if (ahead > 0) {
    console.log(`\n本地 main 有 ${ahead} 个不属于上游的提交，不再快进。请先把它们挪到分支上。`);
    return 1;
  }

  git(["checkout", "--quiet", "main"]);
  try {
    git(["merge", "--ff-only", "--quiet", `${UPSTREAM_NAME}/${UPSTREAM_BRANCH}`]);
    console.log(`\nmain 已快进到 ${git(["rev-parse", "--short", "HEAD"]).out}。`);
  } finally {
    git(["checkout", "--quiet", branch]);
  }

  console.log(`把 main 合进 ${branch}…`);
  const merge = git(["merge", "--no-edit", "main"], { allowFail: true });
  if (merge.ok) {
    console.log("合并完成，无冲突。");
    console.log("接着做：npm run typecheck && npm run check:dsh && npm run build");
    return 0;
  }
  const conflicted = lines(git(["diff", "--name-only", "--diff-filter=U"], { allowFail: true }).out);
  if (conflicted.length === 0) {
    console.log(`合并失败：\n${merge.err || merge.out}`);
    return 1;
  }
  console.log(`\n${conflicted.length} 个文件有冲突，留着让你看：`);
  for (const one of conflicted) console.log(`  ! ${one}`);
  console.log("\n解开后：git add <文件> && git commit，然后 typecheck / check:dsh / build。想放弃：git merge --abort");
  return 2;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(`同步失败：${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
