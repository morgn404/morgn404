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

function cardFrame(w, h, inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">
  <defs>
    <linearGradient id="accentBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0969da"/>
      <stop offset="50%" stop-color="#54aeff"/>
      <stop offset="100%" stop-color="#1a7f37"/>
    </linearGradient>
    <clipPath id="cardClip"><rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="12"/></clipPath>
  </defs>
  <rect x="0.5" y="2.5" width="${w - 1}" height="${h - 3}" rx="12" fill="#e6ebf1"/>
  <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 3}" rx="12" fill="#ffffff" stroke="#d0d7de"/>
  <g clip-path="url(#cardClip)">
    <rect x="0" y="0" width="${w}" height="4" fill="url(#accentBar)"/>
    ${inner}
  </g>
</svg>`;
}

function buttonPlate(x, y, w, h, content) {
  return `<g transform="translate(${x}, ${y})">
    <rect x="0" y="1.5" width="${w}" height="${h}" rx="8" fill="#dfe5ec"/>
    <rect x="0" y="0" width="${w}" height="${h}" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
    ${content}
  </g>`;
}

function renderPinCard(repoName, repoObj) {
  const name = repoObj?.name || repoName;
  const desc = repoObj?.description || "Building in public — description coming soon.";
  const lines = wrapText(desc, 46, 2);
  const lang = repoObj?.primaryLanguage?.name || "Code";
  const langColor = repoObj?.primaryLanguage?.color || "#0969da";
  const stars = repoObj?.stargazerCount ?? 0;
  const forks = repoObj?.forkCount ?? 0;
  const vis = repoObj?.isPrivate ? "Private" : "Public";

  const langPlateW = Math.max(76, lang.length * 7.2 + 34);
  const starPlateX = 18 + langPlateW + 8;

  const inner = `
  <g transform="translate(18, 22)">
    <rect x="0" y="-2" width="26" height="24" rx="6" fill="#f6f8fa" stroke="#d0d7de"/>
    <path transform="translate(5, 2)" d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z" fill="#0969da"/>
    <text x="34" y="15" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="15.5" font-weight="700">${esc(name)}</text>
    ${buttonPlate(306, -2, 58, 22, `<text x="29" y="15" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11" font-weight="600">${esc(vis)}</text>`)}
  </g>
  <text x="18" y="62" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12.5">
    <tspan x="18" dy="0">${esc(lines[0] || "")}</tspan>
    ${lines[1] ? `<tspan x="18" dy="18">${esc(lines[1])}</tspan>` : ""}
  </text>
  ${buttonPlate(18, 98, langPlateW, 24, `
    <circle cx="13" cy="12" r="4.5" fill="${esc(langColor)}"/>
    <text x="24" y="16" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="600">${esc(lang)}</text>
  `)}
  ${buttonPlate(starPlateX, 98, 56, 24, `
    <text x="28" y="16" text-anchor="middle" fill="#1f2328" font-family="Consolas, ui-monospace, monospace" font-size="11.5" font-weight="600">★ ${stars}</text>
  `)}
  ${buttonPlate(starPlateX + 64, 98, 56, 24, `
    <text x="28" y="16" text-anchor="middle" fill="#1f2328" font-family="Consolas, ui-monospace, monospace" font-size="11.5" font-weight="600">⑂ ${forks}</text>
  `)}`;

  return cardFrame(400, 140, inner);
}

function renderStatsCard(stats) {
  const grade = computeGrade(stats);
  const r = 34;
  const circ = 2 * Math.PI * r;
  const dashOffset = (circ * (1 - grade.pct)).toFixed(1);

  const plates = [
    ["Stars Earned", stats.totalStars, "#bf8700", "★"],
    ["Commits (1y)", stats.totalCommits, "#0969da", "⚡"],
    ["Pull Requests", stats.prs, "#1a7f37", "⎇"],
    ["Issues Opened", stats.issues, "#8250df", "◎"],
    ["Repositories", stats.repos, "#1f2328", "◫"],
  ];

  const plateMarkup = plates
    .map(([label, val, color, icon], idx) => {
      const y = 56 + idx * 29;
      return buttonPlate(
        20,
        y,
        296,
        24,
        `<text x="12" y="16" fill="${color}" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12" font-weight="700">${icon}</text>
         <text x="28" y="16" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12" font-weight="600">${esc(label)}</text>
         <rect x="238" y="3" width="50" height="18" rx="5" fill="#ffffff" stroke="#d0d7de"/>
         <text x="263" y="15.5" text-anchor="middle" fill="#0969da" font-family="Consolas, ui-monospace, monospace" font-size="11.5" font-weight="700">${val}</text>`
      );
    })
    .join("\n  ");

  const inner = `
  <text x="20" y="34" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="15.5" font-weight="700">${esc(USERNAME)}'s <tspan fill="#0969da">GitHub Stats</tspan></text>
  ${buttonPlate(330, 14, 102, 22, `<text x="51" y="14.5" text-anchor="middle" fill="#656d76" font-family="Consolas, ui-monospace, monospace" font-size="10.5" font-weight="700">LIVE STATS</text>`)}
  ${plateMarkup}
  ${buttonPlate(330, 56, 102, 140, `
    <circle cx="51" cy="58" r="${r}" stroke="#dfe5ec" stroke-width="6" fill="#ffffff"/>
    <circle cx="51" cy="58" r="${r}" stroke="#0969da" stroke-width="6" stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 51 58)"/>
    <text x="51" y="65" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="22" font-weight="800">${grade.label}</text>
    <text x="51" y="114" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11" font-weight="600">Activity Rank</text>
  `)}`;

  return cardFrame(452, 214, inner);
}

function renderLangsCard(langs) {
  const top = langs.slice(0, 6);
  const total = top.reduce((a, b) => a + b.size, 0) || 1;
  let xCursor = 20;
  const barW = 316;

  const segments = top.map((l) => {
    const w = Math.max(3, (l.size / total) * barW);
    const seg = `<rect x="${xCursor.toFixed(1)}" y="54" width="${w.toFixed(1)}" height="12" fill="${esc(l.color)}"/>`;
    xCursor += w;
    return seg;
  });

  const plates = top
    .map((l, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 20 + col * 162;
      const y = 82 + row * 40;
      const pct = ((l.size / total) * 100).toFixed(1);
      return buttonPlate(
        x,
        y,
        154,
        32,
        `<circle cx="14" cy="16" r="5" fill="${esc(l.color)}"/>
         <text x="25" y="20" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12" font-weight="600">${esc(l.name)}</text>
         <rect x="104" y="6" width="42" height="20" rx="5" fill="#ffffff" stroke="#d0d7de"/>
         <text x="125" y="19.5" text-anchor="middle" fill="#656d76" font-family="Consolas, ui-monospace, monospace" font-size="10.5" font-weight="700">${pct}%</text>`
      );
    })
    .join("\n  ");

  const inner = `
  <text x="20" y="34" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="15.5" font-weight="700">Most Used <tspan fill="#0969da">Languages</tspan></text>
  <clipPath id="barClip"><rect x="20" y="54" width="${barW}" height="12" rx="6"/></clipPath>
  <g clip-path="url(#barClip)">
    <rect x="20" y="54" width="${barW}" height="12" fill="#eaeef2"/>
    ${segments.join("\n    ")}
  </g>
  ${plates}`;

  return cardFrame(356, 214, inner);
}

function renderStreakCard(totalContribs, streak) {
  const curRange = streak.currentStart ? `${fmtDate(streak.currentStart)} - ${fmtDate(streak.currentEnd)}` : "No active streak";
  const longRange = streak.longestStart ? `${fmtDate(streak.longestStart)} - ${fmtDate(streak.longestEnd)}` : "—";
  const totRange = streak.firstActive ? `${fmtDate(streak.firstActive)} - Present` : "Last 12 months";

  const inner = `
  ${buttonPlate(16, 18, 154, 134, `
    <text x="77" y="56" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="28" font-weight="800">${totalContribs}</text>
    <text x="77" y="84" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="700">Total Contributions</text>
    <text x="77" y="106" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11">${esc(totRange)}</text>
  `)}
  ${buttonPlate(183, 18, 154, 134, `
    <circle cx="77" cy="48" r="30" stroke="#0969da" stroke-width="4.5" fill="#ffffff"/>
    <text x="77" y="56" text-anchor="middle" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="24" font-weight="800">${streak.current}</text>
    <text x="77" y="98" text-anchor="middle" fill="#0969da" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="13" font-weight="700">Current Streak</text>
    <text x="77" y="118" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11">${esc(curRange)}</text>
  `)}
  ${buttonPlate(350, 18, 154, 134, `
    <text x="77" y="56" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="28" font-weight="800">${streak.longest}</text>
    <text x="77" y="84" text-anchor="middle" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="700">Longest Streak</text>
    <text x="77" y="106" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11">${esc(longRange)}</text>
  `)}`;

  return cardFrame(520, 174, inner);
}

function renderActivityGraph(days) {
  const recent = days.slice(-30);
  const W = 820;
  const H = 264;
  const padL = 52;
  const padR = 26;
  const padT = 60;
  const padB = 42;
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
      <stop offset="0%" stop-color="#0969da" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#0969da" stop-opacity="0.01"/>
    </linearGradient>
  </defs>
  <text x="24" y="34" fill="#1f2328" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="15.5" font-weight="700">30-Day <tspan fill="#0969da">Contribution Activity</tspan></text>
  ${buttonPlate(580, 14, 102, 24, `<text x="51" y="16" text-anchor="middle" fill="#1f2328" font-family="Consolas, ui-monospace, monospace" font-size="11" font-weight="700">PEAK: ${peak}/day</text>`)}
  ${buttonPlate(690, 14, 106, 24, `<text x="53" y="16" text-anchor="middle" fill="#0969da" font-family="Consolas, ui-monospace, monospace" font-size="11" font-weight="700">HOURLY SYNC</text>`)}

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
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#ffffff" stroke="#0969da" stroke-width="2.2"/>`)
    .join("\n  ")}

  ${xTickIndices
    .map((idx) => {
      const p = pts[idx];
      return `<text x="${p.x.toFixed(1)}" y="${H - 16}" text-anchor="middle" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11">${esc(fmtDate(p.date))}</text>`;
    })
    .join("\n  ")}`;

  return cardFrame(W, H, inner);
}

function renderButtonBadge(label, value, dotColor = "#0969da") {
  const lw = Math.max(54, label.length * 7.2 + 24);
  const vw = Math.max(56, value.length * 7.4 + 24);
  const totalW = lw + vw + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="32" viewBox="0 0 ${totalW} 32" fill="none">
  <rect x="0.5" y="2" width="${totalW - 1}" height="29" rx="8" fill="#dfe5ec"/>
  <rect x="0.5" y="0.5" width="${totalW - 1}" height="29" rx="8" fill="#ffffff" stroke="#d0d7de"/>
  <circle cx="13" cy="15" r="4" fill="${esc(dotColor)}"/>
  <text x="22" y="19" fill="#656d76" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="600">${esc(label)}</text>
  <rect x="${lw + 2}" y="4" width="${vw - 2}" height="22" rx="6" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="${lw + 1 + (vw - 2) / 2}" y="18.5" text-anchor="middle" fill="#0969da" font-family="Consolas, ui-monospace, monospace" font-size="11.5" font-weight="700">${esc(value)}</text>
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
  fs.writeFileSync(path.join(OUT_DIR, "btn-portfolio.svg"), renderButtonBadge("PORTFOLIO", "k4ran909.dev", "#1a7f37"));
  fs.writeFileSync(path.join(OUT_DIR, "btn-email.svg"), renderButtonBadge("EMAIL", "karan@fluxnat.dev", "#0969da"));
  fs.writeFileSync(path.join(OUT_DIR, "btn-repos.svg"), renderButtonBadge("REPOS", `${user.repositories.totalCount || repos.length} total`, "#8250df"));

  console.log("Generated 9 button-plate SVGs in", OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
