"use strict";
let D = null, BY = {}, OUT = {}, IN = {}, CALL = {}, PENDING = null;
const $ = (s, r = document) => r.querySelector(s);
const main = $("#main"), panel = $("#panel"), scrim = $("#scrim"), tip = $("#tip");

// Build DOM without innerHTML: every string from the feed or the analyst goes in as text.
function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name || "div");
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}
const safeUrl = u => (/^https?:\/\//i.test(u || "") ? u : null);
const fmtDate = s => { const d = new Date(s.length <= 10 ? s + "T12:00:00" : s); return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
// Times are shown in the site's home zone, whatever the reader's device is set to. If this browser's zone data
// disagrees with the server about that zone's offset (a rule change it has not picked up), the server's offset is used.
let ZONE = { label: "PT" };
function setZone(d) {
  ZONE = { label: d.tz_label || "PT", shift: d.tz_offset == null ? -480 : d.tz_offset };
  try {
    const g = new Date(d.generated), q = {};
    for (const x of new Intl.DateTimeFormat("en-US", { timeZone: d.tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(g)) q[x.type] = +x.value;
    const off = Math.round((Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - Math.floor(g.getTime() / 6e4) * 6e4) / 6e4);
    if (d.tz_offset == null || off === d.tz_offset) ZONE.name = d.tz;
  } catch (e) { /* unknown zone here: the fixed offset stands */ }
}
// A moment as "Dec 6, 8:18 AM PT". A bare date (older records carry no time) is shown as a date.
function fmtAt(s) {
  if (!s) return "";
  if (s.length <= 10) return fmtDate(s);
  let d = new Date(s);
  const o = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
  if (ZONE.name) o.timeZone = ZONE.name; else { d = new Date(d.getTime() + ZONE.shift * 6e4); o.timeZone = "UTC"; }
  if (d.getUTCFullYear() !== new Date().getUTCFullYear()) o.year = "numeric";
  return d.toLocaleString(undefined, o) + " " + ZONE.label;
}
const latest = (...xs) => xs.filter(Boolean).sort().pop() || "";
const callAt = c => c.status === "open" ? latest(c.marked_at, c.revised_at, c.opened_at) || c.opened : c.closed_at || c.closed;
const stampLine = (...parts) => h("p.at", null, parts.filter(Boolean).join(" · "));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const num = n => Number(n || 0).toLocaleString();
const VERDICT = { no_update: "No update", minor: "Minor", notable: "Notable", major: "Major" };

// [[node-id]], [[node-id|words]] and [[P003]] in analyst text become links to that node or prediction.
// Long text reads as block paragraphs: a blank line in the text starts a new one, and a long unbroken
// passage is divided every few sentences so it never arrives as a wall.
function paragraphs(text) {
  text = String(text || "").trim();
  if (/\n\s*\n/.test(text)) return text.split(/\n\s*\n/).map(t => t.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (text.length <= 620) return [text];
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z"“\[])/);
  const out = [];
  let cur = "";
  for (const sn of sentences) {
    const abbreviation = /(?:\b(?:[A-Z]\.){1,3}|\b(?:Mr|Ms|Dr|vs|No|Inc|Ltd|Co|St|Fig|approx|e\.g|i\.e)\.)$/.test(cur);
    if (cur && cur.length >= 300 && !abbreviation) { out.push(cur); cur = sn; } else cur = cur ? cur + " " + sn : sn;
  }
  if (cur) { if (out.length && cur.length < 140) out[out.length - 1] += " " + cur; else out.push(cur); }
  return out;
}
function rich(text) {
  // [[node-id]], [[node-id|words]] and [[C004]] link inside the site; [words](https://...) links out.
  const out = [], re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  paragraphs(text).forEach((part, n) => {
    if (n) out.push(h("span.pb"));
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(part))) {
      if (m.index > last) out.push(part.slice(last, m.index));
      if (m[4]) out.push(h("a", { href: m[4], target: "_blank", rel: "noopener noreferrer" }, m[3]));
      else {
        const id = m[1].trim(), label = (m[2] || "").trim();
        if (BY[id]) out.push(h("a.inl", { href: "#map", role: "button", on: { click: e => { e.preventDefault(); openNode(id); } } }, label || BY[id].name));
        else if (CALL[id]) out.push(h("a.inl", { href: "#calls", on: { click: e => { e.preventDefault(); goCall(id); } } }, label || id));
        else out.push(label || id);
      }
      last = re.lastIndex;
    }
    if (last < part.length) out.push(part.slice(last));
  });
  return out;
}
function why(text, label = "Why it matters") {
  return text ? h("div.why", null, h("span.lab", null, label), rich(text)) : null;
}
function goCall(id) {
  closeNode();
  const view = CALL[id] && CALL[id].status === "open" ? "#calls" : "#ledger";
  const show = () => { const el = document.getElementById("call-" + id); if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2200); } };
  if (location.hash === view) show(); else { PENDING = show; location.hash = view; }
}
const pctText = x => Math.round(x * 100) + "%";
const signed = (x, unit, dp = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(dp)}${unit}`;
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs, ...kids) { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v); el.append(...kids); return el; }

// What a call is scored on, as a series: a contract's yes price; a security's price against its benchmark, 100 at the call.
function callSeries(c) {
  if (c.kind === "contract") return { pts: (c.series || []).map(([d, p]) => [d, p * 100]), ref: c.fair * 100, refLabel: `ours ${pctText(c.fair)}`, fmt: v => v.toFixed(0) + "%", entryVal: c.market_at_call * 100 };
  const b = Object.fromEntries(c.bench_series || []), hasB = c.bench && c.bench_entry;
  const pts = (c.series || []).filter(([d]) => !hasB || b[d]).map(([d, p]) => [d, 100 * (p / c.entry) / (hasB ? b[d] / c.bench_entry : 1)]);
  const sign = c.view === "underpriced" ? 1 : -1;
  return { pts, ref: c.expect_pct ? 100 + sign * c.expect_pct : null, refLabel: `expected ${sign > 0 ? "+" : "−"}${Math.round(c.expect_pct)}%`, fmt: v => signed(v - 100, "%"), entryVal: 100 };
}
function spark(c, W = 300, H = 96) {
  const s = callSeries(c), pts = s.pts;
  if (pts.length < 2) return h("p.sub", null, "Price history starts with the next run.");
  const pad = { l: 4, r: 64, t: 12, b: 16 };
  const vals = pts.map(p => p[1]).concat(s.ref == null ? [] : [s.ref], [s.entryVal]);
  let lo = Math.min(...vals), hi = Math.max(...vals); const m = (hi - lo || 1) * 0.12; lo -= m; hi += m;
  const X = i => pad.l + (W - pad.l - pad.r) * i / (pts.length - 1), Y = v => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
  let ei = pts.findIndex(p => p[0] >= c.opened); if (ei < 0) ei = pts.length - 1;
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "spark", role: "img", "aria-label": `${c.kind === "contract" ? "Yes price" : "Price against benchmark"} around the call; now ${s.fmt(pts[pts.length - 1][1])}` });
  if (s.ref != null) {
    svg.append(sv("line", { x1: pad.l, x2: W - pad.r, y1: Y(s.ref), y2: Y(s.ref), stroke: "var(--note)", "stroke-width": 1.5 }),
      sv("text", { x: W - pad.r + 6, y: Y(s.ref) + 4, class: "sp-lab" }, s.refLabel));
  }
  svg.append(sv("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(""), fill: "none", stroke: "var(--accent)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    sv("line", { x1: X(ei), x2: X(ei), y1: pad.t - 6, y2: H - pad.b, stroke: "var(--axis)", "stroke-width": 1 }),
    sv("circle", { cx: X(ei), cy: Y(pts[ei][1]), r: 4.5, fill: "var(--accent)", stroke: "var(--surface)", "stroke-width": 2 }),
    sv("text", { x: X(ei), y: H - 3, class: "sp-lab", "text-anchor": ei > pts.length * 0.8 ? "end" : "middle" }, "call"));
  const li = pts.length - 1, ly = Y(pts[li][1]);
  if (s.ref == null || Math.abs(ly - Y(s.ref)) > 11) svg.append(sv("text", { x: W - pad.r + 6, y: ly + 4, class: "sp-val" }, s.fmt(pts[li][1])));
  const dot = sv("circle", { r: 4, fill: "var(--ink)", stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" });
  svg.append(dot);
  svg.addEventListener("mousemove", e => {
    const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width;
    const i = Math.max(0, Math.min(li, Math.round((x - pad.l) / (W - pad.l - pad.r) * li)));
    dot.setAttribute("cx", X(i)); dot.setAttribute("cy", Y(pts[i][1])); dot.setAttribute("visibility", "visible");
    tip.replaceChildren(h("b", null, s.fmt(pts[i][1])), fmtDate(pts[i][0]) + (i === ei ? " · the call" : ""));
    tip.hidden = false; tip.style.left = Math.min(e.clientX + 12, innerWidth - 150) + "px"; tip.style.top = (e.clientY - 44) + "px";
  });
  svg.addEventListener("mouseleave", () => { dot.setAttribute("visibility", "hidden"); hideTip(); });
  return svg;
}
// A day as "Dec 6", in the site's home zone when the record carries a time.
function fmtDay(s) {
  if (!s) return "";
  const o = { month: "short", day: "numeric" };
  if (s.length <= 10) return new Date(s + "T12:00:00").toLocaleDateString(undefined, o);
  let d = new Date(s);
  if (ZONE.name) o.timeZone = ZONE.name; else { d = new Date(d.getTime() + ZONE.shift * 6e4); o.timeZone = "UTC"; }
  return d.toLocaleDateString(undefined, o);
}
// The foot of an open call on the brief: when the call was opened and where it stands for us since then, in words.
// "Up" is always in our favour, whichever side was taken: the score is counted on the side of the call.
function sinceLine(c) {
  const up = c.score > 0, flat = c.score === 0, v = Math.abs(c.kind === "contract" ? c.pts : c.score).toFixed(1);
  return h("span.since", null, `Opened ${fmtDay(c.opened_at || c.opened)} · `,
    h("span.score", null, flat ? "even" : [h("i." + (up ? "up" : "down"), null, up ? "▲" : "▼"), `${up ? "up" : "down"} ${v}${c.kind === "contract" ? " pts" : "%"}`],
      c.kind === "security" && c.bench ? ` vs ${c.bench}` : ""));
}
function scoreText(c) {
  const up = c.score > 0, flat = c.score === 0;
  return h("span.score", null, flat ? null : h("i." + (up ? "up" : "down"), null, up ? "▲" : "▼"),
    c.kind === "contract" ? signed(c.pts, " pts") : signed(c.score, "%"), c.kind === "security" && c.bench ? ` vs ${c.bench}` : "");
}
function callCard(c) {
  const u = safeUrl(c.url), open = c.status === "open", con = c.kind === "contract";
  const row = (lab, body) => body ? h("div.cr", null, h("span.lab", null, lab), h("div", null, body)) : null;
  const nums = con
    ? [h("div.num", null, h("b", null, pctText(c.yes_now)), h("span", null, "market")), h("div.num", null, h("b", null, pctText(c.fair)), h("span", null, "ours")),
       h("div.num", null, h("b", null, signed((c.fair - c.yes_now) * 100, " pts", 0)), h("span", null, "gap now"))]
    : [h("div.num", null, h("b", null, signed((c.mark / c.entry - 1) * 100, "%")), h("span", null, `${c.instrument} since call`)),
       c.bench ? h("div.num", null, h("b", null, signed(c.bench_ret || 0, "%")), h("span", null, c.bench)) : null,
       h("div.num", null, h("b", null, `${c.view === "underpriced" ? "+" : "−"}${Math.round(c.expect_pct)}%`), h("span", null, `expected${c.bench ? " vs " + c.bench : ""}`))];
  const TIER = { fast: "Pays off within a week", near: "Pays off within a month", slow: "Slow" };
  const pay = open && c.payoff_by ? h("div.pay." + c.tier, null,
    h("span.tier", null, TIER[c.tier] || ""),
    h("span", null, h("b", null, `${fmtDate(c.payoff_by)}`), ` · ${plural(c.days_left, "day")} left`),
    h("span", null, "if right ", h("b", null, signed(c.if_right, "%", 0)), " on the stake"),
    h("span", null, h("b", null, signed(c.per_day, "%", c.per_day < 1 ? 2 : 1)), " a day"),
    h("span", null, c.capped ? "loss capped at the stake" : "loss not capped")) : null;
  return h("article.card.call" + (open && c.tier === "fast" ? ".fastcall" : ""), { id: "call-" + c.id },
    h("div.chead", null, h("span.view." + c.view, null, h("i", null, c.view === "underpriced" ? "▲" : "▼"), `Seems ${c.view}`),
      h("span", null, `${c.id} · ${c.conviction} conviction`)),
    h("h3", null, c.title),
    callAt(c) === (c.opened_at || c.opened) ? stampLine(`Opened ${fmtAt(callAt(c))}`)
      : stampLine(`${open ? "Updated" : "Closed"} ${fmtAt(callAt(c))}`, `opened ${fmtAt(c.opened_at || c.opened)}`),
    h("p.inst", null, u ? h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, con ? c.name : `${c.instrument} · ${c.name}`) : c.name,
      con ? ` · ${c.venue}${c.closes ? ", closes " + fmtDate(c.closes) : ""}` : "",
      (c.news || []).some(n => n.effect === "undermines") ? h("span.flag", null, " · news against this call, see below") : null),
    pay,
    h("div.cmain", null, h("div.cfig", null,
      h("div.nums", null, nums),
        h("p.since", null, open ? "Since the call: " : "Final: ", scoreText(c), con ? ` (${signed(c.ret, "%", 0)} on the stake) on the ${c.side} side, entered at ${pctText(c.entry)}` : `, from ${c.entry.toPrecision(5)}`,
          open ? "" : ` · ${plural(c.days_held || 1, "day")} in play`),
      h("div.chart", null, spark(c), h("p.cap", null, con ? "Yes price. Dot marks the call; violet line is our fair value." : `${c.instrument}${c.bench ? " against " + c.bench : ""}, 100 at the call; violet line is the expected move.`))),
    h("div.cwhy", null,
    why(c.belief, "What we think"),
    row("In light of", (c.in_light_of || []).length ? h("ul", null, c.in_light_of.map(x => h("li", null, rich(x)))) : null),
    row("How it reaches the price", rich(c.mechanism)),
    row("What closes the gap", rich(c.catalyst)),
    row("The market's side", rich(c.market_view)),
    row("How the view is expressed", rich(c.expression)),
    row("Wrong if", rich(c.wrong_if)),
    !open ? row("Why it closed", rich(c.close_reason || "")) : null)),
    h("details.more", null, h("summary", null, "Outside factors, contract rules and history"),
      row("Could swamp it", rich(c.external)), con && c.rules ? row("Resolves", c.rules) : null,
      (c.news || []).length ? row("News since", h("ul", null, c.news.slice(-8).reverse().map(n => { const u2 = safeUrl(n.url); return h("li", null, `${fmtDate(n.date)}, ${n.effect}: `, u2 ? h("a", { href: u2, target: "_blank", rel: "noopener noreferrer" }, n.title) : n.title); }))) : null,
      row("History", h("ul", null, (c.log || []).map(l => h("li", null, `${fmtAt(l.at || l.date)}: `, rich(l.note)))))),
    h("div.chips", null, (c.nodes || []).map(nodeBtn)));
}
function scoreboard() {
  const st = D.book.stats, bt = st.by_tier || {}, t = (lab, val, sub) => h("div.stat", null, h("div.lab", null, lab), h("div.val", null, val), sub ? h("div.sub", null, sub) : null);
  const n = k => (bt[k] || {}).open || 0;
  return h("div.stats", null,
    t("Open calls", st.open, st.open ? `${n("fast")} within a week, ${n("near")} within a month, ${n("slow")} later` : "none open"),
    t("Next payoff", st.next_payoff ? fmtDate(st.next_payoff).replace(/,? \d{4}$/, "") : "—", st.next_payoff ? "soonest date a call is decided" : ""),
    t("Moving our way", st.open ? `${st.our_way} of ${st.open}` : "—", "a new call starts behind by the spread"),
    t("Decided", st.closed, st.closed ? `${st.wins} ahead; ${st.avg_days_closed} ${st.avg_days_closed === 1 ? "day" : "days"} in play; ${signed(st.avg_ret_closed, "%")} on the stake` + (st.settled ? `; beat the market on ${st.beat_market} of ${st.settled}` : "") : "none yet"),
    t("Per day in play", st.ret_per_call_day == null ? "—" : signed(st.ret_per_call_day, "%", 2), `on the stake, over ${plural(st.call_days || 0, "call-day")}`));
}
function meter(level) {
  return h("span.meter", { role: "img", "aria-label": `Level ${level} of 5: ${D.levels[level]}` },
    [1, 2, 3, 4, 5].map(i => h("i" + (i <= level ? ".on" : ""))));
}
function nodeBtn(id) {
  const n = BY[id];
  return n ? h("button.nodebtn", { type: "button", on: { click: () => openNode(id) } }, n.name) : h("span.nodebtn", null, id);
}
function kindTag(kind, extra) {
  return h("span.kind." + kind, null, h("i"), kind, extra ? h("span.hz", null, extra) : null);
}
function sources(items) {
  if (!items || !items.length) return null;
  return h("div.src", null, h("ul", null, items.map(it => {
    const u = safeUrl(it.url);
    return h("li", null, u ? h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, it.title) : it.title, ` (${it.source})`);
  })));
}
function recentMove(n, days = 14) {
  const cut = Date.now() - days * 864e5;
  return (n.evidence || []).find(e => e.from !== e.to && new Date(e.date + "T12:00:00").getTime() >= cut) || null;
}

// Two columns of even height: sections are dealt, in reading order, to whichever column is shorter.
function twoCols(sections) {
  const all = sections.flat(Infinity).filter(Boolean);
  all.forEach((el, i) => { el.dataset.o = i; });
  return h("div.cols.bal", null, h("div", null, all), h("div"));
}
function balanceCols(root = document) {
  const wide = matchMedia("(min-width: 900px)").matches;
  root.querySelectorAll(".cols.bal").forEach(c => {
    const [L, R] = c.children;
    const all = [...L.children, ...R.children].sort((x, y) => x.dataset.o - y.dataset.o);
    R.replaceChildren(); L.replaceChildren(...all);
    if (!wide || all.length < 2) return;
    // Both columns are the same width, so each section's height is known once it sits in one of them.
    // Try every split that keeps the first section on the left and pick the most even one.
    const hgt = all.map(el => el.offsetHeight + 36);
    const total = hgt.reduce((x, y) => x + y, 0);
    let best = 0, bestGap = Infinity;
    for (let mask = 0; mask < (1 << all.length); mask += 2) {    // bit i set: section i goes right; bit 0 stays clear
      let right = 0;
      for (let i = 1; i < all.length; i++) if (mask & (1 << i)) right += hgt[i];
      const gap = Math.abs(total - 2 * right);
      if (gap < bestGap) { bestGap = gap; best = mask; }
    }
    all.forEach((el, i) => { if (best & (1 << i)) R.append(el); });
  });
}

// ---------- Listen: the spoken brief. One audio element for the whole page, in the header and outside the redrawn
// area, so playback carries on when the data refreshes or the reader changes tab. A posting shows a Listen control
// only once its episode exists; "Play the latest" always means the newest posting that has one.
const audio = $("#audio"), player = $("#player"), latestBtn = $("#latest"), feedLink = $("#feedlink");
let PLAYING = null;
const lenText = s => { s = Math.round(s || 0); return s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`; };
function icon(paused) {
  return sv("svg", { viewBox: "0 0 12 12", class: "ic", "aria-hidden": "true" },
    paused ? sv("path", { d: "M3 1.5v9l7.5-4.5z" }) : sv("path", { d: "M2.5 1.5h2.6v9H2.5zM6.9 1.5h2.6v9H6.9z" }));
}
const epName = d => (d.kind === "pulse" ? "The pulse" : d.kind === "weekly" ? "The week in review" : "Daily brief") + " · " + fmtAt(d.at || d.date);
const fillIn = d => (d.audio_info || {}).voice === "kokoro";
function listen(d) {
  if (PLAYING && PLAYING.id === d.id && audio.getAttribute("src")) { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); return; }
  PLAYING = d;
  audio.src = d.audio;
  $(".what", player).textContent = epName(d) + (fillIn(d) ? " · read by Kokoro, filling in for Qwen" : "");
  player.hidden = false;
  if ("mediaSession" in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: epName(d), artist: "Explosion Machine", album: "Intelligence news, for you, by us" });
  audio.play().catch(() => {});
  syncListen();
}
function syncListen() {
  document.querySelectorAll("[data-ep]").forEach(b => {
    const on = !!PLAYING && PLAYING.id === b.dataset.ep && !audio.paused;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    const ic = b.querySelector(".ic"); if (ic) ic.replaceWith(icon(!on));
  });
}
for (const ev of ["play", "pause", "ended", "emptied"]) audio.addEventListener(ev, syncListen);
// What gets listened to, for Google Analytics (the tag is in index.html; without it these do nothing): one event when
// an episode really starts playing, one when it is heard to the end, one when the podcast feed link is followed.
function track(name, params) { try { if (window.gtag) window.gtag("event", name, params || {}); } catch (e) { /* never break the page */ } }
const HEARD = new Set();
audio.addEventListener("playing", () => { if (PLAYING && !HEARD.has(PLAYING.id)) { HEARD.add(PLAYING.id); track("episode_play", { episode: PLAYING.id, episode_kind: PLAYING.kind || "daily" }); } });
audio.addEventListener("ended", () => { if (PLAYING) track("episode_complete", { episode: PLAYING.id, episode_kind: PLAYING.kind || "daily" }); });
if (feedLink) feedLink.addEventListener("click", () => track("podcast_feed_click"));
$(".px", player).addEventListener("click", () => { audio.pause(); audio.removeAttribute("src"); audio.load(); PLAYING = null; player.hidden = true; syncListen(); });
function listenBtn(d) {
  if (!d.audio) return null;
  const s = (d.audio_info || {}).seconds;
  return h("button.listen", { type: "button", "data-ep": d.id, "aria-pressed": "false", on: { click: () => listen(d) },
    title: fillIn(d) ? "Read by Kokoro, filling in for Qwen" : null },
    icon(true), d.kind === "pulse" ? "Listen to the pulse" : d.kind === "weekly" ? "Listen to the week in review" : "Listen", s ? h("span.len", null, " · " + lenText(s)) : null,
    fillIn(d) ? h("span.len", null, " · Kokoro") : null);
}
function setLatest() {
  const d = (D.digests || []).find(x => x.audio);
  latestBtn.hidden = !d;
  if (feedLink) feedLink.hidden = !d;   // the podcast feed is offered once there is something in it
  if (!d) return;
  latestBtn.dataset.ep = d.id;
  latestBtn.onclick = () => listen(d);
  latestBtn.setAttribute("aria-label", `Play the latest audio brief: ${epName(d)}`);
  const s = (d.audio_info || {}).seconds;
  latestBtn.replaceChildren(icon(true), h("span", null, "Play the latest"), s ? h("span.len", null, " · " + lenText(s)) : null);
  syncListen();
}

