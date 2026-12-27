"""Logger sukkernyheter fra Google News til data/sugar_news.db. Handler ikke og vurderer ikke.

`forst_sett` er når VI så saken, `publisert` er når kilden sier den kom. Rader endres aldri etterpå.
Ett kall om gangen med pause (gratiskilde).
"""
import re, sqlite3, sys, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

DB = Path(__file__).resolve().parent.parent / "data/sugar_news.db"
SOK = {
    "marked_en": ("en", "US", "US:en", 'sugar futures OR "raw sugar" OR "sugar prices"'),
    "india_en": ("en", "IN", "IN:en", "sugar export OR sugar mills OR ethanol sugarcane India"),
    "india_hi": ("hi", "IN", "IN:hi", "चीनी निर्यात OR गन्ना OR चीनी मिल"),
    "brasil_marked": ("pt-BR", "BR", "BR:pt-419", "UNICA cana moagem OR açúcar exportação OR safra cana"),
    "brasil_vaer": ("pt-BR", "BR", "BR:pt-419", "cana geada OR cana seca OR canavial chuva"),
    "brasil_etanol": ("pt-BR", "BR", "BR:pt-419", "etanol hidratado preço OR etanol usinas"),
    "thailand": ("th", "TH", "TH:th", "ส่งออกน้ำตาล OR ราคาอ้อย OR ผลผลิตอ้อย"),
}


def main():
    DB.parent.mkdir(exist_ok=True)
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS nyheter(nokkel TEXT PRIMARY KEY, sok TEXT, tittel TEXT, kilde TEXT, publisert TEXT, forst_sett TEXT, url TEXT)")
    feil = 0
    for sok, (hl, gl, ceid, q) in SOK.items():
        u = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q + " when:3d", "hl": hl, "gl": gl, "ceid": ceid})
        try:
            raa = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=20).read()
            saker = ET.fromstring(raa).findall(".//item")
        except Exception as e:
            print(sok, "FEIL", type(e).__name__, file=sys.stderr); feil += 1; continue
        naa = datetime.now(timezone.utc).isoformat(timespec="seconds"); nye = 0
        for i in saker:
            kilde = i.findtext("source") or ""; t = i.findtext("title") or ""
            t = t.removesuffix(" - " + kilde).strip()
            nokkel = re.sub(r"[\W_]+", "", t.lower()) if hl != "hi" and hl != "th" else "".join(t.split())
            try: pub = parsedate_to_datetime(i.findtext("pubDate")).astimezone(timezone.utc).isoformat()
            except Exception: pub = None
            if nokkel: nye += c.execute("INSERT OR IGNORE INTO nyheter VALUES(?,?,?,?,?,?,?)", (nokkel, sok, t, kilde, pub, naa, i.findtext("link"))).rowcount
        c.commit(); print(f"{sok}: {len(saker)} treff, {nye} nye"); time.sleep(2)
    print("totalt", c.execute("SELECT count(*) FROM nyheter").fetchone()[0])
    return feil < len(SOK)


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
