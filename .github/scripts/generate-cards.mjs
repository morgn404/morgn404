import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_OWNER || "morgn404";
const TOKEN = process.env.STATS_TOKEN || process.env.GITHUB_TOKEN;
const OUT_DIR = path.resolve("assets");

if (!TOKEN) {
  console.error("Missing STATS_TOKEN or GITHUB_TOKEN");
  process.exit(1);
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    name
    login
    followers { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        name
        description
        stargazerCount
        forkCount
        isPrivate
        primaryLanguage { name color }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node { name color }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoriesWithContributedCommits
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}`;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapText(text, maxChars = 48, maxLines = 2) {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return ["No description provided yet."];
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length <= maxChars) {
      cur = (cur + " " + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(0, maxChars - 3)).trimEnd() + "...";
  }
  return lines;
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function computeStreak(days) {
  let longest = 0;
  let longestStart = "";
  let longestEnd = "";
  let curRun = 0;
  let curStart = "";

  for (const d of days) {
    if (d.contributionCount > 0) {
      if (curRun === 0) curStart = d.date;
      curRun++;
      if (curRun >= longest) {
        longest = curRun;
        longestStart = curStart;
        longestEnd = d.date;
      }
    } else {
      curRun = 0;
      curStart = "";
    }
  }

  let current = 0;
  let currentStart = "";
  let currentEnd = "";
  const lastIdx = days.length - 1;
  // Allow today to still be 0 if yesterday had a contribution
  let i = lastIdx;
  if (i >= 0 && days[i].contributionCount === 0 && i - 1 >= 0 && days[i - 1].contributionCount > 0) {
    i--;
  }
  if (i >= 0 && days[i].contributionCount > 0) {
    currentEnd = days[i].date;
    while (i >= 0 && days[i].contributionCount > 0) {
      current++;
      currentStart = days[i].date;
      i--;
    }
  }

  const firstActive = days.find((d) => d.contributionCount > 0)?.date || days[0]?.date || "";
  return { longest, longestStart, longestEnd, current, currentStart, currentEnd, firstActive };
}

function renderPinCard(repoName, repoObj) {
  const name = repoObj?.name || repoName;
  const desc = repoObj?.description || "Building in public — description coming soon.";
  const lines = wrapText(desc, 48, 2);
  const lang = repoObj?.primaryLanguage?.name || "Code";
  const langColor = repoObj?.primaryLanguage?.color || "#0969da";
  const stars = repoObj?.stargazerCount ?? 0;
  const forks = repoObj?.forkCount ?? 0;
  const vis = repoObj?.isPrivate ? "Private" : "Public";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="128" viewBox="0 0 400 128" fill="none">
  <rect x="0.5" y="0.5" width="399" height="127" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <g transform="translate(18, 20)">
    <path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z" fill="#656d76"/>
    <text x="24" y="13" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="15" font-weight="600">${esc(name)}</text>
    <rect x="312" y="-1" width="52" height="20" rx="10" fill="#ffffff" stroke="#d0d7de"/>
    <text x="338" y="13" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11" font-weight="500">${esc(vis)}</text>
  </g>
  <text x="18" y="56" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12.5">
    <tspan x="18" dy="0">${esc(lines[0] || "")}</tspan>
    ${lines[1] ? `<tspan x="18" dy="18">${esc(lines[1])}</tspan>` : ""}
  </text>
  <g transform="translate(18, 102)">
    <circle cx="5" cy="-4" r="5" fill="${esc(langColor)}"/>
    <text x="16" y="0" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12">${esc(lang)}</text>
    <text x="122" y="0" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12">★ ${stars}</text>
    <text x="176" y="0" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12">⑂ ${forks}</text>
  </g>
</svg>`;
}