// ---------- Brief
let BRIEFS = 1, BRIEF_IO = null, KEEPING = false;
function briefBody(d) {
  const a = d.analysis, items = d.items || {};
  const st = d.stats || {};
  const runBits = [];
  if (st.fetch) runBits.push(`${num(st.fetch.new)} new items`);
  if (st.read) runBits.push(`${num(st.read.read)} scored by the filter model`);
  if (st.analyst) runBits.push(`analysis ${Math.round(st.analyst.seconds / 60) || 1} min`);
  if (st.review) runBits.push(`adversarial review ${Math.round(st.review.seconds / 60) || 1} min`);
  if (st.strategy) runBits.push(`strategist ${Math.round(st.strategy.seconds / 60) || 1} min`);
  if (st.audited) runBits.push(`${plural(st.audited.length, "node")} audited`);
  if (st.skimmed) runBits.push(`${st.skimmed} dropped titles skimmed, ${st.rescued || 0} rescued`);

  const lede = h("section.lede.hero", null, h("div", null,
    h("div.meta", null, h("span.badge." + a.verdict, null, VERDICT[a.verdict] || a.verdict),
      h("span", null, (d.kind === "weekly" ? "Weekly review · " : d.kind === "audit" ? "Map audit · " : d.kind === "pulse" ? "Intraday update · " : "Daily brief · ") + fmtAt(d.at || d.date)),
      listenBtn(d)),
    h("h1", null, a.headline), h("p.sum", null, rich(a.summary))),
    h("aside", null, why(a.so_what),
      runBits.length ? h("p.run", null, runBits.join(" · ")) : null,
      null));

  const lvChanged = u => { const n = BY[u.node], ev = n && (n.evidence || []).find(e => e.date === d.date && e.note === u.note); return ev && ev.from !== ev.to ? 0 : 1; };
  const nodeCard = u => {
    const n = BY[u.node], ev = n && (n.evidence || []).find(e => e.date === d.date && e.note === u.note);
    const from = ev ? ev.from : u.level, to = ev ? ev.to : u.level;
    return h("div.card.moved.stack", null,
      h("div.title", null, n ? h("button.linkbtn", { type: "button", on: { click: () => openNode(u.node) } }, n.name) : h("b", null, u.node),
        h("span.shift", null, meter(to), " ",
          from !== to ? [h("strong", null, `${D.levels[from]} → ${D.levels[to]}`)] : `${D.levels[to]}, level unchanged`)),
      h("p.note", null, rich(u.note)),
      why(u.so_what),
      sources((u.items || []).map(i => items[i]).filter(Boolean)));
  };
  const ups = a.node_updates || [];
  const moved = ups.filter(u => lvChanged(u) === 0).map(nodeCard);
  const statusOnly = ups.filter(u => lvChanged(u) === 1);

  const chains = (a.chains || []).map(c => h("div.card.chain", null, kindTag(c.kind), h("h3", null, c.title),
    h("ol.hops", null, (c.hops || []).map((hp, i) => h("li", null,
      h("div.pair", null, (BY[hp.from] || {}).name || hp.from, " → ", (BY[hp.to] || {}).name || hp.to,
        h("span.order", null, ["first", "second", "third", "fourth", "fifth"][i] + " order")),
      h("p", null, rich(hp.mechanism)),
      h("p.sign", null, "Sign: ", hp.indicator, hp.by ? ` (${hp.by})` : "")))),
    why(c.so_what, "So what")));

  const signals = (a.signals || []).map(s => h("div.card.signal", null, kindTag(s.kind, s.horizon),
    h("p", null, rich(s.text)), h("div.chips", null, (s.nodes || []).map(nodeBtn))));

  // open calls already sit in the strip under the headline; this lists the ones that closed that day
  const dayCalls = ((D.book || {}).calls || []).filter(c => c.status !== "open" && c.closed === d.date).map(c => h("div.card", null,
    h("div.chead", null, h("span.view." + c.view, null, h("i", null, c.view === "underpriced" ? "▲" : "▼"), `Seems ${c.view}`), h("span", null, c.kind === "contract" ? c.venue : c.instrument)),
    h("p", { style: "font-size:15px;margin-top:4px" }, h("a.inl", { href: "#calls", on: { click: e => { e.preventDefault(); goCall(c.id); } } }, c.title)),
    h("p.sub", { style: "font-size:13px;color:var(--ink2);margin-top:4px" }, c.kind === "contract" ? `Market ${pctText(c.market_at_call)} at the call, ours ${pctText(c.fair)}. ` : `Expected ${c.view === "underpriced" ? "+" : "−"}${Math.round(c.expect_pct)}%${c.bench ? " vs " + c.bench : ""}. `, "Since: ", scoreText(c))));

  const notable = (a.notable || []).map(n => {
    const it = items[n.item]; if (!it) return null;
    const u = safeUrl(it.url);
    return h("li", null, u ? h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, it.title) : it.title, h("span.mech.whyline", null, rich(n.why)));
  }).filter(Boolean);

  const sec = (title, kids, empty) => h("section", null, h("h2.h", null, title),
    kids.length ? h("div.stack", null, kids) : h("p.empty", null, empty));

  const events = (a.events || []).map(e => h("div.card", null, h("p", { style: "font-size:16px;font-weight:600" }, e.title),
    h("p", { style: "font-size:15px;margin-top:4px" }, rich(e.what_changed)),
    (e.near_term || []).length ? h("div.why", null, h("span.lab", null, "Should show up within 30 days"), h("ul", { style: "margin:2px 0 0;padding-left:18px" }, e.near_term.map(x => h("li", null, rich(x))))) : null,
    h("div.chips", null, (e.nodes || []).map(nodeBtn))));

  const whatMoved = h("section", null, h("h2.h", null, "What moved"),
    moved.length ? h("div.stack", null, moved) : h("p.empty", null, "No node changed level. That is the usual result."),
    statusOnly.length ? h("details.fold", null, h("summary", null, `${plural(statusOnly.length, "node")} with new evidence but no change of level`),
      h("div.stack", { style: "margin-top:12px" }, statusOnly.map(nodeCard))) : null);
  return [lede, twoCols([
    events.length ? sec("Fresh events and what follows soon", events) : null,
    sec("Signals", signals, "Nothing to act on today."),
    whatMoved,
    dayCalls.length ? sec("Calls closed that day", dayCalls) : null,
    chains.length ? sec("Chains", chains) : null,
    notable.length ? h("section", null, h("h2.h", null, "Also noted"), h("div.card.src.noted", null, h("ul", { style: "padding-left:18px;margin:0" }, notable))) : null])];
}
function viewBrief() {
  const d = D.digests[0];
  if (!d) return [h("section.lede", null, h("h1", null, "No runs yet"), h("p.sum", null, "The first brief appears here after the first run."))];
  const out = briefBody(d);
  const open = ((D.book || {}).calls || []).filter(c => c.status === "open");
  if (open.length) out.splice(1, 0, h("section.strip", null, h("h2.h", null, "Open calls"),
    h("div.striprow", null, open.map(c => h("a.stripcard", { href: "#calls", on: { click: e => { e.preventDefault(); goCall(c.id); } } },
      h("span.view." + c.view, null, h("i", null, c.view === "underpriced" ? "▲" : "▼"), c.view), h("span.st", null, c.title), sinceLine(c))))));
  // Earlier briefs follow, newest first, each drawn only when the reader reaches the end of the one before it.
  // A redraw while the page is open (new data) keeps as many as were already on screen.
  const older = h("div"), end = h("div.briefend");
  let next = 1;
  const add = () => {
    const x = D.digests[next]; if (!x) return false;
    const art = h("article.older", null, briefBody(x));
    older.append(art); next++; BRIEFS = next;
    if (art.isConnected) balanceCols(art);
    return true;
  };
  for (let n = KEEPING ? BRIEFS : 1; next < n && add(););
  BRIEFS = next;
  const done = () => { end.textContent = D.digests.length > 1 ? "That is every brief so far." : ""; };
  if (!D.digests[next]) done();
  else if ("IntersectionObserver" in window) {
    BRIEF_IO = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return;
      if (!add() || !D.digests[next]) { BRIEF_IO.disconnect(); done(); return; }
      BRIEF_IO.unobserve(end); requestAnimationFrame(() => BRIEF_IO && BRIEF_IO.observe(end));   // still in view after a short brief: look again
    }, { rootMargin: "0px 0px 240px 0px" });
    requestAnimationFrame(() => BRIEF_IO && BRIEF_IO.observe(end));
  } else { while (add()); done(); }
  out.push(older, end);
  return out;
}

