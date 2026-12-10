// GitLab data through glab: remote parsing and a single GraphQL query per refresh.
import { exec } from "herdr";

const QUERY = `query($path: ID!, $ref: String!) {
  currentUser { username }
  project(fullPath: $path) {
    fullPath webUrl
    mergeRequests(state: opened, first: 50, sort: UPDATED_DESC) {
      nodes {
        iid title webUrl draft sourceBranch targetBranch updatedAt userNotesCount
        author { username }
        reviewers { nodes { username } }
        approvedBy { nodes { username } }
        headPipeline { status }
      }
    }
    pipelines(ref: $ref, first: 1) {
      nodes {
        iid status path duration createdAt
        stages { nodes { name status jobs { nodes { name status webPath duration allowFailure } } } }
      }
    }
  }
}`;

// ssh://git@host:1022/group/repo.git, git@host:group/repo.git, https://host/group/repo(.git)
export function parseRemote(url) {
  const u = url.trim();
  let m = u.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i);
  if (!m) m = u.match(/^(?:[^@]+@)?([^:/]+):(.+?)(?:\.git)?\/?$/);
  return m ? { host: m[1], path: m[2] } : null;
}

// Hosts glab is logged in to, per machine. Only answers are kept, never a pending check: the module
// outlives the task that started one, and a cancelled task's exec never settles. A "no" is asked
// again next time: the person may log in meanwhile.
const authed = new Set();
export async function loggedIn(host, on = null) {
  const key = `${on ?? ""}|${host}`;
  if (authed.has(key)) return true;
  const ok = await exec("glab", ["auth", "status", "--hostname", host], { on, timeout: 5000 }).then((r) => r.code === 0, () => false);
  if (ok) authed.add(key);
  return ok;
}

export async function remoteOf(cwd, on) {
  const r = await exec("git", ["remote", "get-url", "origin"], { cwd, on, timeout: 5000 });
  if (r.code !== 0) return { url: null, remote: null };
  const url = r.stdout.trim();
  return { url, remote: parseRemote(url) };
}

const MR_QUERY = `query($path: ID!, $iid: String!) {
  project(fullPath: $path) {
    fullPath webUrl
    mergeRequest(iid: $iid) {
      iid title state draft webUrl description createdAt updatedAt mergedAt
      sourceBranch targetBranch userNotesCount detailedMergeStatus conflicts
      author { username name }
      labels { nodes { title color textColor } }
      reviewers { nodes { username } }
      approvedBy { nodes { username } }
      diffStatsSummary { additions deletions fileCount }
      headPipeline { iid status path duration stages { nodes { name status } } }
    }
  }
}`;

