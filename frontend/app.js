// Sukkerdashbordet. Leser ferdige JSON-filer; land og felt kommer fra config.
// Tall som er eldre enn grensen i max_age_days telles ikke med, men vises for seg.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const nf = (n, d = 0) => Number(n).toLocaleString("nb-NO", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n, d = 1) => (n > 0 ? "+" : n < 0 ? "−" : "") + nf(Math.abs(n), d);

// "2026-12-03" skal bety den dagen lokalt, ikke midnatt UTC.
const day = (s) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
const short = (s) => day(s).toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
const monthYear = (s) => day(s).toLocaleDateString("nb-NO", { month: "short", year: "numeric" });
const ageDays = (s) => { const t = new Date(); return Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - day(s)) / 864e5); };

async function getJson(...paths) {
  for (const p of paths) {
    try { const r = await fetch(p, { cache: "no-store" }); if (r.ok) return await r.json(); } catch (e) { /* prøv neste */ }
  }
  return null;
}

const redraw = [];
const chart = (id, fn) => { redraw.push(() => fn($(id))); fn($(id)); };
let lastWidth = innerWidth;
addEventListener("resize", () => { if (innerWidth !== lastWidth) { lastWidth = innerWidth; redraw.forEach((f) => f()); } });

// ---- hjelpere for grafer ----------------------------------------------------
function showTip(html, x, y) {
  const t = $("tip");
  t.innerHTML = html; t.style.opacity = 1;
  t.style.left = clamp(x - t.offsetWidth / 2, 8, innerWidth - t.offsetWidth - 8) + "px";
  t.style.top = (y - t.offsetHeight - 14 < 4 ? y + 18 : y - t.offsetHeight - 14) + "px";
}
const hideTip = () => { $("tip").style.opacity = 0; };

// Peker over grafen → nærmeste punkt. onIndex får -1 når pekeren forlater.
function hover(svg, n, xOf, label, onIndex = () => {}) {
  svg.onpointermove = svg.onpointerdown = (e) => {
    const box = svg.getBoundingClientRect(), px = e.clientX - box.left;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(xOf(i) - px) < Math.abs(xOf(best) - px)) best = i;
    onIndex(best); showTip(label(best), box.left + xOf(best), e.clientY);
  };
  svg.onpointerleave = () => { hideTip(); onIndex(-1); };
}

// Månedsnavn langs bunnen, tynnet ut så de aldri kolliderer.
function monthTicks(dates, xOf, y, width) {
  const firsts = dates.map((d, i) => [d, i]).filter(([d, i]) => i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7));
  const step = Math.max(1, Math.ceil(firsts.length / (width / 62)));
  return firsts.filter((_, k) => k % step === 0 && xOf(firsts[k][1]) < width - 20).map(([d, i]) => {
    const txt = day(d).toLocaleDateString("nb-NO", { month: "short" }).replace(".", "");
    return `<text x="${xOf(i)}" y="${y}">${txt}${d.slice(5, 7) === "01" ? " " + d.slice(0, 4) : ""}</text>`;
  }).join("");
}

// ---- pris -------------------------------------------------------------------
function levelWord(p) {
  return p == null ? "–" : p <= 15 ? "Svært lav" : p <= 35 ? "Lav" : p <= 65 ? "Midt på" : p <= 85 ? "Høy" : "Svært høy";
}

function renderPrice(d) {
  const p = d.price;
  if (!p || p.error) return;
  $("price").innerHTML = `${nf(p.close, 2)}<small>cent per pund</small>`;
  const facts = [
    ["Siste 5 handelsdager", `${signed(p.chg_5d_pct)} %`, ""],
    ["Mot det siste året", levelWord(p.pct_1y), ""],
  ];
  const b = d.bedrock, s = b && !b.error && b.latest_setup;
  if (s && fresh(d, "bedrock")) {
    const f = b.floor || {};
    facts.push(["Bedrock", s.direction === "buy" ? "Kjøp" : "Selg",
      (s.published ? `Sterkt nok, ${nf(s.score, 1)}` : `For svakt, ${nf(s.score, 1)}`)
      + (f.pending ? `<br>Ny salgsgrense foreslått: ${nf(f.recommended_sell, 1)}` : "")]);
  }
  $("facts").innerHTML = facts.map(([k, v, x]) => `<div><dt>${k}</dt><dd class="num">${v}${x ? `<small>${x}</small>` : ""}</dd></div>`).join("");
  chart("priceChart", (svg) => drawPrice(svg, p.series || []));
}