function renderStatsCard(stats) {
  const rows = [
    ["Total Stars Earned", stats.totalStars, "#e3b341"],
    ["Total Commits (1y)", stats.totalCommits, "#0969da"],
    ["Pull Requests", stats.prs, "#1a7f37"],
    ["Issues Opened", stats.issues, "#8250df"],
    ["Public Repositories", stats.repos, "#656d76"],
  ];

  return `<svg xmlns="http://www.w3.org/2000/svg" width="450" height="190" viewBox="0 0 450 190" fill="none">
  <rect x="0.5" y="0.5" width="449" height="189" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <text x="22" y="34" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="16" font-weight="700">${esc(USERNAME)}'s GitHub Stats</text>
  <line x1="22" y1="48" x2="428" y2="48" stroke="#eaeef2"/>
  ${rows
    .map(([label, val, dot], idx) => {
      const y = 74 + idx * 24;
      return `<circle cx="28" cy="${y - 4}" r="4" fill="${dot}"/>
  <text x="42" y="${y}" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="13" font-weight="500">${esc(label)}</text>
  <text x="424" y="${y}" text-anchor="end" fill="#1f2328" font-family="Consolas, ui-monospace, monospace" font-size="13" font-weight="700">${val}</text>`;
    })
    .join("\n  ")}
</svg>`;
}