// ---------- Calls
function viewDash() {
  const B = D.book || { calls: [] }, st = B.stance, open = (B.calls || []).filter(c => c.status === "open");
  const movedNodes = D.nodes.map(n => [n, recentMove(n)]).filter(x => x[1]);
  const SIG = { none: "No significant move for prices", low: "Low significance for prices", medium: "Medium significance for prices", high: "High significance for prices" };
  const head = h("section.lede.hero", null, h("div", null,
    h("div.meta", null, st ? h("span.badge." + (st.significance === "high" ? "major" : st.significance === "medium" ? "notable" : "x"), null, SIG[st.significance] || st.significance) : null,
      h("span", null, st ? "Strategist reviewed " + fmtAt(st.at || st.date) : "No strategist run yet")),
    h("h1", { style: "font-size:clamp(22px,3.6vw,30px)" }, "Where prices disagree with the map"),
    h("p.sum", null, "Each call names something priced today that looks wrong in light of the map, and says when it should pay off. Calls that are decided soonest come first: a small gap that closes in days and can be used again is worth more than a large one that takes years. The price is recorded when the call is made and marked on every run."),
    scoreboard()),
    h("aside", null, st ? h("div.why", null, h("span.lab", null, "What the map implies for markets now"), rich(st.text)) : null));
  const tierOf = k => [...open].filter(c => c.tier === k).sort((a, b) => b.per_day - a.per_day).map(callCard);
  const fast = tierOf("fast"), nearC = tierOf("near"), slow = tierOf("slow");
  const an = ((B.scan || {}).anomalies || []).filter(x => x.relevant !== false);
  const KINDS = { ladder: "later deadline cheaper than an earlier one", threshold: "higher bar priced above a lower one", venue: "same question, two prices", subset: "narrower question priced above a broader one" };
  const scan = an.length ? h("div.card.scroll", { style: "padding:4px 6px" }, h("table.tbl", null,
    h("thead", null, h("tr", null, h("th", null, "Contradiction"), h("th", null, "Where"), h("th.num", null, "Gap"), h("th.num", null, "Closes in"))),
    h("tbody", null, an.map(x => { const u = safeUrl(x.url); return h("tr", null,
      h("td", null, u ? h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, x.event) : x.event, h("span.mech", null, x.text)),
      h("td", null, x.venue === "both" ? "Polymarket and Kalshi" : x.venue, h("span.mech", null, KINDS[x.kind] || x.kind)),
      h("td.num", null, `${x.gap} pts`), h("td.num", null, plural(x.days, "day"))); })))) : null;
  const ctx = (B.context || []).map(x => h("div.card.ctx", null, h("span.tagm", null, x.direction), h("p", null, h("b", null, x.factor)), h("p.sub", null, rich(x.effect))));
  const acts = (B.actions || []).map(x => h("div.card", null, h("p", { style: "font-size:15px" }, rich(x.text)), h("div.chips", null, (x.nodes || []).map(nodeBtn))));
  const moves = movedNodes.map(([n, mv]) => h("div.card.stack", null,
    h("div.title", { style: "display:flex;flex-wrap:wrap;gap:8px;align-items:baseline" }, h("button.linkbtn", { type: "button", on: { click: () => openNode(n.id) } }, n.name),
      h("span.shift", null, meter(mv.to), " ", h("strong", null, `${D.levels[mv.from]} → ${D.levels[mv.to]}`))),
    stampLine("Updated " + fmtAt(mv.at || mv.date)),
    why(mv.so_what),
    (OUT[n.id] || []).length ? h("div.chips", null, h("span.seed", null, "Leads to"), OUT[n.id].slice(0, 4).map(e => nodeBtn(e.to))) : null));
  const sec = (title, kids, empty, at) => h("section", null, h("h2.h", null, title), at ? stampLine("Updated " + fmtAt(at)) : null,
    kids.length ? h("div.stack", null, kids) : h("p.empty", null, empty));
  const stAt = st && (st.at || st.date);
  return [head,
    open.length ? null : h("section", null, h("h2.h", null, "Open calls"), h("p.empty", null, "No open calls. Most days most prices are roughly right; a call is opened only when the map gives a reason the market may not have.")),
    open.length ? h("section", null, h("h2.h.hot", null, "Decided within a week: the most actionable"), fast.length ? h("div.stack", null, fast) : h("p.empty", null, "Nothing open pays off within a week right now.")) : null,
    nearC.length ? sec("Decided within a month", nearC) : null,
    slow.length ? sec("Slower calls", slow) : null,
    h("p.disc", null, "Calls are generated by AI models from the map and public prices and are scored on paper, one unit per call, with no position sizes. They are views to test against your own judgment, not investment advice, and no person has checked them."),
    twoCols([sec("News cycle and outside factors", ctx, "Nothing noted.", stAt),
      sec("What moved across the network", moves, "No node has changed level in the last 14 days."),
      acts.length ? sec("Worth doing that is not a trade", acts, "", stAt) : null]),
    B.scan ? h("section.apart", null, h("h2.title", null, "Prices that contradict each other"), stampLine("Last scan " + fmtAt(B.scan.at || B.scan.date)),
      h("p.lead", null, "Checked on every scan. A gap counts only if it is still there after both bid-ask spreads, and contracts on different venues are compared only after their rules have been read and found to ask the same question, or one a narrower version of the other. A contradiction is a lead, not a call."),
      scan || h("p.empty", null, "None on the last scan. Most scans find none: a gap that survives both spreads rarely lasts.")) : null];
}

