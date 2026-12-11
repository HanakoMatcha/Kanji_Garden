// Informe: para las fichas que siguen sin significado (ni propio ni heredado), busca
// definiciones en Unihan (kDefinition, en inglés) y en Wiktionary (Definitions en
// Chinese/Japanese/Translingual), y sus registros históricos (Shuōwén, Kangxi, Hanyu Da
// Zidian, Guangyun, estándares nacionales). Solo informa: no escribe nada en Supabase.
//
//   UNIHAN_DIR=dir node scripts/fuentes_significado.mjs        → informe en ./informe-significados
//   node scripts/fuentes_significado.mjs --solo 茻,匄 [--sin-unihan]   → prueba sin Supabase
import fs from "node:fs";
import path from "node:path";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const UNIHAN_DIR = process.env.UNIHAN_DIR || "";
const SALIDA = process.env.SALIDA || "informe-significados";
const API = "https://en.wiktionary.org/w/api.php";
const UA = process.env.WIKT_UA || "kanji-garden-meanings/1.0 (Node.js; batch job)";
const PAUSA_MS = 1500;

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const SOLO = opcion("--solo");
const SIN_UNIHAN = args.includes("--sin-unihan");

const valor = (f, n) => String(f[n] ?? "").trim();
const kanjisDe = (t) => Array.from(new Set(String(t || "").match(/[㐀-䶿一-鿿豈-﫿\u{20000}-\u{2FA1F}\u{30000}-\u{323AF}]/gu) || []));

// kDefinition de Unihan_Readings.txt → Map(carácter → definición).
export function definicionesUnihan(texto) {
  const mapa = new Map();
  for (const linea of texto.split("\n")) {
    const [cp, campo, v] = linea.split("\t");
    if (campo === "kDefinition" && v) mapa.set(String.fromCodePoint(parseInt(cp.slice(2), 16)), v.trim());
  }
  return mapa;
}

// Registros históricos en Unihan: diccionarios (Kangxi, Hanyu Da Zidian, Guangyun) y
// estándares nacionales que lo incluyen (G China, T Taiwán, J Japón, K Corea, V Vietnam…).
const CAMPOS_DICC = { kKangXi: "Kangxi", kHanYu: "Hanyu Da Zidian", kSBGY: "Guangyun" };
export function registrosUnihan(textos) {
  const mapa = new Map();
  const de = (c) => { if (!mapa.has(c)) mapa.set(c, { dicc: {}, estandares: new Set() }); return mapa.get(c); };
  for (const texto of textos) {
    for (const linea of texto.split("\n")) {
      const [cp, campo, v] = linea.split("\t");
      if (!v || !cp?.startsWith("U+")) continue;
      const c = String.fromCodePoint(parseInt(cp.slice(2), 16));
      if (CAMPOS_DICC[campo]) de(c).dicc[CAMPOS_DICC[campo]] = v.trim().split(" ")[0];
      const m = campo.match(/^kIRG_(\w+)Source$/);
      if (m) de(c).estandares.add(m[1]);
    }
  }
  return mapa;
}

// Referencias de {{Han ref}} en Wiktionary y si cita el Shuōwén.
export function registrosWikt(wikitexto) {
  const t = wikitexto || "";
  const ref = t.match(/\{\{\s*Han ref\s*\|([^}]*)\}\}/);
  const p = {};
  if (ref) ref[1].split("|").forEach((x) => { const i = x.indexOf("="); if (i > 0) p[x.slice(0, i).trim()] = x.slice(i + 1).trim(); });
  return { kangxi: p.kx || "", hanyu: p.hdz || "", shuowen: /Shuowen|說文|说文|Shuōwén/i.test(t) };
}

const textoRegistros = (u, w) => {
  const partes = [];
  if (w?.shuowen) partes.push("Shuōwén: citado");
  const kx = u?.dicc.Kangxi || w?.kangxi;
  if (kx) partes.push(`Kangxi: ${kx}`);
  const hd = u?.dicc["Hanyu Da Zidian"] || w?.hanyu;
  if (hd) partes.push(`Hanyu Da Zidian: ${hd}`);
  if (u?.dicc.Guangyun) partes.push(`Guangyun: ${u.dicc.Guangyun}`);
  if (u?.estandares.size) partes.push(`estándares: ${Array.from(u.estandares).sort().join(", ")}`);
  return partes.join(" · ");
};