function renderLangsCard(langs) {
  const top = langs.slice(0, 6);
  const total = top.reduce((a, b) => a + b.size, 0) || 1;
  let xCursor = 22;
  const barW = 306;

  const segments = top.map((l) => {
    const w = Math.max(2, (l.size / total) * barW);
    const seg = `<rect x="${xCursor.toFixed(1)}" y="60" width="${w.toFixed(1)}" height="10" fill="${esc(l.color)}"/>`;
    xCursor += w;
    return seg;
  });

  const items = top.map((l, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 22 + col * 160;
    const y = 96 + row * 28;
    const pct = ((l.size / total) * 100).toFixed(1);
    return `<circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${esc(l.color)}"/>
  <text x="${x + 16}" y="${y}" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="500">${esc(l.name)} <tspan fill="#656d76">${pct}%</tspan></text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="350" height="190" viewBox="0 0 350 190" fill="none">
  <rect x="0.5" y="0.5" width="349" height="189" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <text x="22" y="34" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="16" font-weight="700">Most Used Languages</text>
  <clipPath id="barClip"><rect x="22" y="60" width="306" height="10" rx="5"/></clipPath>
  <g clip-path="url(#barClip)">
    <rect x="22" y="60" width="306" height="10" fill="#eaeef2"/>
    ${segments.join("\n    ")}
  </g>
  ${items.join("\n  ")}
</svg>`;
}

function renderStreakCard(totalContribs, streak) {
  const curRange = streak.currentStart ? `${fmtDate(streak.currentStart)} - ${fmtDate(streak.currentEnd)}` : "No active streak";
  const longRange = streak.longestStart ? `${fmtDate(streak.longestStart)} - ${fmtDate(streak.longestEnd)}` : "—";
  const totRange = streak.firstActive ? `${fmtDate(streak.firstActive)} - Present` : "Last 12 months";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="165" viewBox="0 0 520 165" fill="none">
  <rect x="0.5" y="0.5" width="519" height="164" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <line x1="173" y1="28" x2="173" y2="137" stroke="#eaeef2"/>
  <line x1="347" y1="28" x2="347" y2="137" stroke="#eaeef2"/>

  <text x="86" y="76" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="28" font-weight="700">${totalContribs}</text>
  <text x="86" y="106" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="13" font-weight="600">Total Contributions</text>
  <text x="86" y="128" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11.5">${esc(totRange)}</text>

  <circle cx="260" cy="64" r="34" stroke="#0969da" stroke-width="4.5" fill="#ffffff"/>
  <text x="260" y="73" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="26" font-weight="700">${streak.current}</text>
  <text x="260" y="118" text-anchor="middle" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="13.5" font-weight="700">Current Streak</text>
  <text x="260" y="138" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11.5">${esc(curRange)}</text>

  <text x="434" y="76" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="28" font-weight="700">${streak.longest}</text>
  <text x="434" y="106" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="13" font-weight="600">Longest Streak</text>
  <text x="434" y="128" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11.5">${esc(longRange)}</text>
</svg>`;
}

function renderActivityGraph(days) {
  const recent = days.slice(-30);
  const W = 820;
  const H = 260;
  const padL = 52;
  const padR = 26;
  const padT = 56;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(4, ...recent.map((d) => d.contributionCount));

  const pts = recent.map((d, i) => {
    const x = padL + (i / Math.max(1, recent.length - 1)) * plotW;
    const y = padT + plotH - (d.contributionCount / maxVal) * plotH;
    return { x, y, ...d };
  });

  const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH} L ${pts[0].x.toFixed(1)},${padT + plotH} Z`;

  const yTicks = [0, Math.ceil(maxVal / 2), maxVal];
  const xTickIndices = [0, 7, 14, 21, recent.length - 1].filter((v, idx, a) => v >= 0 && v < recent.length && a.indexOf(v) === idx);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none">
  <defs>
    <linearGradient id="actGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0969da" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#0969da" stop-opacity="0.01"/>
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <text x="24" y="34" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="16" font-weight="700">30-Day Contribution Activity</text>
  <text x="${W - 24}" y="34" text-anchor="end" fill="#656d76" font-family="Consolas, ui-monospace, monospace" font-size="12">Auto-updated via GitHub Actions</text>

  ${yTicks
    .map((val) => {
      const y = padT + plotH - (val / maxVal) * plotH;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#eaeef2" stroke-dasharray="3 3"/>
  <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#656d76" font-family="Consolas, ui-monospace, monospace" font-size="11">${val}</text>`;
    })
    .join("\n  ")}

  <path d="${areaD}" fill="url(#actGrad)"/>
  <path d="${lineD}" stroke="#0969da" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>

  ${pts
    .filter((p) => p.contributionCount > 0)
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#ffffff" stroke="#0969da" stroke-width="2"/>`)
    .join("\n  ")}

  ${xTickIndices
    .map((idx) => {
      const p = pts[idx];
      return `<text x="${p.x.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11">${esc(fmtDate(p.date))}</text>`;
    })
    .join("\n  ")}
</svg>`;
}

async function main() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "morgn404-profile-stats",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const repos = user.repositories.nodes || [];
  const totalStars = repos.reduce((s, r) => s + (r.stargazerCount || 0), 0);

  const langMap = new Map();
  for (const r of repos) {
    for (const edge of r.languages?.edges || []) {
      const name = edge.node.name;
      const prev = langMap.get(name) || { name, color: edge.node.color || "#0969da", size: 0 };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }
  const langs = [...langMap.values()].sort((a, b) => b.size - a.size);

  const cc = user.contributionsCollection;
  const days = (cc.contributionCalendar?.weeks || []).flatMap((w) => w.contributionDays || []);
  const streak = computeStreak(days);

  const webssh = repos.find((r) => r.name.toLowerCase() === "webssh");
  const tailscale = repos.find((r) => r.name.toLowerCase() === "tailscale");

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "pin-webssh.svg"), renderPinCard("WebSSH", webssh));
  fs.writeFileSync(path.join(OUT_DIR, "pin-tailscale.svg"), renderPinCard("Tailscale", tailscale));
  fs.writeFileSync(
    path.join(OUT_DIR, "stats.svg"),
    renderStatsCard({
      totalStars,
      totalCommits: (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0),
      prs: cc.totalPullRequestContributions || 0,
      issues: cc.totalIssueContributions || 0,
      repos: user.repositories.totalCount || repos.length,
    })
  );
  fs.writeFileSync(path.join(OUT_DIR, "langs.svg"), renderLangsCard(langs));
  fs.writeFileSync(path.join(OUT_DIR, "streak.svg"), renderStreakCard(cc.contributionCalendar?.totalContributions || 0, streak));
  fs.writeFileSync(path.join(OUT_DIR, "activity.svg"), renderActivityGraph(days));

  console.log("Generated 6 SVGs in", OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
