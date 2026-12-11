// Busca relaciones entre caracteres (variantes, tradicional/simplificado, derivados…) en
// Unihan y Wiktionary para los kanji que ya tienen ficha y escribe un informe. Con --guardar
// además reemplaza esas relaciones en la tabla relaciones de Supabase (supabase/relaciones.sql).
//
//   UNIHAN_DIR=dir node scripts/relaciones.mjs              → informe en ./informe-relaciones
//   node scripts/relaciones.mjs --solo 中,巛 [--sin-unihan]  → prueba con esos, sin Supabase
//   --limite N                                              → como mucho N kanji de Wiktionary
//
// Unihan: Unihan_Variants.txt (https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip).
// Wiktionary: secciones «Derived characters», «Related characters», «Alternative forms» y
// el parámetro alt= de {{zh-forms}}.
import fs from "node:fs";
import path from "node:path";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const UNIHAN_DIR = process.env.UNIHAN_DIR || "";
const SALIDA = process.env.SALIDA || "informe-relaciones";
const API = "https://en.wiktionary.org/w/api.php";
const UA = process.env.WIKT_UA || "kanji-garden-relations/1.0 (Node.js; batch job)";
const LOTE = 50;
const PAUSA_MS = 1500;

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const SOLO = opcion("--solo");
const SIN_UNIHAN = args.includes("--sin-unihan");
const LIMITE = Number(opcion("--limite")) || Infinity;
const GUARDAR = args.includes("--guardar");

export const TIPOS_UNIHAN = {
  kTraditionalVariant: "tradicional",
  kSimplifiedVariant: "simplificado",
  kSemanticVariant: "variante semántica",
  kSpecializedSemanticVariant: "variante semántica parcial",
  kZVariant: "variante de forma",
};

const deCodigo = (u) => String.fromCodePoint(parseInt(u.replace(/^U\+/, ""), 16));
const hanDe = (t) => Array.from(new Set(String(t || "").match(/\p{Script=Han}/gu) || []));

// Unihan_Variants.txt → [{a, b, tipo, fuente}]. Las líneas son "U+4E7E\tkSemanticVariant\tU+5E72<kMatthews U+...".
export function relacionesUnihan(texto) {
  const salida = [];
  for (const linea of texto.split("\n")) {
    if (!linea || linea.startsWith("#")) continue;
    const [cp, campo, valor] = linea.split("\t");
    const tipo = TIPOS_UNIHAN[campo];
    if (!tipo || !valor) continue;
    const a = deCodigo(cp);
    for (const m of valor.matchAll(/U\+([0-9A-F]{4,6})/g)) {
      const b = String.fromCodePoint(parseInt(m[1], 16));
      if (b !== a) salida.push({ a, b, tipo, fuente: "Unihan" });
    }
  }
  return salida;
}

// Secciones de nivel ≥3 de un wikitexto, con el idioma (nivel 2) en que están.
function secciones(wikitexto) {
  const enc = [...wikitexto.matchAll(/^(={2,6})\s*(.+?)\s*\1\s*$/gm)];
  const salida = [];
  let idioma = "";
  enc.forEach((m, i) => {
    if (m[1].length === 2) { idioma = m[2]; return; }
    salida.push({ idioma, titulo: m[2], texto: wikitexto.slice(m.index + m[0].length, i + 1 < enc.length ? enc[i + 1].index : wikitexto.length) });
  });
  return salida;
}