// ---------- Map
function viewMap() {
  const head = h("div.maphead", null, h("p", null,
    "Each box is a capability, bottleneck or condition. ",
    h("span.as-grid", null, "Rows are fields; columns say how real it is today, from open problem on the left to ubiquitous on the right. Select a box to see what it unlocks."),
    h("span.as-list", null, "They are listed by field. The meter on each box shows how real it is today, from open problem (empty) to ubiquitous (full). Tap a box to see what it unlocks.")),
    h("span.stamp", null, `${D.stats.audited} of ${D.stats.nodes} audited against sources · last change ${fmtAt(latest(...D.nodes.map(n => n.updated_at || n.updated)))}`));
  const legend = h("div.legend", null,
    h("span.as-list", null, meter(3), "how real it is today"),
    h("span", null, h("i.lg-bar"), "leverage: unrealized impact downstream"),
    h("span", null, h("i.lg-moved"), "moved a level in the last 14 days"),
    h("span", null, h("i.chip", { style: "all:unset" }, h("i.risk", { style: "display:inline-block;width:7px;height:7px;background:var(--ink2);transform:rotate(45deg)" })), "a risk, not a benefit"),
    h("span.wide", null, svgLine(false, "var(--accent)"), "unlocks or accelerates"),
    h("span.wide", null, svgLine(true, "var(--accent)"), "threatens"));
  const grid = h("div.grid", { id: "grid" });
  grid.append(h("div.col"));
  D.levels.forEach((l, i) => grid.append(h("div.col", null, h("b", null, l), "level " + i)));
  for (const dom of D.domains) {
    grid.append(h("div.lane", null, D.domain_names[dom]));
    for (let lv = 0; lv <= 5; lv++) {
      const cell = h("div.cell");
      D.nodes.filter(n => n.domain === dom && n.level === lv).sort((a, b) => b.leverage - a.leverage).forEach(n => {
        const mv = recentMove(n);
        cell.append(h("button.chip" + (mv ? ".moved" : ""), {
          type: "button", "data-id": n.id,
          on: { click: () => openNode(n.id), mouseenter: e => { focusNode(n.id); showTip(e, n); }, mouseleave: () => { focusNode(null); hideTip(); },
                focus: () => focusNode(n.id), blur: () => focusNode(null) } },
          h("span.nm", null, n.valence === "risk" ? h("i.risk", { title: "risk" }) : null, n.name),
          h("span.m-meter", null, meter(n.level)),
          mv ? h("span.delta", null, `${mv.to > mv.from ? "▲" : "▼"} from ${D.levels[mv.from].toLowerCase()}`) : null,
          h("i.lev", { style: `width:${Math.max(3, n.leverage)}%` })));
      });
      grid.append(cell);
    }
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = "wires";
  grid.append(svg);
  requestAnimationFrame(() => drawWires(null));
  return [head, legend, grid];
}
function svgLine(dashed, color) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("width", "26"); s.setAttribute("height", "8");
  const l = document.createElementNS(s.namespaceURI, "line");
  l.setAttribute("x1", "1"); l.setAttribute("x2", "25"); l.setAttribute("y1", "4"); l.setAttribute("y2", "4");
  l.setAttribute("stroke", color); l.setAttribute("stroke-width", "2");
  if (dashed) l.setAttribute("stroke-dasharray", "4 3");
  s.append(l);
  return s;
}
function rectEdge(r, tx, ty) {   // point where the ray from r's center toward (tx,ty) leaves r
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(dx ? (r.w / 2 + 3) / Math.abs(dx) : Infinity, dy ? (r.h / 2 + 3) / Math.abs(dy) : Infinity);
  return [cx + dx * s, cy + dy * s];
}
let FOCUS = null;
function focusNode(id) { FOCUS = id; drawWires(id); }
function drawWires(id) {
  const grid = $("#grid"), svg = $("#wires");
  if (!grid || !svg || getComputedStyle(svg).display === "none") return;
  const g0 = grid.getBoundingClientRect();
  const R = {};
  grid.querySelectorAll(".chip").forEach(c => { const b = c.getBoundingClientRect(); R[c.dataset.id] = { x: b.left - g0.left, y: b.top - g0.top, w: b.width, h: b.height }; });
  const NS = svg.namespaceURI;
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${g0.width} ${g0.height}`);
  const defs = document.createElementNS(NS, "defs");
  for (const [mid, col] of [["ah", "var(--accent)"], ["ah2", "var(--ink2)"]]) {
    const m = document.createElementNS(NS, "marker");
    m.setAttribute("id", mid); m.setAttribute("viewBox", "0 0 8 8"); m.setAttribute("refX", "7"); m.setAttribute("refY", "4");
    m.setAttribute("markerWidth", "7"); m.setAttribute("markerHeight", "7"); m.setAttribute("orient", "auto");
    const p = document.createElementNS(NS, "path"); p.setAttribute("d", "M0,0 L8,4 L0,8 z"); p.setAttribute("fill", col);
    m.append(p); defs.append(m);
  }
  svg.append(defs);
  const hot = new Set(id ? [id] : []);
  for (const e of D.edges) {
    const a = R[e.from], b = R[e.to]; if (!a || !b) continue;
    const isOut = id && e.from === id, isIn = id && e.to === id;
    if (id && !isOut && !isIn) continue;
    if (isOut) hot.add(e.to); if (isIn) hot.add(e.from);
    const [x1, y1] = rectEdge(a, b.x + b.w / 2, b.y + b.h / 2), [x2, y2] = rectEdge(b, a.x + a.w / 2, a.y + a.h / 2);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", `M${x1},${y1} Q${mx - dy * 0.12},${my + dx * 0.12} ${x2},${y2}`);
    p.setAttribute("fill", "none");
    if (!id) { p.setAttribute("stroke", "var(--axis)"); p.setAttribute("stroke-width", "1"); p.setAttribute("opacity", ".45"); }
    else {
      p.setAttribute("stroke", isOut ? "var(--accent)" : "var(--ink2)");
      p.setAttribute("stroke-width", String(1 + e.strength * 0.5));
      p.setAttribute("marker-end", `url(#${isOut ? "ah" : "ah2"})`);
    }
    if (e.type === "threatens") p.setAttribute("stroke-dasharray", "5 4");
    svg.append(p);
  }
  grid.classList.toggle("focus", !!id);
  grid.querySelectorAll(".chip").forEach(c => c.classList.toggle("hot", hot.has(c.dataset.id)));
}
function showTip(e, n) {
  if (matchMedia("(hover: none)").matches) return;
  tip.replaceChildren(h("b", null, n.name), `${D.levels[n.level]} · impact ${n.impact}/5 · leverage ${n.leverage}`, h("br"), n.status,
    h("br"), `Updated ${fmtAt(n.updated_at || n.updated)}`,
    h("br"), `Unlocks ${(OUT[n.id] || []).length}, depends on ${(IN[n.id] || []).length}. Blue arrows lead out, grey lead in.`);
  tip.hidden = false;
  const r = e.currentTarget.getBoundingClientRect(), t = tip.getBoundingClientRect();
  let x = r.left + r.width / 2 - t.width / 2, y = r.bottom + 8;
  x = Math.max(8, Math.min(x, innerWidth - t.width - 8));
  if (y + t.height > innerHeight - 8) y = r.top - t.height - 8;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
function hideTip() { tip.hidden = true; }

// ---------- Watch
function viewWatch() {
  const rows = [...D.nodes].sort((a, b) => b.watch_score - a.watch_score).slice(0, 20);
  return [h("div.maphead", null, h("p", null,
    "Where to look first. Watch score is leverage (how much high-impact, unrealized capability sits downstream) scaled by how far the node itself still has to go. A move here travels furthest.")),
  h("div.card.scroll", { style: "padding:4px 6px" }, h("table.tbl", null,
    h("thead", null, h("tr", null, h("th"), h("th", null, "Node"), h("th.hide-s", null, "Field"), h("th.hide-s", null, "Today"), h("th", null, "Watch score"), h("th.hide-s", null, "Tripwires"))),
    h("tbody", null, rows.map((n, i) => h("tr", null,
      h("td.rank.num", null, i + 1),
      h("td", null, h("button.linkbtn", { type: "button", on: { click: () => openNode(n.id) } }, n.name),
        h("div.show-s.seed", null, meter(n.level), " ", D.levels[n.level]),
        stampLine("Updated " + fmtAt(n.updated_at || n.updated))),
      h("td.hide-s", null, D.domain_names[n.domain]),
      h("td.hide-s", { style: "white-space:nowrap" }, meter(n.level), h("div.seed", null, D.levels[n.level])),
      h("td.barcell", null, h("div.hbar", null, h("i", { style: `width:${n.watch_score}%` }), h("span", null, n.watch_score))),
      h("td.hide-s", null, h("ul.trip", null, (n.watch || []).slice(0, 2).map(w => h("li", null, w)))))))))];
}

// ---------- Ledger
function curveChart(pts, unit, label) {
  if (pts.length < 2) return null;
  // Its own full-width row. Drawn at the row's real width, so the type stays the same size on a phone and on a wide screen.
  const card = h("div.card", null, h("div.lab2", null, label));
  let svg = null, drawn = 0;
  const draw = width => {
    const W = Math.max(260, Math.round(width)), H = W < 600 ? 170 : 240, pad = { l: 48, r: 16, t: 14, b: 26 };
    const vals = pts.map(p => p[1]).concat([0]); let lo = Math.min(...vals), hi = Math.max(...vals); const m = (hi - lo || 1) * 0.15; lo -= m; hi += m;
    const X = i => pad.l + (W - pad.l - pad.r) * i / (pts.length - 1), Y = v => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
    const s = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "curve", role: "img", "aria-label": label });
    for (const v of [lo + m, 0, hi - m]) s.append(sv("line", { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? "var(--axis)" : "var(--hair)", "stroke-width": 1 }),
      sv("text", { x: pad.l - 6, y: Y(v) + 4, class: "sp-lab", "text-anchor": "end" }, signed(v, unit, 0)));
    s.append(sv("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(""), fill: "none", stroke: "var(--accent)", "stroke-width": 2, "stroke-linejoin": "round" }),
      sv("circle", { cx: X(pts.length - 1), cy: Y(pts[pts.length - 1][1]), r: 4, fill: "var(--accent)", stroke: "var(--surface)", "stroke-width": 2 }),
      sv("text", { x: pad.l, y: H - 6, class: "sp-lab" }, fmtDate(pts[0][0])), sv("text", { x: W - pad.r, y: H - 6, class: "sp-lab", "text-anchor": "end" }, fmtDate(pts[pts.length - 1][0])));
    const dot = sv("circle", { r: 4, fill: "var(--ink)", stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" }); s.append(dot);
    s.addEventListener("mousemove", e => { const r = s.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width, i = Math.max(0, Math.min(pts.length - 1, Math.round((x - pad.l) / (W - pad.l - pad.r) * (pts.length - 1))));
      dot.setAttribute("cx", X(i)); dot.setAttribute("cy", Y(pts[i][1])); dot.setAttribute("visibility", "visible");
      tip.replaceChildren(h("b", null, signed(pts[i][1], unit)), `${fmtDate(pts[i][0])} · ${plural(pts[i][2], "call")}`); tip.hidden = false; tip.style.left = Math.min(e.clientX + 12, innerWidth - 160) + "px"; tip.style.top = (e.clientY - 44) + "px"; });
    s.addEventListener("mouseleave", () => { dot.setAttribute("visibility", "hidden"); hideTip(); });
    if (svg) svg.replaceWith(s); else card.append(s);
    svg = s; drawn = W;
  };
  draw(720);
  if (typeof ResizeObserver === "function") new ResizeObserver(es => { const w = Math.round(es[0].contentRect.width); if (w && Math.abs(w - drawn) > 1) draw(w); }).observe(card);
  return card;
}
// The machine's read of its own record (reflect.py): the facts, then whether they are more than luck. Rebuilt with every update.
function readCard(r) {
  if (!r || !(r.paras || []).length) return null;
  return h("div.card.read", null, h("div.lab2", null, "The machine's read of this record"),
    r.paras.map(p => h("p", null, p)), stampLine("Worked out from the record as of " + fmtAt(D.generated) + ". Rewritten with every update."));
}
function viewLedger() {
  const B = D.book || { calls: [], stats: {} }, calls = [...(B.calls || [])].sort((a, b) => b.opened.localeCompare(a.opened) || b.id.localeCompare(a.id));
  const closed = calls.filter(c => c.status === "closed");
  const st = B.stats || {};
  const charts = [curveChart(st.curve_contracts || [], " pts", "Contract calls: average points captured, by day"),
    curveChart(st.curve_securities || [], "%", "Security calls: average return against benchmark, by day")].filter(Boolean);
  const table = calls.length ? h("div.card.scroll", { style: "padding:4px 6px" }, h("table.tbl", null,
    h("thead", null, h("tr", null, h("th", null, "Call"), h("th.hide-s", null, "Priced thing"), h("th.hide-s", null, "View"), h("th.hide-s", null, "Opened"), h("th", null, "Pays off"), h("th.num.hide-s", null, "At call"), h("th.num.hide-s", null, "Now"), h("th.num", null, "Score"), h("th.num.hide-s", null, "On stake"), h("th.hide-s", null, "Status"))),
    h("tbody", null, calls.map(c => h("tr", null,
      h("td", null, h("a.inl", { href: "#", on: { click: e => { e.preventDefault(); goCall(c.id); } } }, c.id), " ", c.title,
        stampLine(`${c.status === "open" ? "Updated" : "Closed"} ${fmtAt(callAt(c))}`)),
      h("td.hide-s", null, c.kind === "contract" ? `${c.venue}: ${c.name.length > 60 ? c.name.slice(0, 58) + "…" : c.name}` : `${c.instrument}${c.bench ? " vs " + c.bench : ""}`),
      h("td.hide-s", null, c.view), h("td.hide-s", { style: "white-space:nowrap" }, fmtDate(c.opened)),
      h("td", { style: "white-space:nowrap" }, c.status === "open" ? `${fmtDate(c.payoff_by).replace(/, \d{4}$/, "")} (${c.days_left}d)` : `${plural(c.days_held || 1, "day")} in play`),
      h("td.num.hide-s", null, c.kind === "contract" ? pctText(c.market_at_call) : c.entry.toPrecision(5)),
      h("td.num.hide-s", null, c.kind === "contract" ? pctText(c.yes_now) : c.mark.toPrecision(5)),
      h("td.num", null, scoreText(c)), h("td.num.hide-s", null, signed(c.ret, "%", 0)), h("td.hide-s", null, c.status === "open" ? "open" : c.settled ? "settled" : "closed")))))) : h("p.empty", null, "No calls yet.");
  return [h("div.maphead.wide", null, h("p", null, "The record of every call: what was priced, what we said, when it was meant to pay off, and what the price did. Contracts are entered at the price the market offered and scored in points of probability and in percent on the stake. Securities are scored in percent against their benchmark. One unit per call. Time counts: the last tile divides all returns by the days the calls were in play.")),
    scoreboard(),
    charts.length ? h("div.charts", null, charts) : h("p.sub", null, "The day-by-day curve appears once there are two days of marks."),
    readCard(B.read),
    h("section", null, h("h2.h", null, "All calls, newest first"), table),
    closed.length ? h("section", null, h("h2.h", null, "Closed calls"), h("div.stack", null, closed.map(callCard))) : null];
}

// ---------- Archive
function viewArchive() {
  if (!D.digests.length) return [h("p.empty", null, "No runs yet.")];
  return [h("div", null, D.digests.map(d => {
    const body = h("div.archbody", { hidden: true });
    return [h("button.arch", { type: "button", "aria-expanded": "false", on: { click: e => {
      const open = body.hidden;
      if (open && !body.childNodes.length) body.append(...briefBody(d));
      body.hidden = !open; e.currentTarget.setAttribute("aria-expanded", String(open));
      if (open) balanceCols(body);
    } } }, h("span.d", null, fmtAt(d.at || d.date)), h("span.badge." + d.analysis.verdict, { style: "margin-right:10px" }, (d.kind === "weekly" ? "Weekly · " : "") + (VERDICT[d.analysis.verdict] || "")),
      d.analysis.headline), body];
  }))];
}

// ---------- Node panel
function openNode(id) {
  const n = BY[id]; if (!n) return;
  const link = (e, other, dirOut) => h("li", null, h("button.linkbtn", { type: "button", on: { click: () => openNode(other) } }, BY[other].name),
    ` (${e.type}${e.strength === 3 ? ", strong" : e.strength === 1 ? ", weak" : ""})`, h("span.mech", null, e.mechanism));
  const calls = ((D.book || {}).calls || []).filter(c => (c.nodes || []).includes(id));
  const kids = [
    h("button.x", { type: "button", "aria-label": "Close", on: { click: closeNode } }, "×"),
    h("div.meta", { style: "margin:0" }, D.domain_names[n.domain], n.valence === "risk" ? " · risk" : n.valence === "mixed" ? " · cuts both ways" : ""),
    h("h2", null, n.name), stampLine("Updated " + fmtAt(n.updated_at || n.updated)), h("p", null, n.desc),
    h("dl.facts", null,
      h("dt", null, "Today"), h("dd", null, meter(n.level), " ", D.levels[n.level]),
      h("dt", null, "Status"), h("dd", null, n.status),
      h("dt", null, "Impact"), h("dd", null, `${n.impact} of 5`),
      h("dt", null, "Leverage"), h("dd", null, `${n.leverage} of 100, reaching ${plural(n.downstream, "node")} downstream`),
      h("dt", null, "Checked"), h("dd", null, n.verified ? `audited against sources ${fmtAt(n.verified_at || n.verified)}` : h("span.seed", null, "Not yet checked against sources"),
        n.gaps ? h("span.mech", null, "Not yet confirmed: ", rich(n.gaps)) : null)),
    (n.watch || []).length ? [h("h3", null, "Tripwires"), h("ul", null, n.watch.map(w => h("li", null, w)))] : null,
    (OUT[id] || []).length ? [h("h3", null, "What this leads to"), h("ul", null, OUT[id].map(e => link(e, e.to, true)))] : null,
    (n.far || []).length ? [h("h3", null, "Third and fourth order"), h("ul", null, n.far.map(f => h("li", null,
      f.path.map((p, i) => [i ? " → " : "", i === f.path.length - 1 ? h("b", null, BY[p].name) : BY[p].name]))))] : null,
    (IN[id] || []).length ? [h("h3", null, "What this depends on"), h("ul", null, IN[id].map(e => link(e, e.from, false)))] : null,
    h("h3", null, "Evidence trail"),
    (n.evidence || []).length ? n.evidence.map(e => h("div.ev", null,
      h("div.when", null, fmtAt(e.at || e.date), e.audit ? " · audit" : "", e.from !== e.to ? ` · ${D.levels[e.from]} → ${D.levels[e.to]}` : ""),
      h("div", null, rich(e.note)), why(e.so_what), sources(e.items))) : h("p.seed", null, "No evidence logged yet."),
    calls.length ? [h("h3", null, "Calls that rest on this"), h("ul", null, calls.map(c => h("li", null,
      h("a.inl", { href: "#calls", on: { click: e => { e.preventDefault(); goCall(c.id); } } }, c.id), ` · ${c.title} `, h("span.mech", null, c.status === "open" ? `decided by ${fmtDate(c.payoff_by)}` : "closed"))))] : null];
  panel.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));
  panel.hidden = scrim.hidden = false;
  panel.scrollTop = 0;
  $(".x", panel).focus();
  document.querySelectorAll(".chip.sel").forEach(c => c.classList.remove("sel"));
  const chip = document.querySelector(`.chip[data-id="${CSS.escape(id)}"]`);
  if (chip) chip.classList.add("sel");
}
function closeNode() {
  panel.hidden = scrim.hidden = true;
  document.querySelectorAll(".chip.sel").forEach(c => c.classList.remove("sel"));
}
scrim.addEventListener("click", closeNode);
addEventListener("keydown", e => { if (e.key === "Escape") closeNode(); });
let RESIZE = 0;
addEventListener("resize", () => { drawWires(FOCUS); clearTimeout(RESIZE); RESIZE = setTimeout(() => balanceCols(main), 150); });

