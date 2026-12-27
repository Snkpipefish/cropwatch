"""Nivåer, kostnad og regnskap for sukkersignaler.

Signalene kommer fra sugar_ai.py (AI som leser nyheter og drivere). Denne fila måler hvordan det
gikk: inngang neste åpning, stopp 2 x ATR(20) som flyttes etter beste sluttkurs, Skillings kostnader
trukket fra. Regnskapet ligger i docs/data/sugar_signals.json. Endres måten signalene lages på, skal
VERSJON økes så regnskapet starter på nytt.

Prøvd og FORKASTET 2026-12-27: kjøp/salg på brudd av 20-dagers topp/bunn. 268 handler 2000-2026 ga
-1,5 % per handel etter kostnader (kjøp -2,0 %, salg -0,9 %). Bruddnivåene vises bare som nivåer.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

VERSJON = 1
VINDU, ATR_N, STOPP_ATR = 20, 20, 2.0
RULL_MND = {3, 5, 7, 10}
# Skilling, lest fra cTrader 2026-12-27. Andel av verdien. Positiv = koster.
SPREAD = 0.006
NATT = {"buy": 0.0009, "sell": -0.00005}
SKILLING_DB = Path.home() / "prosjekter/setups/data/regnbue.db"

Bar = tuple[str, float, float, float, float]  # dato, åpning, høy, lav, slutt


def fetch_bars(range_: str = "2y") -> list[Bar]:
    """Ferdige dagsbarer fra Yahoo. Dagens bar tas bare med etter børsslutt (18 UTC)."""
    import httpx
    r = httpx.get("https://query1.finance.yahoo.com/v8/finance/chart/SB=F",
                  params={"range": range_, "interval": "1d"},
                  headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
    r.raise_for_status()
    res = r.json()["chart"]["result"][0]
    q, now = res["indicators"]["quote"][0], datetime.now(timezone.utc)
    ut: dict[str, Bar] = {}
    for t, *v in zip(res["timestamp"], q["open"], q["high"], q["low"], q["close"]):
        d = datetime.fromtimestamp(t, timezone.utc).date()
        if None in v or (d >= now.date() and now.hour < 19):
            continue
        o, h, lo, c = v
        ut[d.isoformat()] = (d.isoformat(), o, max(v), min(v), c)
    return [ut[k] for k in sorted(ut)]


def atr(b: list[Bar], i: int) -> float:
    tr = [max(b[j][2] - b[j][3], abs(b[j][2] - b[j - 1][4]), abs(b[j][3] - b[j - 1][4]))
          for j in range(i - ATR_N + 1, i + 1)]
    return sum(tr) / ATR_N


def is_roll(d: str) -> bool:
    x = date.fromisoformat(d)
    return x.month in RULL_MND and x.day <= 7


def follow(b: list[Bar], i: int, side: str) -> dict:
    """Følg signalet fra dag i: status, stopp nå og resultat etter kostnader."""
    k, a = (1 if side == "buy" else -1), atr(b, i)
    if i + 1 >= len(b):
        return {"status": "ny", "stop": b[i][4] - k * STOPP_ATR * a, "entry": None}
    entry = best = b[i + 1][1]
    stop = entry - k * STOPP_ATR * a
    ut, j, status = b[-1][4], len(b) - 1, "åpen"
    for n in range(i + 1, len(b)):
        _, o, h, lo, c = b[n]
        if n > i + 1 and k * (o - stop) <= 0:
            ut, j, status = o, n, "lukket"
            break
        if (lo if k > 0 else -h) <= k * stop:
            ut, j, status = stop, n, "lukket"
            break
        if k * (c - best) > 0:
            best = c
            stop = best - k * STOPP_ATR * a
    dager = (date.fromisoformat(b[j][0]) - date.fromisoformat(b[i + 1][0])).days
    kost = SPREAD + NATT[side] * dager
    return {"status": status, "entry": entry, "entry_date": b[i + 1][0], "stop": stop, "exit": ut,
            "exit_date": b[j][0] if status == "lukket" else None, "days": dager,
            "result_pct": round(100 * (k * (ut / entry - 1) - kost), 2),
            "r": round((k * (ut - entry) - kost * entry) / (STOPP_ATR * a), 2)}


def wind(pressure: dict, side: str) -> str:
    net = sum(pressure.values()) * (1 if side == "buy" else -1)
    return "medvind" if net >= 2 else "motvind" if net <= -2 else "nøytral"


def skilling_factor(b: list[Bar]) -> dict | None:
    """Skillings sukker følger ofte en annen kontrakt enn Yahoo. Forholdet mellom dem på siste
    felles dag brukes til å regne nivåene om. Finnes bare på PC-en; skyen beholder forrige."""
    if not SKILLING_DB.exists():
        return None
    try:
        with sqlite3.connect(f"file:{SKILLING_DB}?mode=ro", uri=True) as c:
            rows = c.execute("SELECT ts, close FROM prices WHERE symbol='Sugar' AND tf='D1' "
                             "ORDER BY ts DESC LIMIT 10").fetchall()
    except sqlite3.Error:
        return None
    # Skillings dagsbar er merket kvelden før handelsdagen.
    sk = {(datetime.fromisoformat(t.replace("Z", "+00:00")) + timedelta(hours=3)).date().isoformat(): v
          for t, v in rows}
    for d, *_, c_ in reversed(b[-10:]):
        if d in sk:
            return {"factor": round(sk[d] / c_, 5), "asof": d}
    return None


def update_log(path: Path, b: list[Bar], pressure: dict, ai: dict | None) -> list[dict]:
    """Før nytt AI-signal og oppdater åpne. Ett signal om gangen. Lukkede rader røres aldri."""
    log = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    # Inngang er første bar ETTER `after`, aldri en åpning som var passert da AI-en vurderte.
    def siste(d: str) -> int | None:
        return next((i for i in range(len(b) - 1, ATR_N, -1) if b[i][0] <= d), None)

    for row in log:
        if row["version"] == VERSJON and row["status"] != "lukket" and siste(row["after"]) is not None:
            row.update(follow(b, siste(row["after"]), row["side"]))
    aktive = [r for r in log if r["version"] == VERSJON and r["status"] != "lukket"]
    if ai and ai.get("side") in ("buy", "sell") and ai.get("confidence") == "høy" and not aktive:
        tid = datetime.fromisoformat(ai["made_utc"])
        fersk = datetime.now(timezone.utc) - tid < timedelta(days=3)
        after = (tid.date() if tid.hour >= 8 else tid.date() - timedelta(days=1)).isoformat()
        i = siste(after)
        if fersk and i is not None and not any(r["ai_utc"] == ai["made_utc"] for r in log):
            log.append({"version": VERSJON, "ai_utc": ai["made_utc"], "after": after, "side": ai["side"],
                        "wind": wind(pressure, ai["side"]), "reason": ai.get("reason"),
                        "close": b[i][4], **follow(b, i, ai["side"])})
    path.write_text(json.dumps(log, ensure_ascii=False, indent=1), encoding="utf-8")
    return log


def build(pressure: dict, data_dir: Path, prev: dict | None = None) -> dict:
    b = fetch_bars()
    ai_path = data_dir / "sugar_ai.json"
    ai = json.loads(ai_path.read_text(encoding="utf-8")) if ai_path.exists() else None
    log = update_log(data_dir / "sugar_signals.json", b, pressure, ai)
    w, c, a = b[-VINDU:], b[-1][4], atr(b, len(b) - 1)
    hi, lo = max(x[2] for x in w), min(x[3] for x in w)
    mine = [r for r in log if r["version"] == VERSJON]
    aktiv = next((r for r in mine if r["status"] != "lukket"), None)
    ferdig = [r for r in mine if r["status"] == "lukket"]
    return {
        "asof": b[-1][0], "version": VERSJON, "close": c, "active": aktiv, "ai": ai,
        "high20": hi, "low20": lo, "pos": round(100 * (c - lo) / (hi - lo), 1) if hi > lo else 50,
        "wind_buy": wind(pressure, "buy"), "roll": is_roll(date.today().isoformat()),
        "stop_pct": round(100 * STOPP_ATR * a / c, 1),
        "cost_14d_pct": {k: round(100 * (SPREAD + v * 14), 1) for k, v in NATT.items()},
        "skilling": skilling_factor(b) or (prev or {}).get("skilling"),
        "record": {"closed": len(ferdig), "wins": sum(r["result_pct"] > 0 for r in ferdig),
                   "sum_pct": round(sum(r["result_pct"] for r in ferdig), 1)},
    }