function drawPrice(svg, s) {
  if (s.length < 2) return;
  const W = svg.clientWidth, H = svg.clientHeight, R = 44, B = 26, T = 10;
  const v = s.map((x) => x[1]), lo = Math.floor(Math.min(...v)), hi = Math.ceil(Math.max(...v));
  const t = s.map((q) => +day(q[0]));
  const x = (i) => (t[i] - t[0]) / (t[t.length - 1] - t[0]) * (W - R), y = (n) => T + (1 - (n - lo) / (hi - lo)) * (H - B - T);
  const step = Math.max(1, Math.ceil((hi - lo) / 4)), grid = [];
  for (let g = lo; g <= hi; g += step) grid.push(g);
  const path = s.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(q[1]).toFixed(1)}`).join("");
  const end = s.length - 1;
  svg.innerHTML = grid.map((g) => `<line x1="0" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="#fff" stroke-opacity=".16"/>
      <text x="${W}" y="${y(g) + 4}" text-anchor="end">${g}</text>`).join("")
    + `<path d="${path}L${x(end)},${H - B}L0,${H - B}Z" fill="#fff" fill-opacity=".08"/>
       <path d="${path}" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`
    + monthTicks(s.map((q) => q[0]), x, H - 4, W - R)
    + `<line class="c" y1="${T}" y2="${H - B}" stroke="#fff" stroke-opacity="0"/>
       <circle class="d" cx="${x(end)}" cy="${y(v[end])}" r="7" fill="#ffd84d" stroke="var(--hero)" stroke-width="3"/>`;
  const line = svg.querySelector(".c"), dot = svg.querySelector(".d");
  hover(svg, s.length, x, (i) => `<b>${nf(s[i][1], 2)}</b> · ${short(s[i][0])} ${s[i][0].slice(0, 4)}`, (i) => {
    const k = i < 0 ? end : i;
    line.setAttribute("x1", x(k)); line.setAttribute("x2", x(k)); line.setAttribute("stroke-opacity", i < 0 ? 0 : .5);
    dot.setAttribute("cx", x(k)); dot.setAttribute("cy", y(v[k]));
  });
}

// ---- signal (AI-vurdering, nivåer og nyheter) ----------------------------------
function renderSignal(s) {
  if (!s || s.error) return;
  $("signalBand").hidden = false;
  const pct = (n) => `${signed(n)} %`;
  const ai = s.ai, A = s.active, k = s.skilling ? s.skilling.factor : 1;
  const old = !ai || Date.now() - new Date(ai.made_utc) > 3 * 864e5;
  const side = A ? A.side : old ? null : ai.confidence === "høy" ? ai.side : "wait";
  const word = { buy: "Kjøp", sell: "Selg", wait: "Vent" }[side] || "Ikke vurdert";
  const color = { buy: "var(--up)", sell: "var(--down)" }[side] || "var(--ink)";
  const lean = !A && !old && ai.side !== "wait" && ai.confidence !== "høy" ? `Heller mot ${ai.side === "buy" ? "kjøp" : "salg"}` : "";
  const reason = A ? A.reason : old ? "" : ai.reason, R = s.record;
  const wind = { medvind: "Med signalet", motvind: "Mot signalet", "nøytral": "Nøytrale" };
  const row = (h, ...v) => `<tr><th scope="row">${h}</th>${v.map((x) => `<td class="num">${x}</td>`).join("")}</tr>`;
  $("signal").innerHTML = `
    <div><h3>Signal</h3><div class="call" style="color:${color}">${word}</div><span class="trial">Under utprøving</span>
      ${lean ? `<p><b>${lean}</b></p>` : ""}${reason ? `<p>${esc(reason)}</p>` : ""}
      ${A ? `<table class="kv">${row("Inngang", A.entry ? nf(A.entry * k, 2) : "Neste åpning")}${row("Stopp nå", nf(A.stop * k, 2))}
        ${A.result_pct == null ? "" : row("Resultat", pct(A.result_pct))}${row("Drivere", wind[A.wind] || "–")}</table>` : ""}
      <p class="mute">${R.closed ? `${R.wins} av ${R.closed} i pluss, ${pct(R.sum_pct)} samlet` : "Ingen avsluttede signaler ennå"}</p></div>
    <div><h3>Nivåer ${s.skilling ? "hos Skilling" : "på børsen"}</h3><div class="level num">${nf(s.close * k, 2)}</div>
      <div class="scale"><i style="left:${clamp(s.pos, 2, 98)}%"></i></div>
      <div class="ends num"><span>Bunn ${nf(s.low20 * k, 2)}</span><span>20 dager</span><span>Topp ${nf(s.high20 * k, 2)}</span></div>
      <table class="kv"><tr><th></th><td>Kjøp</td><td>Salg</td></tr>
        ${row("Stopp", nf(s.close * k * (1 - s.stop_pct / 100), 2), nf(s.close * k * (1 + s.stop_pct / 100), 2))}
        ${row("Kostnad 2 uker", `${nf(s.cost_14d_pct.buy, 1)} %`, `${nf(s.cost_14d_pct.sell, 1)} %`)}</table>
      ${s.roll ? `<p><b>Kontraktsbytte nå</b></p>` : ""}<p class="mute">${short(s.asof)}</p></div>
    <div><h3>Viktige nyheter</h3>${old ? `<p class="mute">Ikke lest ennå</p>` : !ai.news.length ? `<p class="mute">Ingen viktige, ${ai.read} lest</p>`
      : `<ul class="news">${ai.news.map((n) => `<li><b style="color:${n.effect > 0 ? "var(--up)" : n.effect < 0 ? "var(--down)" : "var(--mute)"}"
          aria-label="${n.effect > 0 ? "Prisen opp" : n.effect < 0 ? "Prisen ned" : "Uklart"}">${n.effect > 0 ? "↑" : n.effect < 0 ? "↓" : "–"}</b>
        <span>${/^https:/.test(n.url) ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.text)}</a>` : esc(n.text)}
        <small>${esc(n.source)}${n.date ? `, ${short(n.date)}` : ""}</small></span></li>`).join("")}</ul>`}</div>`;
}

