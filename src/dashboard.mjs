// The morning dashboard: one page per night, built only from what the crew left in runs/
// (each shift's -summary.json and .jsonl log). The same data also gives the voice note
// and the chat message, so all three tell the same story as the Markdown report.
import fs from "node:fs";
import path from "node:path";
import { loadRunLog, summarizeRun, headline, wentWrong, yourMove, chatMessage, prNumber } from "./report.mjs";

const SIGN_OFF = "Scout, Fixer, Verifier, Publisher and Reporter, signing off.";

// ---------- data ----------

export function listShiftIds(runsDir) {
  if (!fs.existsSync(runsDir)) return [];
  return fs.readdirSync(runsDir)
    .filter((f) => f.endsWith("-summary.json"))
    .map((f) => f.slice(0, -"-summary.json".length))
    .sort((a, b) => a.localeCompare(b));
}

// Rebuild the night's summary with the current Reporter rules from what was saved that morning.
export function loadShift(runsDir, runId) {
  const saved = JSON.parse(fs.readFileSync(path.join(runsDir, `${runId}-summary.json`), "utf8"));
  const events = loadRunLog(runsDir, runId);
  const t = saved.thisRun || {};
  const completed = {};
  const prGates = {};
  const lists = [[t.fixed, "fixed"], [t.gateFailed, "gate-failed"], [t.covered, "covered"], [t.needsHuman, "needs-human"], [t.failed, "failed"]];
  for (const [list, status] of lists) {
    for (const x of list || []) {
      completed[x.key] = { ...x, status: x.status || status, runId };
      if (x.prUrl && x.prGate) prGates[x.prUrl] = x.prGate;
    }
  }
  const [owner = "", name = ""] = String(saved.target?.repo || "").split("/");
  const config = {
    targetRepoOwner: owner, targetRepoName: name,
    targetDefaultBranch: saved.target?.branch || "main",
    sonar: { projectKey: saved.target?.sonarProject || "" },
  };
  const summary = summarizeRun({ state: { completed, activeJob: saved.activeJob || null }, runId, config, events, prGates });
  summary.generatedAt = saved.generatedAt || summary.generatedAt;
  const start = events.find((e) => e.msg === "Night Shift starting");
  return { runId, summary, timeline: buildTimeline(events), dryRun: !!start?.data?.dryRun };
}

const LANES = [
  { id: "scout", label: "Scout · SonarQube polls" },
  { id: "fixer", label: "Fixer · Tirion" },
  { id: "omega", label: "Omega checkpoints" },
  { id: "publisher", label: "Publisher · PRs" },
  { id: "gate", label: "Gate · SonarCloud" },
  { id: "problem", label: "Warnings / errors" },
];

function laneOf(e) {
  if (e.level === "WARN" || e.level === "ERROR") return "problem";
  if (e.msg === "Fetching SonarQube issues") return "scout";
  if (e.msg === "Invoking Tirion headlessly") return "fixer";
  if (e.msg === "checkpoint saved") return "omega";
  if (e.msg === "PR ready") return "publisher";
  if (e.agent === "gate") return "gate";
  return null;
}

export function buildTimeline(events) {
  const timed = events.map((e) => ({ ...e, t: Date.parse(e.ts) })).filter((e) => Number.isFinite(e.t));
  if (!timed.length) return { start: null, end: null, marks: [], restarts: [] };
  const marks = [];
  const restarts = [];
  let starts = 0;
  let prev = null;
  for (const e of timed) {
    if (e.msg === "Night Shift starting") {
      starts += 1;
      if (starts > 1 && prev) restarts.push({ from: prev.t, to: e.t });
    }
    const lane = laneOf(e);
    if (lane) marks.push({ t: e.t, lane, level: e.level, label: `${e.agent}: ${e.msg}`, url: e.data?.prUrl || null });
    prev = e;
  }
  return { start: timed[0].t, end: timed[timed.length - 1].t, marks, restarts };
}

// ---------- words ----------

function listNumbers(nums) {
  if (nums.length === 1) return `pull request ${nums[0]}`;
  return `pull requests ${nums.slice(0, -1).join(", ")} and ${nums[nums.length - 1]}`;
}