// Primeras definiciones (# …) de Wiktionary en Translingual/Chinese/Japanese, en texto simple.
export function definicionesWikt(wikitexto) {
  const salida = [];
  let idioma = "";
  let enDef = false;
  for (const linea of (wikitexto || "").split("\n")) {
    const enc = linea.match(/^(={2,6})\s*(.+?)\s*\1\s*$/);
    if (enc) {
      if (enc[1].length === 2) idioma = enc[2];
      enDef = ["Translingual", "Chinese", "Japanese"].includes(idioma) && /^(Definitions|Noun|Verb|Adjective|Particle|Adverb)$/.test(enc[2]);
      continue;
    }
    if (!enDef || !/^#(?![*:])/.test(linea)) continue;
    let t = linea.replace(/^#+\s*/, "");
    if (/\{\{\s*(zh|ja)-see|\{\{\s*rfdef/.test(t)) continue;
    t = t.replace(/\{\{\s*(?:lb|label|zh-alt-form|q|qual)\s*\|[^}]*\}\}/g, "")
      .replace(/\{\{[^{}|]*\|(?:[^{}|]*\|)*?([^{}|=]+)\}\}/g, "$1")
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
      .replace(/'{2,}/g, "")
      .replace(/\s+/g, " ").trim();
    if (t && !/^\d+$/.test(t) && !salida.includes(t)) salida.push(t);
    if (salida.length >= 3) break;
  }
  return salida.join("; ");
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ultima = 0;
async function wikitextos(titulos) {
  for (let intento = 1; intento <= 8; intento++) {
    const espera = ultima + PAUSA_MS - Date.now();
    if (espera > 0) await esperar(espera);
    ultima = Date.now();
    const q = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: titulos.join("|") });
    const res = await fetch(`${API}?${q}`, { headers: { "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) {
      const s = Number(res.headers.get("retry-after")) || 10 * intento;
      await esperar((s + 1) * 1000);
      continue;
    }
    const d = await res.json();
    if (d.error?.code === "maxlag") { await esperar(6000); continue; }
    if (d.error) throw new Error(`Wiktionary: ${d.error.code} ${d.error.info}`);
    const mapa = new Map();
    for (const p of d.query?.pages || []) if (!p.missing && p.revisions) mapa.set(p.title, p.revisions[0].slots.main.content);
    return mapa;
  }
  throw new Error("Wiktionary no responde tras varios intentos");
}

async function leerKanji() {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji?select=*&order=id`, {
      headers: { apikey: CLAVE, Range: `${desde}-${desde + 999}`, "Range-Unit": "items" },
    });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const lote = await res.json();
    filas.push(...lote);
    if (lote.length < 1000) break;
  }
  return filas;
}

// Las fichas sin significado que el build tampoco puede heredar (misma lógica que build_test.js).
function sinSignificado(filas) {
  const sig = new Set(filas.filter((f) => valor(f, "Significado")).map((f) => valor(f, "Kanji")));
  const nuevoDe = new Map();
  for (const f of filas) for (const a of kanjisDe(valor(f, "Kyujitai (Kanji Antiguo)"))) if (a !== valor(f, "Kanji") && !nuevoDe.has(a)) nuevoDe.set(a, valor(f, "Kanji"));
  return filas.map((f) => valor(f, "Kanji")).filter((k, i) => {
    if (!k || sig.has(k)) return false;
    const v = valor(filas[i], "Variante de");
    if (/^[—–-]$/.test(v)) return true;
    return !kanjisDe(v).some((c) => sig.has(c)) && !sig.has(nuevoDe.get(k));
  });
}

const csv = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);

// ------------------------------------------------------------------ principal
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let objetivo;
  if (SOLO) objetivo = SOLO.split(/[,\s]+/).filter(Boolean);
  else {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    objetivo = sinSignificado(await leerKanji());
  }
  console.log(`Fichas sin significado: ${objetivo.length}`);
  let unihan = new Map();
  let regU = new Map();
  if (!SIN_UNIHAN) {
    if (!UNIHAN_DIR) { console.error("Falta UNIHAN_DIR (carpeta con Unihan_Readings.txt)."); process.exit(1); }
    const leer = (n) => { const f = path.join(UNIHAN_DIR, n); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; };
    unihan = definicionesUnihan(leer("Unihan_Readings.txt"));
    regU = registrosUnihan([leer("Unihan_DictionaryIndices.txt"), leer("Unihan_IRGSources.txt")]);
  }
  const wikt = new Map();
  const regW = new Map();
  for (let i = 0; i < objetivo.length; i += 50) {
    const textos = await wikitextos(objetivo.slice(i, i + 50));
    for (const k of objetivo.slice(i, i + 50)) {
      wikt.set(k, definicionesWikt(textos.get(k)));
      regW.set(k, registrosWikt(textos.get(k)));
    }
  }
  const filas = objetivo.map((k) => ({ k, u: unihan.get(k) || "", w: wikt.get(k) || "", r: textoRegistros(regU.get(k), regW.get(k)) }));
  const conU = filas.filter((f) => f.u).length, conW = filas.filter((f) => f.w).length, ninguna = filas.filter((f) => !f.u && !f.w).length;
  fs.mkdirSync(SALIDA, { recursive: true });
  fs.writeFileSync(path.join(SALIDA, "significados.csv"), "kanji,unicode,unihan_kDefinition,wiktionary,registros_historicos\n" +
    filas.map((f) => [f.k, `U+${f.k.codePointAt(0).toString(16).toUpperCase()}`, f.u, f.w, f.r].map(csv).join(",")).join("\n") + "\n");
  fs.writeFileSync(path.join(SALIDA, "significados.txt"), `Fuentes de significado para las fichas sin significado (${filas.length})\n` +
    `Con definición en Unihan: ${conU} · en Wiktionary: ${conW} · en ninguna: ${ninguna}\n\n` +
    filas.map((f, i) => `${i + 1}. ${f.k}\n   Unihan: ${f.u || "—"}\n   Wiktionary: ${f.w || "—"}\n   Registros: ${f.r || "—"}`).join("\n") + "\n");
  console.log(`Con definición en Unihan: ${conU} · en Wiktionary: ${conW} · en ninguna: ${ninguna}`);
  filas.slice(0, 15).forEach((f) => console.log(`  ${f.k} · Unihan: ${f.u || "—"} · Wiktionary: ${f.w || "—"} · Registros: ${f.r || "—"}`));
}