// ---- drivere ----------------------------------------------------------------
const fresh = (d, key) => {
  const max = (d.max_age_days || {})[key];
  return !!d[key]?.asof && (max == null || ageDays(d[key].asof) <= max);
};

// Hver driver: navn, statusord, detalj, plassering 0–100 og hva endene betyr.
const DRIVERS = {
  enso: (n) => ({ name: "El Niño og La Niña", word: n.state + (n.strength ? `, ${n.strength}` : ""),
    pos: 50 + n.oni / 2.5 * 50, ends: ["La Niña", "El Niño"] }),
  unica: (u) => ({ name: "Produksjon i Brasil", word: `${signed(u.sugar_production_yoy_pct)} % mot i fjor`,
    pos: 50 + u.sugar_production_yoy_pct * 2, ends: ["Mindre sukker", "Mer sukker"] }),
  season: (s) => ({ name: "Årstiden", word: s.score >= .9 ? "Ofte høy pris nå" : s.score <= .7 ? "Ofte lav pris nå" : "Midt imellom",
    pos: (s.score - .6) / .4 * 100, ends: ["Ofte lav pris", "Ofte høy pris"] }),
  ndvi: (v) => ({ name: "Plantehelse", word: v.weighted_anomaly < -.03 ? "Svakere enn normalt" : v.weighted_anomaly > .03 ? "Sterkere enn normalt" : "Normal",
    pos: 50 + v.weighted_anomaly / .12 * 50, ends: ["Svakere", "Sterkere"] }),
  frost: (f) => ({ name: "Frost i Brasil", word: f.frost_days_30d > 0 ? "Frost målt" : "Ingen frost",
    pos: f.min_temp_14d == null ? 50 : (f.min_temp_14d - f.threshold_c) / 15 * 100, ends: ["Frost", "Trygt"] }),
  brl: (b) => ({ name: "Brasiliansk valuta", word: b.chg_5d_pct > 1 ? "Svekkes" : b.chg_5d_pct < -1 ? "Styrkes" : "Stabil",
    pos: b.pct_3y, ends: ["Sterk siste 3 år", "Svak siste 3 år"] }),
  ethanol: (e) => ({ name: "Etanol eller sukker", word: e.ratio_pct_3y <= 25 ? "Etanol lønner seg" : e.ratio_pct_3y >= 75 ? "Sukker lønner seg" : "Ganske jevnt",
    pos: e.ratio_pct_3y, ends: ["Etanol lønner seg", "Sukker lønner seg"] }),
  cot: (c) => ({ name: "Spekulantene", word: (c.mm_net < 0 ? "Vedder på fall" : "Vedder på oppgang") + (c.extreme ? ", ytterst" : ""),
    pos: c.pct_52w, ends: ["Minst tro siste år", "Mest tro siste år"] }),
  india: (i) => ({ name: "Eksport fra India", word: `${signed(i.exports_12m_yoy_pct)} % mot året før`,
    pos: 50 + i.exports_12m_yoy_pct / 2, ends: ["Mindre eksport", "Mer eksport"] }),
};