// The voice note: the headline, then the to-do list grouped so ten PRs do not take a minute.
export function voiceNote(summary) {
  const moves = yourMove(summary);
  const byTone = (tone) => moves.filter((m) => m.pr && m.tone === tone).map((m) => prNumber(m.pr));
  const parts = [headline(summary).replaceAll("PRs", "pull requests").replaceAll("PR", "pull request")];
  const ok = byTone("ok");
  const bad = byTone("bad");
  const dup = byTone("warn");
  const pending = byTone("info");
  if (ok.length) parts.push(`${listNumbers(ok)} passed SonarCloud. Review and merge ${ok.length === 1 ? "it" : "them"}.`);
  if (bad.length) parts.push(`Do not merge ${listNumbers(bad)}. SonarCloud failed ${bad.length === 1 ? "it" : "them"}.`);
  if (dup.length) parts.push(`Close ${listNumbers(dup)}. ${dup.length === 1 ? "It repeats" : "They repeat"} an earlier fix.`);
  if (pending.length) parts.push(`${listNumbers(pending)} ${pending.length === 1 ? "is" : "are"} still waiting for SonarCloud.`);
  const others = moves.filter((m) => !m.pr).length;
  if (others) parts.push(`And ${others} more ${others === 1 ? "thing needs" : "things need"} a look on the dashboard.`);
  parts.push(SIGN_OFF);
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

// ---------- html ----------

const esc = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// Escape, then turn PR links into "PR #n" links and `code` into <code>.
function rich(text) {
  return esc(text)
    .replace(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g, (u) => `<a href="${u}">PR #${prNumber(u)}</a>`)
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const HM = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const fmtDay = (ms) => (Number.isFinite(ms) ? DAY.format(ms) : "unknown day");
const fmtHM = (ms) => (Number.isFinite(ms) ? HM.format(ms) : "--:--");

function fmtGap(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 120 ? `${s} s` : `${Math.round(s / 60)} min`;
}

function tickStep(spanMs) {
  const steps = [60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000, 3_600_000];
  return steps.find((st) => spanMs / st <= 8) || 3_600_000;
}

function timelineSvg(tl) {
  if (!tl.start) return `<p class="muted">No timed events in this shift's log.</p>`;
  const lanes = LANES.filter((l) => tl.marks.some((m) => m.lane === l.id));
  const W = 1000;
  const left = 190;
  const laneH = 30;
  const top = 10;
  const H = top + lanes.length * laneH + 28;
  const span = Math.max(1, tl.end - tl.start);
  const x = (t) => left + ((t - tl.start) / span) * (W - left - 12);
  const out = [`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Timeline of the night: when each agent worked">`];
  lanes.forEach((lane, i) => {
    const y = top + i * laneH;
    out.push(`<text x="0" y="${y + 19}" class="lane">${esc(lane.label)}</text>`, `<line x1="${left}" x2="${W - 12}" y1="${y + 15}" y2="${y + 15}" class="rail"/>`);
  });
  for (const r of tl.restarts) {
    const x1 = x(r.from);
    const w = Math.max(3, x(r.to) - x1);
    // The log is silent while Tirion works, so the kill lies somewhere in this gap: say what we know.
    out.push(`<rect x="${x1}" y="${top - 6}" width="${w}" height="${lanes.length * laneH + 4}" class="plug"><title>Last log line at ${fmtHM(r.from)} UTC; the plug was pulled after it and the crew restarted ${fmtGap(r.to - r.from)} after it</title></rect>`,
      `<text x="${x1 + w + 4}" y="${top + 2}" class="plugtxt">plug pulled · restarted ${fmtGap(r.to - r.from)} after the last log line</text>`);
  }
  for (const m of tl.marks) {
    const y = top + lanes.findIndex((l) => l.id === m.lane) * laneH + 15;
    const cls = `mk ${markClass(m)}`;
    const shape = `<rect x="${x(m.t) - 1.5}" y="${y - 8}" width="3" height="16" rx="1.5" class="${cls}"><title>${esc(fmtHM(m.t))} UTC · ${esc(m.label)}</title></rect>`;
    out.push(m.url ? `<a href="${esc(m.url)}">${shape}</a>` : shape);
  }
  const quiet = quietStretch(tl);
  if (quiet && quiet.to - quiet.from > span * 0.3) {
    out.push(`<text x="${(x(quiet.from) + x(quiet.to)) / 2}" y="${top + laneH + 19}" class="quiet" text-anchor="middle">quiet for ${fmtGap(quiet.to - quiet.from)}: nothing safe left to fix, the scout kept watching</text>`);
  }
  const step = tickStep(span);
  for (let t = Math.ceil(tl.start / step) * step; t <= tl.end; t += step) {
    out.push(`<text x="${x(t)}" y="${H - 6}" class="tick" text-anchor="middle">${fmtHM(t)}</text>`);
  }
  out.push("</svg>");
  return out.join("");
}

function markClass(m) {
  if (m.lane !== "problem") return m.lane;
  return m.level === "ERROR" ? "err" : "warn";
}

// The longest stretch with no work besides polling (no Tirion, PR, gate or problem marks).
function quietStretch(tl) {
  const busy = tl.marks.filter((m) => m.lane !== "scout" && m.lane !== "omega").map((m) => m.t);
  const points = [tl.start, ...busy, tl.end].sort((a, b) => a - b);
  let best = null;
  for (let i = 1; i < points.length; i++) {
    if (!best || points[i] - points[i - 1] > best.to - best.from) best = { from: points[i - 1], to: points[i] };
  }
  return best;
}

function kpi(label, value, tone = "") {
  return `<div class="kpi ${tone}"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;
}

function listItems(items) {
  return items.map((m) => `<li class="${m.tone}"><span class="dot" aria-hidden="true"></span><span>${rich(m.text)}</span></li>`).join("");
}

function evidenceLink(file, filesBase) {
  return `<a href="${esc(filesBase + file)}">${esc(file)}</a>`;
}

function fixedItem(x) {
  const pr = x.prUrl ? `<a href="${esc(x.prUrl)}">PR #${prNumber(x.prUrl)}</a>` : `<span class="muted">no PR</span>`;
  const dup = x.duplicateOf ? ` <em>(same change as ${rich(x.duplicateOf)})</em>` : "";
  return `<li>${pr} ${esc(x.title || x.key)}${dup}</li>`;
}

function shiftLabel(shift) {
  const s = shift.summary.shift || {};
  const repo = (shift.summary.target?.repo || "").split("/").pop() || "local";
  const bits = [fmtDay(Date.parse(s.startedAt)), `${s.durationHours ?? 0} h`, repo];
  if (shift.dryRun) bits.push("dry run");
  if (s.resumeEvents) bits.push("plug pulled");
  return bits.join(" · ");
}

function renderShift(shift, { filesBase, dashboardUrl, hidden }) {
  const sm = shift.summary;
  const s = sm.shift || {};
  const t = sm.thisRun;
  const failed = (t.failed || []).length + (t.gateFailed || []).length;
  const fixedList = t.fixed.length ? t.fixed.map(fixedItem).join("") : `<li class="muted">No issues were fully fixed in this shift.</li>`;
  const files = sm.evidence || {};
  return `
<section class="shift" data-run="${esc(shift.runId)}"${hidden ? " hidden" : ""} data-voice="${esc(voiceNote(sm))}">
  <div class="hero card">
    <div class="when">Shift of ${esc(fmtDay(Date.parse(s.startedAt)))} · ${esc(fmtHM(Date.parse(s.startedAt)))}–${esc(fmtHM(Date.parse(s.endedAt)))} UTC · ${esc(s.durationHours ?? 0)} h on watch · <code>${esc(sm.target?.repo || "local repo")}</code>${shift.dryRun ? " · <strong>dry run</strong>" : ""}</div>
    <p class="headline">${esc(headline(sm))}</p>
    <div class="actions">
      <button type="button" class="voice">▶ Play the voice note</button>
      <button type="button" class="copy">Copy the chat message</button>
    </div>
  </div>
  <div class="kpis">
    ${kpi("fixed", t.fixed.length, t.fixed.length ? "ok" : "")}
    ${kpi("need you", t.needsHuman.length, t.needsHuman.length ? "warn" : "")}
    ${kpi("failed", failed, failed ? "bad" : "")}
    ${kpi("already covered", (t.covered || []).length)}
  </div>
  <div class="kpis small">
    ${kpi("SonarQube polls", s.sonarqubePolls ?? 0)}
    ${kpi("Tirion runs", s.tirionInvocations ?? 0)}
    ${kpi("Omega checkpoints", s.omegaCheckpoints ?? 0)}
    ${kpi("plug pulls survived", s.resumeEvents ?? 0, s.resumeEvents ? "ok" : "")}
    ${kpi("quality gate at the end", s.endGateStatus || "not seen", s.endGateStatus === "OK" ? "ok" : "")}
  </div>
  <div class="cols">
    <div class="card"><h2>Your move</h2><ul class="todo">${listItems(yourMove(sm))}</ul></div>
    <div class="card"><h2>What went wrong</h2><ul class="todo">${listItems(wentWrong(sm))}</ul></div>
  </div>
  <div class="card"><h2>The night, minute by minute</h2>
    <p class="muted">Every mark is a line in the run log. Hover for the time and the message; PR marks link to the PR.</p>
    ${timelineSvg(shift.timeline)}
  </div>
  <div class="card"><h2>Fixed in this shift</h2><ul class="plain">${fixedList}</ul></div>
  <div class="card"><h2>What landed in Slack / Discord</h2><pre class="chat">${esc(chatMessage(sm, { dashboardUrl }))}</pre></div>
  <div class="card evidence"><h2>Evidence</h2>
    <p>${[files.log, files.jsonl, files.report, files.summary].filter(Boolean).map((f) => evidenceLink(f, filesBase)).join(" · ")}</p>
    <p class="muted">Rendered by the Reporter from this shift's saved summary and run log, with the current report rules. No changes were merged automatically: the crew only opens PRs.</p>
    <p class="signoff">— ${esc(SIGN_OFF)}</p>
  </div>
</section>`;
}

export function renderDashboard(shifts, { filesBase = "", dashboardUrl = "" } = {}) {
  const ordered = [...shifts].reverse(); // newest first
  const nav = ordered.map((sh, i) => `<a href="#${esc(sh.runId)}" class="chip${i === 0 ? " on" : ""}">${esc(shiftLabel(sh))}</a>`).join("");
  const body = ordered.map((sh, i) => renderShift(sh, { filesBase, dashboardUrl, hidden: i > 0 })).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Night Shift · Morning report</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <div class="brand">🌙 Night Shift <span>· morning report from the Tech-Debt Night Crew</span></div>
  <nav aria-label="Shifts">${nav}</nav>
</header>
<main>${body}</main>
<footer>Scout reads SonarQube · Fixer runs Tirion · Omega checkpoints every step · SonarCloud gates every PR · nothing is merged by the crew.</footer>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

export function writeDashboard({ runsDir, outFile, filesBase = "", dashboardUrl = "" }) {
  const shifts = listShiftIds(runsDir).map((id) => loadShift(runsDir, id));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, renderDashboard(shifts, { filesBase, dashboardUrl }), "utf8");
  return { outFile, shifts: shifts.length };
}

const CSS = `
:root{--bg:#0d1220;--card:#151c2e;--line:#26304a;--text:#e7ecf5;--muted:#98a3ba;--ok:#43c38a;--bad:#ff6b6b;--warn:#f3b544;--info:#6ea8fe;--omega:#b48cff}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:radial-gradient(1200px 500px at 80% -10%,#3a2a4a55,transparent),var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header,main,footer{max-width:1040px;margin:0 auto;padding:0 20px}
header{padding-top:28px}
.brand{font-weight:700;font-size:20px}.brand span{font-weight:400;color:var(--muted);font-size:15px}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 8px}
.chip{border:1px solid var(--line);border-radius:999px;padding:5px 12px;color:var(--muted);text-decoration:none;font-size:13px}
.chip.on,.chip:hover{color:var(--text);border-color:var(--warn)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:14px 0}
.hero{background:linear-gradient(135deg,#1b2440,#2a2238);border-color:#3a3556}
.when{color:var(--muted);font-size:13px}
.headline{font-size:22px;line-height:1.4;margin:10px 0 14px;font-family:Georgia,"Times New Roman",serif}
.actions{display:flex;gap:10px;flex-wrap:wrap}
button{background:#f3b544;color:#1a1408;border:0;border-radius:9px;padding:8px 14px;font-weight:600;cursor:pointer}
button.copy{background:transparent;color:var(--text);border:1px solid var(--line)}
button:focus-visible,a:focus-visible{outline:2px solid var(--warn);outline-offset:2px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.kpis.small{grid-template-columns:repeat(5,1fr);margin-top:12px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.kpi .v{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums}.kpis.small .v{font-size:19px}
.kpi .l{color:var(--muted);font-size:13px}
.kpi.ok .v{color:var(--ok)}.kpi.bad .v{color:var(--bad)}.kpi.warn .v{color:var(--warn)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}.cols .card{margin:14px 0 0}
h2{font-size:15px;margin:0 0 10px;letter-spacing:.02em}
ul.todo{list-style:none;margin:0;padding:0}
ul.todo li{overflow-wrap:anywhere;display:flex;gap:10px;padding:7px 0;border-top:1px solid var(--line)}ul.todo li:first-child{border-top:0}
.dot{flex:0 0 9px;height:9px;border-radius:50%;margin-top:7px;background:var(--muted)}
li.ok .dot{background:var(--ok)}li.bad .dot{background:var(--bad)}li.warn .dot{background:var(--warn)}li.info .dot{background:var(--info)}
li.bad{color:#ffd0d0}
ul.plain{margin:0;padding-left:18px}
a{color:#9cc3ff}code{background:#0f1526;border:1px solid var(--line);border-radius:5px;padding:0 5px;font-size:12.5px}
.muted{color:var(--muted)}
svg{width:100%;height:auto;display:block}
svg .lane{fill:var(--muted);font-size:12px}svg .tick{fill:var(--muted);font-size:11px}
svg .rail{stroke:var(--line)}
svg .mk{fill:var(--muted)}svg .mk.scout{fill:var(--info);opacity:.55}svg .mk.fixer{fill:var(--warn)}svg .mk.omega{fill:var(--omega);opacity:.8}
svg .mk.publisher{fill:var(--ok)}svg .mk.gate{fill:var(--ok)}svg .mk.warn{fill:var(--warn)}svg .mk.err{fill:var(--bad)}
svg .quiet{fill:var(--muted);font-size:12px;font-style:italic}svg .plug{fill:#ff6b6b22;stroke:var(--bad);stroke-dasharray:3 3}svg .plugtxt{fill:var(--bad);font-size:11px}
pre.chat{white-space:pre-wrap;overflow-wrap:anywhere;background:#0f1526;border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0;font:13px/1.5 ui-monospace,Consolas,monospace}
.signoff{font-style:italic}
footer{color:var(--muted);font-size:13px;padding:10px 20px 40px}
@media (max-width:760px){.kpis{grid-template-columns:repeat(2,1fr)}.kpis.small{grid-template-columns:repeat(2,1fr)}.cols{grid-template-columns:1fr}.headline{font-size:19px}}
`;

// Shows the shift named in the URL hash; plays the voice note with the browser's own speech engine.
const SCRIPT = `
(function(){
  var shifts=[].slice.call(document.querySelectorAll('.shift'));
  var chips=[].slice.call(document.querySelectorAll('.chip'));
  function show(){
    var id=decodeURIComponent(location.hash.slice(1));
    var hit=shifts.some(function(s){return s.dataset.run===id;});
    shifts.forEach(function(s,i){s.hidden=hit?s.dataset.run!==id:i>0;});
    chips.forEach(function(c,i){c.classList.toggle('on',hit?c.getAttribute('href')==='#'+id:i===0);});
    if('speechSynthesis' in window)speechSynthesis.cancel();
  }
  window.addEventListener('hashchange',show);show();
  shifts.forEach(function(s){
    var v=s.querySelector('.voice'),c=s.querySelector('.copy');
    if(!('speechSynthesis' in window)){v.disabled=true;v.textContent='Voice note needs a browser with speech';}
    v.addEventListener('click',function(){
      if(speechSynthesis.speaking){speechSynthesis.cancel();v.textContent='▶ Play the voice note';return;}
      var u=new SpeechSynthesisUtterance(s.getAttribute('data-voice'));u.rate=1.02;
      u.onend=function(){v.textContent='▶ Play the voice note';};
      v.textContent='■ Stop';speechSynthesis.speak(u);
    });
    c.addEventListener('click',function(){
      var t=s.querySelector('pre.chat').textContent;
      navigator.clipboard.writeText(t).then(function(){c.textContent='Copied';setTimeout(function(){c.textContent='Copy the chat message';},1500);});
    });
  });
})();
`;