// Quita plantillas de notas ({{q|…}}, {{i|…}}…), que mencionan otros caracteres de pasada.
function sinNotas(texto) {
  let t = texto;
  for (;;) {
    const i = t.search(/\{\{\s*(q|qual|qualifier|i|gloss|sense)\s*\|/);
    if (i === -1) return t;
    let nivel = 0, fin = i;
    for (; fin < t.length; fin++) {
      if (t.startsWith("{{", fin)) { nivel++; fin++; }
      else if (t.startsWith("}}", fin)) { nivel--; fin++; if (nivel === 0) break; }
    }
    t = t.slice(0, i) + t.slice(fin + 1);
  }
}

const IDIOMAS = ["Translingual", "Chinese", "Japanese"];
const TIPOS_WIKT = { "Derived characters": "derivado", "Related characters": "relacionado", "Alternative forms": "forma alternativa" };
const unSoloHan = (t) => { const x = t.trim(); return [...x].length === 1 && /\p{Script=Han}/u.test(x) ? x : null; };

// Wikitexto de la página de un kanji → [{a, b, tipo, fuente}].
export function relacionesWikt(kanji, wikitexto) {
  const salida = [];
  const apuntar = (b, tipo) => { if (b && b !== kanji) salida.push({ a: kanji, b, tipo, fuente: "Wiktionary" }); };
  for (const s of secciones(wikitexto || "")) {
    const tipo = TIPOS_WIKT[s.titulo];
    if (!tipo || !IDIOMAS.includes(s.idioma)) continue;
    const t = sinNotas(s.texto).replace(/<!--[\s\S]*?-->/g, "");
    for (const m of t.matchAll(/\{\{\s*charlist\s*\|([^}]*)\}\}/g)) {
      m[1].split("|").filter((p) => !p.includes("=")).forEach((p) => hanDe(p).forEach((c) => apuntar(c, tipo)));
    }
    for (const m of t.matchAll(/\{\{\s*(?:l|m|l-lite|zh-l|ja-l)\s*\|[^|}]*\|([^|}]+)/g)) apuntar(unSoloHan(m[1]), tipo);
    for (const m of t.matchAll(/\[\[([^\]|#]+)/g)) apuntar(unSoloHan(m[1]), tipo);
  }
  for (const m of (wikitexto || "").matchAll(/\{\{zh-forms\|([^}]*)\}\}/g)) {
    const alt = m[1].split("|").find((p) => p.trim().startsWith("alt="));
    if (alt) alt.slice(alt.indexOf("=") + 1).split(",").forEach((x) => apuntar(unSoloHan(x.split(":")[0]), "forma alternativa"));
  }
  return salida;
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
      console.log(`  Wiktionary pide esperar ${s} s (HTTP ${res.status})`);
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
    const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji?select=Kanji&order=id`, {
      headers: { apikey: CLAVE, Range: `${desde}-${desde + 999}`, "Range-Unit": "items" },
    });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const lote = await res.json();
    filas.push(...lote);
    if (lote.length < 1000) break;
  }
  return filas.map((f) => String(f.Kanji || "").trim()).filter(Boolean);
}

async function supabase(metodo, ruta, cuerpo) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new Error(`Supabase HTTP ${res.status} en ${ruta}: ¿ejecutaste supabase/relaciones.sql? ${(await res.text()).slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status} en ${ruta}: ${(await res.text()).slice(0, 200)}`);
}

// Reemplaza las relaciones de las fuentes consultadas por las nuevas.
async function guardarRelaciones(rel, fuentes) {
  for (const f of fuentes) await supabase("DELETE", `relaciones?fuente=eq.${encodeURIComponent(f)}`);
  for (let i = 0; i < rel.length; i += 1000) {
    await supabase("POST", "relaciones", rel.slice(i, i + 1000).map(({ a, b, tipo, fuente }) => ({ kanji: a, relacionado: b, tipo, fuente })));
    if ((i / 1000) % 20 === 0) console.log(`  guardadas ${Math.min(i + 1000, rel.length)}/${rel.length}`);
  }
  console.log(`Guardadas ${rel.length} relaciones en Supabase (${fuentes.join(", ")}).`);
}

const csv = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);

// ------------------------------------------------------------------ principal
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let kanjis;
  if (SOLO) kanjis = SOLO.split(/[,\s]+/).filter(Boolean);
  else {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    kanjis = await leerKanji();
  }
  const conFicha = new Set(kanjis);
  console.log(`Kanji con ficha: ${conFicha.size}`);

  const todas = [];
  if (!SIN_UNIHAN) {
    if (!UNIHAN_DIR) { console.error("Falta UNIHAN_DIR (carpeta con Unihan_Variants.txt)."); process.exit(1); }
    const u = relacionesUnihan(fs.readFileSync(path.join(UNIHAN_DIR, "Unihan_Variants.txt"), "utf8"));
    const propias = u.filter((r) => conFicha.has(r.a));
    console.log(`Unihan: ${u.length} relaciones en total, ${propias.length} desde kanji con ficha`);
    todas.push(...propias);
  }
  const consultar = kanjis.slice(0, LIMITE);
  for (let i = 0; i < consultar.length; i += LOTE) {
    const lote = consultar.slice(i, i + LOTE);
    const textos = await wikitextos(lote);
    for (const k of lote) {
      todas.push(...relacionesWikt(k, textos.get(k)));
      if (process.env.VOLCAR_WIKT) fs.writeFileSync(path.join(process.env.VOLCAR_WIKT, `${k}.txt`), textos.get(k) || "");
    }
    if ((i / LOTE) % 20 === 0 || i + LOTE >= consultar.length) console.log(`Wiktionary: ${Math.min(i + LOTE, consultar.length)}/${consultar.length}`);
  }

  // Sin duplicados (misma pareja, tipo y fuente).
  const vistas = new Set();
  const rel = todas.filter((r) => { const k = `${r.a}\t${r.b}\t${r.tipo}\t${r.fuente}`; if (vistas.has(k)) return false; vistas.add(k); return true; });

  const porTipo = new Map();
  rel.forEach((r) => { const k = `${r.fuente} · ${r.tipo}`; porTipo.set(k, (porTipo.get(k) || 0) + 1); });
  const nuevos = new Map();
  rel.forEach((r) => { if (!conFicha.has(r.b)) { if (!nuevos.has(r.b)) nuevos.set(r.b, new Set()); nuevos.get(r.b).add(`${r.a} (${r.tipo})`); } });
  const parejas = new Set(rel.map((r) => `${r.a}\t${r.b}`));

  fs.mkdirSync(SALIDA, { recursive: true });
  fs.writeFileSync(path.join(SALIDA, "relaciones.csv"), "kanji,relacionado,tipo,fuente,relacionado_tiene_ficha\n" +
    rel.map((r) => [r.a, r.b, r.tipo, r.fuente, conFicha.has(r.b) ? "sí" : "no"].map(csv).join(",")).join("\n") + "\n");
  const lineasNuevos = Array.from(nuevos).sort((a, b) => b[1].size - a[1].size).map(([c, d]) => `${c} · U+${c.codePointAt(0).toString(16).toUpperCase()} · ${d.size} · ${Array.from(d).join(", ")}`);
  fs.writeFileSync(path.join(SALIDA, "tarjetas_nuevas.txt"), `Caracteres relacionados que aún no tienen ficha (${nuevos.size})\nFormato: carácter · Unicode · nº de relaciones · desde dónde\n\n${lineasNuevos.join("\n")}\n`);

  const resumen = [
    `Relaciones encontradas: ${rel.length} (${parejas.size} parejas distintas)`,
    ...Array.from(porTipo).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k}: ${n}`),
    `Relaciones con caracteres que ya tienen ficha: ${rel.filter((r) => conFicha.has(r.b)).length}`,
    `Tarjetas nuevas que harían falta (todas las relaciones): ${nuevos.size}`,
    `  solo variantes, tradicional/simplificado, formas alternativas y relacionados: ${new Set(rel.filter((r) => !conFicha.has(r.b) && r.tipo !== "derivado").map((r) => r.b)).size}`,
    `  solo por ser derivados (caracteres que contienen al kanji): ${Array.from(nuevos).filter(([, d]) => Array.from(d).every((x) => x.endsWith("(derivado)"))).length}`,
  ];
  fs.writeFileSync(path.join(SALIDA, "resumen.txt"), resumen.join("\n") + "\n");
  if (GUARDAR) {
    if (SOLO || LIMITE !== Infinity) { console.error("--guardar no se puede usar con --solo ni --limite (borraría el resto)."); process.exit(1); }
    await guardarRelaciones(rel, SIN_UNIHAN ? ["Wiktionary"] : ["Unihan", "Wiktionary"]);
  }
  console.log(resumen.join("\n"));
  for (const k of (SOLO ? kanjis : ["中", "巛", "国"])) {
    const r = rel.filter((x) => x.a === k);
    if (r.length) console.log(`Ejemplo ${k}: ${r.map((x) => `${x.b} (${x.tipo}, ${x.fuente})`).join(" · ")}`);
  }
}