function renderDrivers(d) {
  const live = [], old = [];
  for (const [key, make] of Object.entries(DRIVERS)) {
    const s = d[key];
    if (key === "frost" && s && !s.window_active) continue; // frost er bare aktuelt jun–aug
    if (!s || s.error || d.pressure?.[key] == null) { old.push({ name: make(new Proxy({}, { get: () => 0 })).name }); continue; }
    const row = { ...make(s), asof: s.asof, dir: d.pressure[key] };
    (fresh(d, key) ? live : old).push(row);
  }
  live.sort((a, b) => Math.abs(b.dir) - Math.abs(a.dir) || b.dir - a.dir);
  const up = live.filter((r) => r.dir > 0).length, down = live.filter((r) => r.dir < 0).length;
  $("pullTitle").textContent = !up && !down ? "Ingenting trekker prisen klart nå"
    : `${up || "Ingen"} trekker prisen opp, ${down || "ingen"} trekker ned`;
  $("score").innerHTML = [...live].sort((a, b) => a.dir - b.dir)
    .map((r) => `<i class="${r.dir > 0 ? "up" : r.dir < 0 ? "down" : ""}"></i>`).join("");
  $("rows").innerHTML = live.map((r) => {
    const cls = r.dir > 0 ? "up" : r.dir < 0 ? "down" : "flat";
    const color = r.dir > 0 ? "var(--up)" : r.dir < 0 ? "var(--down)" : "var(--mute)";
    return `<div class="row"><div><span class="mute">${r.name}</span><b>${esc(r.word)}</b></div>
      <div class="g"><div class="scale" style="--c:${color}"><i style="left:${clamp(r.pos ?? 50, 2, 98)}%"></i></div>
        <div class="ends"><span>${r.ends[0]}</span><span>${r.ends[1]}</span></div></div>
      <div class="pull ${cls}">${r.dir > 0 ? "↑ Opp" : r.dir < 0 ? "↓ Ned" : "Nøytral"}<small>${short(r.asof)}</small></div></div>`;
  }).join("");
  $("old").hidden = !old.length;
  $("old").innerHTML = `<b>Venter på nye tall, teller ikke med</b><ul>${old.map((r) =>
    `<li>${r.name}: ${r.asof ? `siste tall gjelder ${short(r.asof)}` : "ingen tall"}</li>`).join("")}</ul>`;
}

// ---- hva betyr mest ----------------------------------------------------------
// Undersøkt 30.12.2026. `r` = samvariasjon mellom endringer i pris og driver over
// 13 uker, 2010–2026, snitt av alle startuker (bedrock.db: Sugar, COT, DEXBZUS,
// CrudeOil). El Niño: nivå mot prisendring neste 3 mnd (−0,07; 6 mnd: 0,02).
// Samvariasjon er ikke årsak, og ingen av dem varslet neste ukes pris.
const FOLLOWS = [
  { name: "Spekulantene", r: .63, word: "Tett", note: "Kjøper når prisen stiger, varsler den ikke" },
  { name: "Brasiliansk valuta", r: .33, word: "Litt", note: "Svakere valuta gir ofte lavere pris" },
  { name: "Oljeprisen", r: .23, word: "Svakt", note: "Dyr olje gjør etanol mer lønnsomt" },
  { name: "El Niño", r: .07, word: "Nesten ikke", note: "Virker først når avlingen svikter" },
];
// Fra fagkilder. `now` gjelder fra `asof` og skjules når det blir for gammelt.
const LEVEL = [
  { name: "Nok sukker i verden?", asof: "2026-12-28", now: "Litt for lite: 1 million tonn mangler",
    src: "Sukkerorganisasjonen ISO", url: "https://www.tradingview.com/news/barchart:bfc849f3b094b:0-brazilian-real-weakness-knocks-sugar-prices-lower/" },
  { name: "Avlingen i Brasil", live: true, src: "Størst på eksport" },
  { name: "Avling og regler i India", asof: "2026-12-29", now: "Kjøper sukker fra utlandet",
    src: "Veksler mellom å selge og kjøpe", url: "https://www.nasdaq.com/articles/ny-sugar-rebounds-india-boosts-sugar-imports" },
];
const LEVEL_MAX_DAYS = 100;

