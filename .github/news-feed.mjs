/* news-feed.mjs — NEU (2026-12-14)
   Läuft im GitHub-Workflow "News-Feed" (.github/workflows/news-feed.yml), NICHT im Browser.
   Holt den ForexFactory-Wochenkalender, behält nur High-Impact-Termine und schreibt
   news-feed.json ins Hauptverzeichnis. Die App (news.js) lädt diese Datei beim Öffnen.

   Die Datei wird nur neu geschrieben, wenn sich die Termine geändert haben — sonst
   entstünde alle zwei Stunden ein leerer Commit.

   Aufruf:  node .github/news-feed.mjs                 (Abruf aus dem Netz)
            node .github/news-feed.mjs test.json ...   (lokale Dateien statt Abruf, zum Testen)

   Ausgabeformat news-feed.json:
     { typ:"journal-news-feed", version:1, quelle:"ForexFactory", stand:<ISO>,
       wochen:[ { von:"JJJJ-MM-TT", bis:"JJJJ-MM-TT",
                  termine:[ {ts, d, c, n, f?, p?} ] } ] }
   termine hat dasselbe Format wie STATE.news.events in der App. */

import { readFile, writeFile } from "node:fs/promises";

const QUELLEN = [
  "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
  "https://nfs.faireconomy.media/ff_calendar_nextweek.json" // gibt es nicht immer — Fehler wird ignoriert
];
const ZIEL = new URL("../news-feed.json", import.meta.url);
const TZ = "Europe/Vienna";

// ForexFactory liefert Währungen, die App zeigt Länderkürzel wie beim Investing.com-Import.
const LAND = { USD:"US", EUR:"EU", GBP:"GB", JPY:"JP", CHF:"CH", AUD:"AU", NZD:"NZ", CAD:"CA", CNY:"CN" };

function wienDatum(ts){
  const o = {};
  new Intl.DateTimeFormat("en-CA", { timeZone:TZ, year:"numeric", month:"2-digit", day:"2-digit" })
    .formatToParts(new Date(ts)).forEach(p=>{ o[p.type] = p.value; });
  return `${o.year}-${o.month}-${o.day}`;
}
function plusTage(iso, n){
  const [y,m,d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m-1, d+n)).toISOString().slice(0,10);
}
function montag(iso){
  const [y,m,d] = iso.split("-").map(Number);
  const wt = (new Date(Date.UTC(y, m-1, d)).getUTCDay() + 6) % 7; // Mo=0
  return plusTage(iso, -wt);
}
// "0.3%" → "0,3%", "7.33M" → "7,33M" (wie im Investing.com-Import)
function zahl(s){ return String(s ?? "").trim().replace(/(\d)\.(\d)/g, "$1,$2").slice(0,20); }

// Eine Kalenderwoche von ForexFactory → { von, bis, termine } (oder null)
function wocheAus(liste){
  if(!Array.isArray(liste)) return null;
  const termine = [];
  const gesehen = new Set();
  for(const r of liste){
    if(!r || String(r.impact).toLowerCase() !== "high") continue;
    const ts = Date.parse(r.date);
    const n = String(r.title || "").replace(/\s+/g, " ").trim().slice(0,120);
    if(!Number.isFinite(ts) || !n) continue;
    const cur = String(r.country || "").trim().toUpperCase();
    const ev = { ts, d: wienDatum(ts), c: (LAND[cur] || cur).slice(0,6), n };
    const f = zahl(r.forecast), p = zahl(r.previous);
    if(f) ev.f = f;
    if(p) ev.p = p;
    const key = ev.ts + "|" + ev.c + "|" + ev.n.toLowerCase();
    if(gesehen.has(key)) continue;
    gesehen.add(key);
    termine.push(ev);
  }
  // Woche bestimmen: Montag, auf den die meisten Termine (auch die nicht-High) fallen.
  // So hat auch eine Woche ohne High-Impact-Termine (Feiertage) einen Zeitraum.
  const zaehler = {};
  for(const r of liste){
    const ts = Date.parse(r && r.date);
    if(Number.isFinite(ts)){ const mo = montag(wienDatum(ts)); zaehler[mo] = (zaehler[mo] || 0) + 1; }
  }
  const von = Object.keys(zaehler).sort((a,b)=> zaehler[b] - zaehler[a] || (a < b ? -1 : 1))[0];
  if(!von) return null;
  const bis = plusTage(von, 6);
  return {
    von, bis,
    termine: termine.filter(e=> e.d >= von && e.d <= bis)
      .sort((a,b)=> a.ts - b.ts || a.c.localeCompare(b.c))
  };
}

async function holen(url){
  const res = await fetch(url, { headers:{ "User-Agent":"Trading-Journal-News-Feed (GitHub Actions)", "Accept":"application/json" } });
  if(!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function main(){
  const dateien = process.argv.slice(2);
  const rohdaten = [];
  if(dateien.length){
    for(const f of dateien) rohdaten.push(JSON.parse(await readFile(f, "utf8")));
  }else{
    for(const [i, url] of QUELLEN.entries()){
      try{ rohdaten.push(await holen(url)); }
      catch(err){
        // Die aktuelle Woche ist Pflicht, die nächste optional.
        if(i === 0){ console.error("Abruf fehlgeschlagen:", err.message); process.exitCode = 1; return; }
        console.log("Hinweis:", err.message);
      }
    }
  }

  const wochen = [];
  for(const liste of rohdaten){
    const w = wocheAus(liste);
    if(w && !wochen.some(x=> x.von === w.von)) wochen.push(w);
  }
  wochen.sort((a,b)=> a.von < b.von ? -1 : 1);
  if(!wochen.length){ console.error("Keine verwertbaren Daten — news-feed.json bleibt unverändert."); process.exitCode = 1; return; }

  let alt = null;
  try{ alt = JSON.parse(await readFile(ZIEL, "utf8")); }catch(e){}
  if(alt && JSON.stringify(alt.wochen) === JSON.stringify(wochen)){
    console.log("Keine Änderung.");
    return;
  }
  const neu = { typ:"journal-news-feed", version:1, quelle:"ForexFactory", stand:new Date().toISOString(), wochen };
  await writeFile(ZIEL, JSON.stringify(neu, null, 1) + "\n");
  console.log("news-feed.json aktualisiert:", wochen.map(w=> `${w.von}–${w.bis}: ${w.termine.length} Termine`).join(", "));
}

main();
