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

function wrapText(text, maxChars = 46, maxLines = 2) {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return ["Building in public — description coming soon."];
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
  let i = days.length - 1;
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

function computeGrade(stats) {
  const score = stats.totalStars * 4 + stats.totalCommits * 2 + stats.prs * 5 + stats.issues * 2 + stats.repos * 2;
  if (score >= 250) return { label: "S+", pct: 0.94 };
  if (score >= 140) return { label: "S", pct: 0.86 };
  if (score >= 70) return { label: "A+", pct: 0.78 };
  if (score >= 30) return { label: "A", pct: 0.68 };
  return { label: "B+", pct: 0.56 };
}

function minimalCard(w, h, inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">
  <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="#ffffff" stroke="#e4e8ee"/>
  ${inner}
</svg>`;
}

function pill(x, y, w, h, content, bg = "#f6f8fa", stroke = "#e6ebf1") {
  return `<g transform="translate(${x}, ${y})">
    <rect x="0" y="0" width="${w}" height="${h}" rx="${Math.round(h / 2)}" fill="${bg}" stroke="${stroke}"/>
    ${content}
  </g>`;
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

  const langW = Math.max(70, lang.length * 7 + 30);

  const inner = `
  <g transform="translate(22, 22)">
    <path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z" fill="#8b949e"/>
    <text x="24" y="13" fill="#111827" font-family="Segoe UI, -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif" font-size="15" font-weight="600">${esc(name)}</text>
    ${pill(304, -3, 52, 20, `<text x="26" y="13.5" text-anchor="middle" fill="#6b7280" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="10.5" font-weight="500">${esc(vis)}</text>`)}
  </g>
  <text x="22" y="58" fill="#6b7280" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="12.5">
    <tspan x="22" dy="0">${esc(lines[0] || "")}</tspan>
    ${lines[1] ? `<tspan x="22" dy="18">${esc(lines[1])}</tspan>` : ""}
  </text>
  ${pill(22, 96, langW, 22, `
    <circle cx="12" cy="11" r="4" fill="${esc(langColor)}"/>
    <text x="22" y="14.5" fill="#374151" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="500">${esc(lang)}</text>
  `)}
  <text x="${22 + langW + 14}" y="111" fill="#6b7280" font-family="Consolas, ui-monospace, monospace" font-size="11.5">★ ${stars}   ⑂ ${forks}</text>`;

  return minimalCard(400, 134, inner);
}

function renderStatsCard(stats) {
  const grade = computeGrade(stats);
  const r = 32;
  const circ = 2 * Math.PI * r;
  const dashOffset = (circ * (1 - grade.pct)).toFixed(1);

  const rows = [
    ["Stars", stats.totalStars],
    ["Commits", stats.totalCommits],
    ["Pull Requests", stats.prs],
    ["Issues", stats.issues],
    ["Repositories", stats.repos],
  ];

  const listMarkup = rows
    .map(([label, val], idx) => {
      const y = 66 + idx * 27;
      const line = idx < rows.length - 1 ? `<line x1="24" y1="${y + 9}" x2="296" y2="${y + 9}" stroke="#f3f4f6"/>` : "";
      return `
  <text x="24" y="${y}" fill="#4b5563" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="500">${esc(label)}</text>
  <text x="296" y="${y}" text-anchor="end" fill="#111827" font-family="Consolas, ui-monospace, monospace" font-size="13" font-weight="700">${val}</text>
  ${line}`;
    })
    .join("\n");

  const inner = `
  <text x="24" y="34" fill="#111827" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="14.5" font-weight="600">${esc(USERNAME)} <tspan fill="#9ca3af" font-weight="400">/ stats</tspan></text>
  <line x1="318" y1="26" x2="318" y2="180" stroke="#f1f3f5"/>
  ${listMarkup}
  <g transform="translate(384, 96)">
    <circle cx="0" cy="0" r="${r}" stroke="#f1f5f9" stroke-width="4.5" fill="none"/>
    <circle cx="0" cy="0" r="${r}" stroke="#0969da" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90)"/>
    <text x="0" y="7" text-anchor="middle" fill="#111827" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="20" font-weight="700">${grade.label}</text>
    <text x="0" y="54" text-anchor="middle" fill="#9ca3af" font-family="Consolas, ui-monospace, monospace" font-size="10" font-weight="600" letter-spacing="1">RANK</text>
  </g>`;

  return minimalCard(452, 200, inner);
}

function renderLangsCard(langs) {
  const top = langs.slice(0, 6);
  const total = top.reduce((a, b) => a + b.size, 0) || 1;
  let xCursor = 24;
  const barW = 308;

  const segments = top.map((l) => {
    const w = Math.max(3, (l.size / total) * barW);
    const seg = `<rect x="${xCursor.toFixed(1)}" y="52" width="${w.toFixed(1)}" height="8" fill="${esc(l.color)}"/>`;
    xCursor += w;
    return seg;
  });

  const items = top
    .map((l, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 24 + col * 160;
      const y = 84 + row * 36;
      const pct = ((l.size / total) * 100).toFixed(1);
      return pill(
        x,
        y,
        148,
        28,
        `<circle cx="13" cy="14" r="4" fill="${esc(l.color)}"/>
         <text x="23" y="18" fill="#1f2937" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="500">${esc(l.name)}</text>
         <text x="138" y="18" text-anchor="end" fill="#6b7280" font-family="Consolas, ui-monospace, monospace" font-size="11" font-weight="600">${pct}%</text>`,
        "#f9fafb",
        "#eceff3"
      );
    })
    .join("\n  ");

  const inner = `
  <text x="24" y="34" fill="#111827" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="14.5" font-weight="600">Languages</text>
  <clipPath id="barClip"><rect x="24" y="52" width="${barW}" height="8" rx="4"/></clipPath>
  <g clip-path="url(#barClip)">
    <rect x="24" y="52" width="${barW}" height="8" fill="#f1f5f9"/>
    ${segments.join("\n    ")}
  </g>
  ${items}`;

  return minimalCard(356, 200, inner);
}

function renderStreakCard(totalContribs, streak) {
  const curRange = streak.currentStart ? `${fmtDate(streak.currentStart)} – ${fmtDate(streak.currentEnd)}` : "No active streak";
  const longRange = streak.longestStart ? `${fmtDate(streak.longestStart)} – ${fmtDate(streak.longestEnd)}` : "—";
  const totRange = streak.firstActive ? `Since ${fmtDate(streak.firstActive)}` : "Last 12 months";

  const inner = `
  <line x1="173" y1="28" x2="173" y2="122" stroke="#f1f3f5"/>
  <line x1="347" y1="28" x2="347" y2="122" stroke="#f1f3f5"/>

  <text x="86" y="42" text-anchor="middle" fill="#9ca3af" font-family="Consolas, ui-monospace, monospace" font-size="10" font-weight="600" letter-spacing="1.2">CONTRIBUTIONS</text>
  <text x="86" y="84" text-anchor="middle" fill="#111827" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="700">${totalContribs}</text>
  <text x="86" y="114" text-anchor="middle" fill="#6b7280" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="11">${esc(totRange)}</text>

  <g transform="translate(260, 62)">
    <circle cx="0" cy="0" r="34" stroke="#eff6ff" stroke-width="6" fill="none"/>
    <circle cx="0" cy="0" r="34" stroke="#0969da" stroke-width="3" stroke-linecap="round" stroke-dasharray="178 36" transform="rotate(-90)"/>
    <circle cx="0" cy="-34" r="3.5" fill="#0969da"/>
    <text x="0" y="9" text-anchor="middle" fill="#0969da" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="26" font-weight="700">${streak.current}</text>
  </g>
  <text x="260" y="114" text-anchor="middle" fill="#111827" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="12" font-weight="600">Current Streak</text>
  <text x="260" y="131" text-anchor="middle" fill="#6b7280" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="10.5">${esc(curRange)}</text>

  <text x="434" y="42" text-anchor="middle" fill="#9ca3af" font-family="Consolas, ui-monospace, monospace" font-size="10" font-weight="600" letter-spacing="1.2">LONGEST</text>
  <text x="434" y="84" text-anchor="middle" fill="#111827" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="700">${streak.longest}<tspan fill="#9ca3af" font-size="15" font-weight="500">d</tspan></text>
  <text x="434" y="114" text-anchor="middle" fill="#6b7280" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="11">${esc(longRange)}</text>`;

  return minimalCard(520, 150, inner);
}

function renderActivityGraph(days) {
  const recent = days.slice(-30);
  const W = 820;
  const H = 246;
  const padL = 48;
  const padR = 26;
  const padT = 56;
  const padB = 40;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(4, ...recent.map((d) => d.contributionCount));
  const peak = Math.max(0, ...recent.map((d) => d.contributionCount));

  const pts = recent.map((d, i) => {
    const x = padL + (i / Math.max(1, recent.length - 1)) * plotW;
    const y = padT + plotH - (d.contributionCount / maxVal) * plotH;
    return { x, y, ...d };
  });

  const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH} L ${pts[0].x.toFixed(1)},${padT + plotH} Z`;
  const yTicks = [0, Math.ceil(maxVal / 2), maxVal];
  const xTickIndices = [0, 7, 14, 21, recent.length - 1].filter((v, idx, a) => v >= 0 && v < recent.length && a.indexOf(v) === idx);

  const inner = `
  <defs>
    <linearGradient id="actGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0969da" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#0969da" stop-opacity="0.0"/>
    </linearGradient>
  </defs>
  <text x="24" y="34" fill="#111827" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="14.5" font-weight="600">Activity <tspan fill="#9ca3af" font-weight="400">/ 30 days</tspan></text>
  ${pill(704, 16, 92, 22, `<text x="46" y="14.5" text-anchor="middle" fill="#0969da" font-family="Consolas, ui-monospace, monospace" font-size="10.5" font-weight="600">PEAK ${peak}/DAY</text>`, "#eff6ff", "#dbeafe")}

  ${yTicks
    .map((val) => {
      const y = padT + plotH - (val / maxVal) * plotH;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#f3f4f6"/>
  <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#9ca3af" font-family="Consolas, ui-monospace, monospace" font-size="10.5">${val}</text>`;
    })
    .join("\n  ")}

  <path d="${areaD}" fill="url(#actGrad)"/>
  <path d="${lineD}" stroke="#0969da" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>

  ${pts
    .filter((p) => p.contributionCount > 0)
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#ffffff" stroke="#0969da" stroke-width="2"/>`)
    .join("\n  ")}

  ${xTickIndices
    .map((idx) => {
      const p = pts[idx];
      return `<text x="${p.x.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#9ca3af" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="10.5">${esc(fmtDate(p.date))}</text>`;
    })
    .join("\n  ")}`;

  return minimalCard(W, H, inner);
}

function renderButtonBadge(label, value, accentBg = "#fde047", iconPath = "") {
  const iconSpace = iconPath ? 20 : 0;
  const lw = Math.max(54, Math.ceil(label.length * 7.2) + 22 + iconSpace);
  const vw = Math.max(46, Math.ceil(value.length * 7.6) + 22);
  const btnW = lw + vw;
  const btnH = 32;
  const svgW = btnW + 5;
  const svgH = btnH + 5;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" fill="none">
  <rect x="4" y="4" width="${btnW}" height="${btnH}" rx="6" fill="#000000"/>
  <rect x="1" y="1" width="${btnW}" height="${btnH}" rx="6" fill="#ffffff" stroke="#000000" stroke-width="2"/>
  <rect x="${lw}" y="1" width="${vw}" height="${btnH}" rx="6" fill="${esc(accentBg)}" stroke="#000000" stroke-width="2"/>
  <rect x="${lw}" y="2" width="6" height="${btnH - 2}" fill="${esc(accentBg)}"/>
  <line x1="${lw}" y1="1" x2="${lw}" y2="${btnH + 1}" stroke="#000000" stroke-width="2"/>
  ${iconPath ? `<g transform="translate(11, 9)" fill="#000000">${iconPath}</g>` : ""}
  <text x="${12 + iconSpace}" y="21" fill="#000000" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="800" letter-spacing="0.4">${esc(label.toUpperCase())}</text>
  <text x="${lw + vw / 2}" y="21" text-anchor="middle" fill="#000000" font-family="Consolas, ui-monospace, monospace" font-size="11.5" font-weight="800">${esc(value)}</text>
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
  const globeIcon = `<path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0ZM1.5 8a6.5 6.5 0 0 1 4.1-6.05A11.3 11.3 0 0 0 4.5 7.25H1.55A6.5 6.5 0 0 1 1.5 8Zm4.55 6.05A6.5 6.5 0 0 1 1.55 8.75H4.5c.14 2.02.66 3.92 1.55 5.3ZM7.25 14.44C6.37 13.06 5.83 11.02 5.7 8.75h1.55v5.69Zm0-7.19H5.7c.13-2.27.67-4.31 1.55-5.69v5.69Zm1.5-5.69c.88 1.38 1.42 3.42 1.55 5.69H8.75V1.56Zm0 12.88V8.75h1.55c-.13 2.27-.67 4.31-1.55 5.69Zm1.7-.39c.89-1.38 1.41-3.28 1.55-5.3h2.95a6.5 6.5 0 0 1-4.5 5.3Zm1.55-6.8A11.3 11.3 0 0 0 10.4 1.95 6.5 6.5 0 0 1 14.45 7.25H12Z"/>`;
  const mailIcon = `<path d="M1.75 2h12.5c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 14.25 14H1.75A1.75 1.75 0 0 1 0 12.25v-8.5C0 2.784.784 2 1.75 2ZM1.5 5.095v7.155c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25V5.095L8.42 9.15a.75.75 0 0 1-.84 0L1.5 5.095Zm12.75-1.595H1.75a.25.25 0 0 0-.19.088L8 7.88l6.44-4.292a.25.25 0 0 0-.19-.088Z"/>`;
  const repoIcon = `<path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8Z"/>`;
  const eyeIcon = `<path d="M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.023a1.62 1.62 0 0 1 0 1.798c-.45.678-1.367 1.932-2.637 3.023C11.67 13.008 9.981 14 8 14c-1.981 0-3.671-.992-4.933-2.078C1.797 10.83.88 9.576.43 8.898a1.62 1.62 0 0 1 0-1.798c.45-.677 1.367-1.931 2.637-3.022C4.33 2.992 6.019 2 8 2ZM1.679 7.932a.12.12 0 0 0 0 .136c.411.622 1.241 1.75 2.366 2.717C5.176 11.758 6.527 12.5 8 12.5c1.473 0 2.825-.742 3.955-1.715 1.124-.967 1.954-2.096 2.366-2.717a.12.12 0 0 0 0-.136c-.412-.621-1.242-1.75-2.366-2.717C10.824 4.242 9.473 3.5 8 3.5c-1.473 0-2.824.742-3.955 1.715-1.124.967-1.954 2.096-2.366 2.717ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z"/>`;

  let views = "28";
  try {
    const vRes = await fetch(`https://komarev.com/ghpvc/?username=${encodeURIComponent(USERNAME)}`);
    if (vRes.ok) {
      const vSvg = await vRes.text();
      const m = vSvg.match(/>(\d+)<\/text>\s*<\/g>/);
      if (m) views = m[1];
    }
  } catch {
    // Keep fallback count if counter endpoint is temporarily unreachable
  }

  fs.writeFileSync(path.join(OUT_DIR, "nb-portfolio.svg"), renderButtonBadge("Portfolio", "k4ran909.dev", "#86efac", globeIcon));
  fs.writeFileSync(path.join(OUT_DIR, "nb-email.svg"), renderButtonBadge("Email", "karan@fluxnat.dev", "#93c5fd", mailIcon));
  fs.writeFileSync(path.join(OUT_DIR, "nb-repos.svg"), renderButtonBadge("Repos", `${user.repositories.totalCount || repos.length}`, "#fde047", repoIcon));
  fs.writeFileSync(path.join(OUT_DIR, "nb-views.svg"), renderButtonBadge("Views", views, "#d8b4fe", eyeIcon));

  console.log("Generated 9 minimal SVGs in", OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