// https://host/group/sub/repo/-/merge_requests/123[/diffs][#note_1]
export function parseMrUrl(url) {
  const m = url.match(/^https?:\/\/([^/]+)\/(.+?)\/-\/merge_requests\/(\d+)(?:[/?#].*)?$/);
  return m ? { host: m[1], path: m[2], iid: m[3], url } : null;
}

// https://host from a project's webUrl and fullPath (the instance may live under a sub-path).
const originOf = (p) => p.webUrl.slice(0, p.webUrl.length - p.fullPath.length - 1);

export class GlabError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function graphql(host, query, vars, { cwd, on } = {}) {
  const args = ["api", "graphql", "--hostname", host, "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push("-f", `${k}=${v ?? ""}`);
  let r;
  try {
    r = await exec("glab", args, { cwd: cwd ?? undefined, on, timeout: 20000 });
  } catch (e) {
    throw new GlabError("missing", `无法运行 glab：${e?.message ?? e}`);
  }
  const out = r.stdout.trim(), err = r.stderr.trim();
  let body = null;
  try { body = out ? JSON.parse(out) : null; } catch { /* not JSON */ }
  if (r.code !== 0 || !body?.data) {
    const text = err || body?.errors?.map((e) => e.message).join("; ") || out;
    if (/401|unauthori[sz]ed|not logged|no token|authenticat/i.test(text)) throw new GlabError("auth", text);
    throw new GlabError("api", text || `glab 退出码 ${r.code}`);
  }
  return body.data;
}

export async function fetchMr({ host, path, iid }) {
  const data = await graphql(host, MR_QUERY, { path, iid });
  const p = data.project, m = p?.mergeRequest;
  if (!m) throw new GlabError("notfound", `!${iid} 不存在或无权限`);
  const origin = originOf(p);
  const pipe = m.headPipeline;
  return {
    project: p.fullPath, projectUrl: p.webUrl,
    iid: m.iid, title: m.title, state: m.state, draft: m.draft, url: m.webUrl,
    // Uploads and other links in GitLab Markdown are relative to the project.
    description: (m.description ?? "").replace(/\]\(\/(?!\/)/g, `](${p.webUrl}/`),
    created: m.createdAt, updated: m.updatedAt, merged: m.mergedAt,
    source: m.sourceBranch, target: m.targetBranch, notes: m.userNotesCount,
    mergeStatus: m.detailedMergeStatus, conflicts: m.conflicts,
    author: m.author?.username ?? "", authorName: m.author?.name ?? "",
    labels: m.labels.nodes, reviewers: m.reviewers.nodes.map((u) => u.username),
    approvedBy: m.approvedBy.nodes.map((u) => u.username), diff: m.diffStatsSummary,
    pipeline: pipe && {
      iid: pipe.iid, status: pipe.status.toLowerCase(), url: origin + pipe.path, duration: pipe.duration,
      stages: pipe.stages.nodes.map((s) => ({ name: s.name, status: s.status.toLowerCase() })),
    },
  };
}

export async function fetchProject({ host, path, ref, cwd, on }) {
  const data = await graphql(host, QUERY, { path, ref }, { cwd, on });
  const p = data.project;
  if (!p) throw new GlabError("notfound", `项目 ${path} 不存在或无权限`);
  const origin = originOf(p);
  const pipe = p.pipelines.nodes[0] ?? null;
  return {
    me: data.currentUser?.username ?? null,
    path: p.fullPath,
    webUrl: p.webUrl,
    origin,
    mrs: p.mergeRequests.nodes.map((m) => ({
      iid: m.iid, title: m.title, url: m.webUrl, draft: m.draft,
      source: m.sourceBranch, target: m.targetBranch, updated: m.updatedAt,
      notes: m.userNotesCount, author: m.author?.username ?? "",
      reviewers: m.reviewers.nodes.map((u) => u.username),
      approvals: m.approvedBy.nodes.length,
      pipeline: m.headPipeline?.status?.toLowerCase() ?? null,
    })),
    pipeline: pipe && {
      iid: pipe.iid, status: pipe.status.toLowerCase(), url: origin + pipe.path,
      duration: pipe.duration, created: pipe.createdAt,
      stages: pipe.stages.nodes.map((s) => ({
        name: s.name, status: s.status.toLowerCase(),
        // Jobs that never started have no web path.
        jobs: s.jobs.nodes.map((j) => ({ id: j.webPath?.match(/\/jobs\/(\d+)/)?.[1] ?? null, name: j.name, status: j.status.toLowerCase(), allowFailure: j.allowFailure, url: j.webPath ? origin + j.webPath : origin + pipe.path, duration: j.duration })),
      })),
    },
  };
}

const PIPE_QUERY = `query($path: ID!, $ref: String!) {
  project(fullPath: $path) { fullPath webUrl pipelines(ref: $ref, first: 1) { nodes { iid status path duration } } }
}`;

// Just the newest pipeline of a branch, for following it in the background.
export async function fetchPipeline({ host, path, ref, on }) {
  const p = (await graphql(host, PIPE_QUERY, { path, ref }, { on })).project;
  const n = p?.pipelines.nodes[0];
  if (!n) return null;
  return { iid: n.iid, status: n.status.toLowerCase(), url: originOf(p) + n.path, duration: n.duration };
}

const enc = (path) => encodeURIComponent(path);
const TRACE_BYTES = 131072;

const RUNNER_NOISE = /^(Cleaning up (project directory|file based variables)|Uploading artifacts|Saving cache|Runtime platform)/;

// GitLab job logs: "<timestamp> <stream>[+] " prefixes, section markers, ANSI colours, \r redraws.
export function cleanTrace(raw) {
  const lines = [];
  for (let line of raw.split("\n")) {
    line = line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z [0-9a-f]{2}[OE]\+? ?/, "");
    if (/section_(start|end):\d+:/.test(line)) continue;
    const parts = line.split("\r");
    line = parts[parts.length - 1] || parts.find((p) => p.trim()) || "";
    line = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trimEnd();
    if (line.trim() && !RUNNER_NOISE.test(line)) lines.push(line);
  }
  return lines;
}

// The last lines of a job's log. Fetched through sh so a huge log never reaches the mod whole.
export async function fetchTrace({ host, path, jobId, on, lines = 40 }) {
  let r;
  try {
    r = await exec("sh", ["-c", 'glab api --hostname "$1" "$2" | tail -c "$3"', "sh",
      host, `projects/${enc(path)}/jobs/${jobId}/trace`, String(TRACE_BYTES)], { on, timeout: 30000 });
  } catch (e) {
    throw new GlabError("missing", `无法运行 glab：${e?.message ?? e}`);
  }
  if (!r.stdout.trim()) throw new GlabError("api", r.stderr.trim() || "日志为空");
  const all = cleanTrace(r.stdout);
  // A cut at TRACE_BYTES can leave half a line at the top: drop it.
  if (r.stdout.length >= TRACE_BYTES) all.shift();
  return all.slice(-lines);
}

export async function retryJob({ host, path, jobId, on }) {
  const r = await exec("glab", ["api", "--hostname", host, "-X", "POST", `projects/${enc(path)}/jobs/${jobId}/retry`], { on, timeout: 20000 });
  if (r.code !== 0) throw new GlabError("api", r.stderr.trim() || `glab 退出码 ${r.code}`);
}

// Lines worth a second look in a failed log.
export const ERROR_LINE = /\b(error|errors|fail|failed|failure|fatal|panic|exception|traceback)\b|失败|错误|✗|❌/i;
