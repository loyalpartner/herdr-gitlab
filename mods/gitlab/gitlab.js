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
        stages { nodes { name status jobs { nodes { name status webPath duration } } } }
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
  const origin = p.webUrl.slice(0, p.webUrl.length - p.fullPath.length - 1);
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
  const body = { data };
  const p = body.data.project;
  if (!p) throw new GlabError("notfound", `项目 ${path} 不存在或无权限`);
  const origin = p.webUrl.slice(0, p.webUrl.length - p.fullPath.length - 1);
  const pipe = p.pipelines.nodes[0] ?? null;
  return {
    me: body.data.currentUser?.username ?? null,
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
        jobs: s.jobs.nodes.map((j) => ({ name: j.name, status: j.status.toLowerCase(), url: origin + j.webPath, duration: j.duration })),
      })),
    },
  };
}