// ---------- About
function viewAbout() {
  const step = (t, d) => h("div.cr", null, h("span.lab", null, t), h("div", null, d));
  return [h("section.lede", null, h("h1", { style: "font-size:clamp(22px,3.6vw,30px)" }, "How Explosion Machine works"),
    h("p.sum.wide", null, "Explosion Machine keeps a map of the capabilities, bottlenecks and conditions that an intelligence explosion would run through, updates it from the news through the day, and looks for prices that disagree with it. Everything on the site is written by AI models; nothing is checked by a person.")),
    h("section", null, h("h2.h", null, "When it runs"), h("div.card", null,
      step("Before the open", "A full run finishes about an hour before US stock markets open, so calls exist before prices can be acted on."),
      step("Through the day", "Every hour or so a local model re-reads the news, rescans both prediction markets and re-marks every call. The frontier models are woken only when something big lands or a call needs a second look."),
      step("Before the close", "One of those passes is timed for the last hour of trading, so the page is current while there is still time to act."),
      step("Sunday", "A weekly review audits map nodes against sources and writes guidance for the local model. Sunday's episode is the week in review."))),
    h("section", null, h("h2.h", null, "What a run does"), h("div.card", null,
      step("1. Read", "A few thousand new items from arXiv, lab and journal feeds, preprint servers and news search."),
      step("2. Filter", "A small model screens every headline, scores what survives and passes the best few dozen on. It is normally a local open-weight model, with a light hosted model standing in when that machine is unavailable. It learns from what the analyst used the day before."),
      step("3. Analyse", "A frontier model reads the shortlist against the map. It may move a node, add a link, or say nothing changed, which is the usual result. A node moves to Replicated or above only on two independent sources."),
      step("4. Price", "Stocks, ETFs, futures, currencies and every related contract on Polymarket and Kalshi are re-priced."),
      step("5. Call", "When something bears on prices, a strategist looks for a price that disagrees with the map and says why, what would close the gap, the market's side, and what would prove the call wrong."),
      step("6. Score", "Each call is recorded at the price the market offered and marked on every run. Contracts score in points of probability on the side taken; securities in percent against a benchmark. One unit per call, no sizes."),
      step("7. Rank by time", "Calls are ordered by expected return on the stake per day until they are decided. A contract can lose only the stake; that is why contracts are preferred to stocks, whose loss is not capped."),
      step("8. Read aloud", ["Once the morning brief is published, a model rewrites it for the ear and a local voice model reads it; the episode is attached to the brief a little later. It reports the news and the analysis, not the calls or prices.",
        h("p", { style: "margin-top:8px" }, "To follow it, copy the ", h("a.inl", { href: location.origin + location.pathname.replace(/[^/]*$/, "") + "feed.xml" }, "podcast feed"),
          " link into any podcast app, or listen on ", h("a.inl", { href: "https://www.youtube.com/@ExplosionMachine/podcasts", target: "_blank", rel: "noopener" }, "YouTube"), ".")]))),
    h("section", null, h("h2.h", null, "Reading the map"), h("div.card", null,
      step("Levels", D.levels.map((l, i) => `${i} ${l}`).join(" · ")),
      step("Leverage", "How much high-impact capability that has not arrived yet sits downstream of a node, counting up to four links out."),
      step("Audited", `${D.stats.audited} of ${D.stats.nodes} nodes are checked against current sources by web search, and re-checked on a rolling basis. A node added since its last check is marked as not yet checked.`))),
    h("section", null, h("h2.h", null, "What this is not"), h("div.card", null, h("p", { style: "font-size:15px" },
      "It is not investment advice, and it is not a news service. Calls are paper views that will often be wrong; the Record tab shows every one, including the losers. Claims drawn from single sources are labelled as claims. Prices come from public sources and can be delayed or wrong.")))];
}