function renderWeight(d) {
  const u = d.unica, brazil = u && !u.error && fresh(d, "unica")
    ? { asof: u.asof, now: `${nf(Math.abs(u.sugar_production_yoy_pct), 1)} % ${u.sugar_production_yoy_pct < 0 ? "mindre" : "mer"} sukker enn i fjor` } : {};
  const level = LEVEL.map((x) => x.live ? { ...x, ...brazil } : x);
  $("weight").innerHTML = `<h2>Hva betyr mest for prisen</h2><div class="two">
    <div><h3>Avgjør om prisen er høy eller lav</h3><ol class="big">${level.map((x) => {
      const ok = x.asof && ageDays(x.asof) <= (x.live ? Infinity : LEVEL_MAX_DAYS);
      return `<li><span class="mute">${x.name}</span><b>${ok ? x.now : "Venter på nye tall"}</b>
        <span class="mute">${x.url && ok ? `<a href="${x.url}" target="_blank" rel="noopener">${x.src}</a>` : x.src}${ok ? `, ${short(x.asof)}` : ""}</span></li>`;
    }).join("")}</ol></div>
    <div><h3>Beveger seg sammen med prisen</h3><ol class="big">${FOLLOWS.map((x) => `<li>
      <div class="h"><b>${x.name}</b><span>${x.word}</span></div>
      <div class="bar" aria-hidden="true"><i style="width:${Math.round(x.r * 100)}%"></i></div>
      <span class="mute">${x.note}</span></li>`).join("")}</ol>
      <p class="mute">Målt over tre måneder, 2010–2026</p></div></div>`;
}