// ---------- Router
const VIEWS = { about: viewAbout, brief: viewBrief, calls: viewDash, map: viewMap, watch: viewWatch, ledger: viewLedger, archive: viewArchive };
function route(keep) {
  if (!D) return;
  if (location.hash === "#dashboard") { history.replaceState(null, "", "#calls"); }   // the page's earlier name
  const v = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "brief";
  document.querySelectorAll("#tabs a").forEach(a => a.getAttribute("href") === "#" + v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  closeNode(); hideTip();
  if (BRIEF_IO) { BRIEF_IO.disconnect(); BRIEF_IO = null; }
  KEEPING = keep === true;
  const parts = VIEWS[v]().flat(Infinity).filter(Boolean);
  main.replaceChildren(...(v === "about" ? [parts[0], twoCols(parts.slice(1))] : parts));
  balanceCols(main);
  if (keep !== true) scrollTo(0, 0);
  if (PENDING) { const f = PENDING; PENDING = null; requestAnimationFrame(f); }
}
addEventListener("hashchange", () => route());
addEventListener("error", e => { if (!main.querySelector("section, .grid, .tbl")) main.replaceChildren(h("p.quiet", null, "Page error: " + e.message + " (" + (e.filename || "").split("/").pop() + ":" + e.lineno + ")")); });

// The data is never taken from a cache: every load asks the server again, and an open page asks again
// every few minutes and whenever it comes back into view, redrawing only if something changed.
function ingest(d) {
  D = d; BY = {}; OUT = {}; IN = {}; CALL = {};
  for (const n of d.nodes) BY[n.id] = n;
  for (const c of (d.book || {}).calls || []) CALL[c.id] = c;
  for (const e of d.edges) { (OUT[e.from] = OUT[e.from] || []).push(e); (IN[e.to] = IN[e.to] || []).push(e); }
  for (const k of Object.keys(OUT)) OUT[k].sort((a, b) => b.strength - a.strength);
  setZone(d);
  $("#stamp").textContent = "Updated " + fmtAt(d.generated);
  setLatest();
}
function load(first) {
  return fetch("data.json?t=" + Date.now(), { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    if (!first && D && d.generated === D.generated) return;
    if (!first && !panel.hidden) return;            // someone is reading a node; pick the change up on the next pass
    const y = scrollY;
    ingest(d);
    route(!first);
    syncListen();
    if (!first) scrollTo(0, y);
  });
}
load(true).catch(err => { main.replaceChildren(h("p.quiet", null, "Could not load the map data (" + err.message + ").")); });
function refresh() { if (window.checkBuild) window.checkBuild(); load(false).catch(() => {}); }
setInterval(refresh, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
addEventListener("pageshow", e => { if (e.persisted) refresh(); });