// ---- El Niño og sesong ------------------------------------------------------
function renderEnso(e) {
  const s = e?.series || [];
  if (s.length < 2) return;
  $("ensoTitle").textContent = e.state === "Nøytral" ? "Verken El Niño eller La Niña"
    : `${e.state}${e.strength ? `, ${e.strength}` : ""}${e.trend ? ` og ${e.trend}` : ""}`;
  chart("ensoChart", (svg) => {
    const W = svg.clientWidth, H = svg.clientHeight, B = 26, T = 8, L = 62;
    const m = Math.max(2, ...s.map((p) => Math.abs(p.oni))) + .3;
    const x = (i) => L + i / (s.length - 1) * (W - L - 10), y = (n) => T + (1 - (n + m) / (2 * m)) * (H - B - T);
    const path = s.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.oni).toFixed(1)}`).join("");
    const end = s.length - 1;
    svg.innerHTML = `<rect x="${L}" y="${T}" width="${W - L}" height="${y(.5) - T}" fill="var(--up)" fill-opacity=".13"/>
      <rect x="${L}" y="${y(-.5)}" width="${W - L}" height="${H - B - y(-.5)}" fill="var(--down)" fill-opacity=".13"/>
      <text x="0" y="${(T + y(.5)) / 2 + 4}">El Niño</text><text x="0" y="${y(0) + 4}">Nøytral</text>
      <text x="0" y="${(y(-.5) + H - B) / 2 + 4}">La Niña</text>
      <path d="${path}" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/>
      <circle class="d" cx="${x(end)}" cy="${y(s[end].oni)}" r="6" fill="var(--ink)" stroke="var(--soft)" stroke-width="2"/>`
      + s.map((p, i) => p.date.slice(5, 7) === "01" ? `<text x="${x(i)}" y="${H - 4}">${p.date.slice(0, 4)}</text>` : "").join("");
    const dot = svg.querySelector(".d");
    hover(svg, s.length, x, (i) => `<b>${s[i].oni >= .5 ? "El Niño" : s[i].oni <= -.5 ? "La Niña" : "Nøytral"}</b> · ${monthYear(s[i].date)}`, (i) => {
      const k = i < 0 ? end : i; dot.setAttribute("cx", x(k)); dot.setAttribute("cy", y(s[k].oni));
    });
  });
}

const country = (region) => region.name.split(" – ")[0];
const isHarvest = (phase) => /høst/i.test(phase);

function renderCalendar(list) {
  const now = new Date(), at = (now.getMonth() + (now.getDate() - 1) / 31) / 12 * 100;
  $("cal").innerHTML = `<span></span><div class="months">${[..."JFMAMJJASOND"].map((m) => `<span>${m}</span>`).join("")}</div>`
    + list.map(({ region, status }) => `<b>${esc(country(region))}</b><div class="months">${status.cycle.timeline.map((t) =>
      `<i class="${isHarvest(t.phase) ? "h" : ""}" title="${esc(t.phase)}"></i>`).join("")}<div class="now" style="left:${at}%"></div></div>`).join("");
}

// ---- felt -------------------------------------------------------------------
function plant(a) {
  const l = a.ndvi.latest, n = l?.anomaly;
  if (n == null || ageDays(l.date) > 35) return { word: "Venter på nye tall", c: "var(--mute)", pos: null, rank: 0 };
  const pos = clamp(50 + n / .15 * 50, 2, 98);
  if (n <= -.12) return { word: "Svak", c: "var(--bad)", pos, rank: 2 };
  if (n <= -.05) return { word: "Litt svak", c: "var(--warn)", pos, rank: 1 };
  return { word: n >= .05 ? "Sterk" : "Normal", c: "var(--good)", pos, rank: 0 };
}
const RAIN = { red: "Svært lite regn", yellow: "Lite regn", green: "Normalt med regn", wet: "Mye regn", dry_season: "Tørketid", unknown: "Regn ukjent" };

function renderFields(list) {
  const all = list.flatMap(({ region, status }) => region.areas.filter((a) => status.areas[a.id])
    .map((a) => ({ id: `${region.id}/${a.id}`, name: a.name, land: country(region), data: status.areas[a.id] })));
  const weak = all.filter((a) => plant(a.data).rank > 0).length;
  $("fieldTitle").textContent = weak ? `${weak} av ${all.length} sukkerfelt er svakere enn normalt` : `Ingen av ${all.length} sukkerfelt er svakere enn normalt`;
  $("lands").innerHTML = list.map(({ region, status }) => `<div class="land"><h3>${esc(country(region))}</h3>
    <div class="mute">${isHarvest(status.cycle.current?.phase || "") ? "Høsting nå" : "Vekst nå"}</div>
    ${region.areas.filter((a) => status.areas[a.id]).map((a) => {
      const s = status.areas[a.id], p = plant(s), hot = s.heat_stress.hot_days;
      return `<button class="area" type="button" data-id="${esc(region.id)}/${esc(a.id)}" aria-pressed="false">
        <span class="h"><b>${esc(a.name.replace(/\s*\(.*\)/, ""))}</b><span class="w" style="--c:${p.c}"><i class="dot"></i>${p.word}</span></span>
        ${p.pos == null ? "" : `<div class="scale" style="--c:${p.c}"><i style="left:${p.pos}%"></i></div>`}
        <span class="s">${RAIN[s.rain_recent?.status] || RAIN.unknown}${hot ? ` · ${hot} ${hot === 1 ? "svært varm dag" : "svært varme dager"}` : ""}</span></button>`;
    }).join("")}</div>`).join("");
  const pick = (id) => {
    document.querySelectorAll(".area").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === id));
    current = all.find((a) => a.id === id);
    $("areaTitle").textContent = `${current.name.replace(/\s*\(.*\)/, "")}, ${current.land}`;
    drawPlant($("plantChart")); drawRain($("rainChart"));
  };
  $("lands").onclick = (e) => {
    const b = e.target.closest(".area"); if (!b) return;
    pick(b.dataset.id);
    $("detail").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  if (all.length) {
    // Åpne med feltet som ligger svakest an.
    const low = (a) => a.data.ndvi.latest?.anomaly ?? 9;
    pick([...all].sort((a, b) => low(a) - low(b))[0].id);
    redraw.push(() => drawPlant($("plantChart")), () => drawRain($("rainChart")));
  }
}

let current = null;

function drawPlant(svg) {
  const s = current.data.ndvi.series.filter((p) => p.anomaly != null && ageDays(p.date) <= 370);
  const W = svg.clientWidth, H = svg.clientHeight, L = 74, B = 26, T = 8;
  if (!s.length) { svg.innerHTML = `<text x="0" y="20">Ingen tall ennå</text>`; svg.onpointermove = null; return; }
  const m = Math.max(.15, ...s.map((p) => Math.abs(p.anomaly))), slot = (W - L) / s.length, mid = T + (H - B - T) / 2;
  const x = (i) => L + slot * (i + .5), h = (n) => Math.abs(n) / m * (mid - T), bw = Math.max(2, slot - 2);
  svg.innerHTML = `<text x="0" y="${T + 12}">Sterkere</text><text x="0" y="${mid + 4}">Normalt</text><text x="0" y="${H - B - 4}">Svakere</text>`
    + s.map((p, i) => `<rect x="${x(i) - bw / 2}" width="${bw}" y="${p.anomaly >= 0 ? mid - h(p.anomaly) : mid}" height="${Math.max(1, h(p.anomaly))}"
        rx="${Math.min(2, bw / 3)}" fill="var(--${p.anomaly >= 0 ? "good" : "bad"})"/>`).join("")
    + `<line x1="${L}" x2="${W}" y1="${mid}" y2="${mid}" stroke="var(--mute)"/>` + monthTicks(s.map((p) => p.date), x, H - 4, W);
  hover(svg, s.length, x, (i) => {
    const n = s[i].anomaly;
    return `<b>${n <= -.12 ? "Svak" : n <= -.05 ? "Litt svak" : n >= .05 ? "Sterk" : "Normal"}</b> · ${short(s[i].date)} ${s[i].date.slice(0, 4)}`;
  });
}

function drawRain(svg) {
  const s = (current.data.rain_recent?.weeks || []).filter((w) => w.mm != null);
  const W = svg.clientWidth, H = svg.clientHeight, L = 58, B = 26, T = 8;
  if (!s.length) { svg.innerHTML = `<text x="0" y="20">Ingen tall ennå</text>`; svg.onpointermove = null; return; }
  const top = Math.max(20, ...s.map((w) => Math.max(w.mm, w.normal_mm || 0)));
  const step = [10, 20, 25, 50, 100, 200, 500].find((k) => top / k <= 4) || 1000, max = Math.ceil(top / step) * step;
  const slot = (W - L) / s.length, x = (i) => L + slot * (i + .5), y = (n) => T + (1 - n / max) * (H - B - T), bw = Math.min(26, slot - 4);
  const ticks = []; for (let t = 0; t <= max; t += step) ticks.push(t);
  svg.innerHTML = ticks.map((t) => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="0" y="${y(t) + 4}">${t} mm</text>`).join("")
    + s.map((w, i) => `<rect x="${x(i) - bw / 2}" width="${bw}" y="${y(w.mm)}" height="${H - B - y(w.mm)}" rx="2" fill="var(--down)"/>`
      + (w.normal_mm == null ? "" : `<line x1="${x(i) - slot / 2 + 1}" x2="${x(i) + slot / 2 - 1}" y1="${y(w.normal_mm)}" y2="${y(w.normal_mm)}" stroke="var(--ink)" stroke-width="3"/>`)).join("")
    + monthTicks(s.map((w) => w.week_end), x, H - 4, W);
  hover(svg, s.length, x, (i) => `<b>${nf(s[i].mm)} mm</b> · normalt ${s[i].normal_mm == null ? "–" : nf(s[i].normal_mm)} mm<br>Uken til ${short(s[i].week_end)}`);
}

// ---- start ------------------------------------------------------------------
async function init() {
  const [d, regions] = await Promise.all([getJson("data/sugar11.json"), getJson("data/regions.json", "/api/regions")]);
  const list = (await Promise.all((regions || []).map(async (region) =>
    ({ region, status: await getJson(`data/${region.id}.json`, `/api/regions/${region.id}/status`) })))).filter((x) => x.status);
  if (d) { renderPrice(d); renderSignal(d.signal); renderDrivers(d); renderWeight(d); } else $("driverBand").hidden = true;
  renderEnso(list[0]?.status.enso || d?.enso);
  renderCalendar(list);
  renderFields(list);
  const latest = (f) => list.flatMap((x) => Object.values(x.status.areas).map(f)).filter(Boolean).sort().pop();
  const plants = latest((a) => a.ndvi.latest?.date), rain = latest((a) => a.rain_recent?.asof);
  $("foot").textContent = [d?.price?.asof && `Pris ${short(d.price.asof)}`, plants && `Plantehelse ${short(plants)}`,
    rain && `Vær ${short(rain)}`, list[0]?.status.enso?.series?.length && `El Niño ${monthYear(list[0].status.enso.series.at(-1).date)}`]
    .filter(Boolean).join(" · ");
}
init();
