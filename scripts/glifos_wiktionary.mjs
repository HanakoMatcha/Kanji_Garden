// Rellena la columna "Glyph origin (Wikt)" de la tabla kanji con la sección «Glyph origin»
// de Wiktionary en inglés (bloques Translingual, Chinese y Japanese). No toca "Etimología".
//
//   node scripts/glifos_wiktionary.mjs                 → solo los kanji que aún no se han consultado
//   node scripts/glifos_wiktionary.mjs --todos         → vuelve a consultar todos
//   node scripts/glifos_wiktionary.mjs --solo 日,江,働 --seco   → prueba: muestra, no escribe
//   --limite N                                          → como mucho N kanji en esta ejecución
//
// Necesita SUPABASE_SECRET_KEY (salvo con --solo y --seco). Wiktionary limita mucho las
// peticiones que renderizan páginas, así que se agrupan ~40 kanji por petición y se respeta
// su "Retry-After".
import { htmlATexto, separarLote } from "./wikt_html.mjs";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const API = "https://en.wiktionary.org/w/api.php";
const UA = process.env.WIKT_UA || "glyph-origin-fetcher/1.0 (Node.js; one-off batch job)";
const COLUMNA = "Glyph origin (Wikt)";
const IDIOMAS = ["Translingual", "Chinese", "Japanese"];
const LOTE_TEXTO = 50; // títulos por consulta de wikitexto (máximo de la API)
const LOTE_RENDER = 40; // kanji por petición de renderizado
const PAUSA_MS = 1500; // entre peticiones a Wiktionary

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const TODOS = args.includes("--todos");
const SECO = args.includes("--seco");
const SOLO = opcion("--solo");
const LIMITE = Number(opcion("--limite")) || Infinity;

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ultimaPeticion = 0;

async function wikt(params, post = false) {
  for (let intento = 1; intento <= 8; intento++) {
    const espera = ultimaPeticion + PAUSA_MS - Date.now();
    if (espera > 0) await esperar(espera);
    ultimaPeticion = Date.now();
    const cuerpo = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
    const res = post
      ? await fetch(API, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: cuerpo })
      : await fetch(`${API}?${cuerpo}`, { headers: { "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) {
      const s = Number(res.headers.get("retry-after")) || 10 * intento;
      console.log(`  Wiktionary pide esperar ${s} s (HTTP ${res.status})`);
      await esperar((s + 1) * 1000);
      continue;
    }
    const datos = await res.json();
    if (datos.error?.code === "maxlag") { await esperar(6000); continue; }
    if (datos.error) throw new Error(`Wiktionary: ${datos.error.code} ${datos.error.info}`);
    return datos;
  }
  throw new Error("Wiktionary no responde tras varios intentos");
}

// Secciones "Glyph origin" de una página, con el idioma (encabezado de nivel 2) en que están.
function seccionesGlifo(wikitexto) {
  const encabezados = [...wikitexto.matchAll(/^(={2,6})\s*(.+?)\s*\1\s*$/gm)];
  const salida = [];
  let idioma = "";
  encabezados.forEach((m, i) => {
    if (m[1].length === 2) idioma = m[2];
    if (m[2] !== "Glyph origin" || !IDIOMAS.includes(idioma)) return;
    const fin = i + 1 < encabezados.length ? encabezados[i + 1].index : wikitexto.length;
    const texto = wikitexto.slice(m.index + m[0].length, fin).trim();
    if (texto) salida.push({ idioma, texto });
  });
  return salida.sort((a, b) => IDIOMAS.indexOf(a.idioma) - IDIOMAS.indexOf(b.idioma));
}

async function wikitextos(kanjis) {
  const r = await wikt({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: kanjis.join("|") });
  const mapa = new Map();
  for (const p of r.query?.pages || []) {
    if (p.missing || !p.revisions) continue;
    mapa.set(p.title, p.revisions[0].slots.main.content);
  }
  return mapa;
}

// Renderiza varios kanji en una sola petición. Las plantillas que calculan la lectura en chino
// antiguo (OC) del propio carácter usan el título de la página, que en un lote es uno solo: por
// eso cada kanji lleva además una «sonda» que da su OC correcta, y se sustituye después.
async function renderizar(pendientes) {
  let texto = "__NOTOC__\n";
  const piezas = [];
  for (const { kanji, secciones } of pendientes) {
    for (const s of secciones) {
      piezas.push({ kanji, tipo: "KGMARCA" });
      texto += `\n==${s.idioma}==\n===KGMARCA ${piezas.length - 1}===\n${s.texto}\n`;
    }
    piezas.push({ kanji, tipo: "KGOC" });
    texto += `\n==Chinese==\n===KGOC ${piezas.length - 1}===\n{{Han compound|一|${kanji}|ls=psc|c1=s|c2=p}}\n`;
  }
  const r = await wikt({ action: "parse", title: "一", contentmodel: "wikitext", prop: "text", disableeditsection: "1", disablelimitreport: "1", text: texto }, true);
  const resultado = new Map(pendientes.map((p) => [p.kanji, { textos: [], oc: null }]));
  for (const b of separarLote(r.parse.text)) {
    const pieza = piezas[b.n];
    if (!pieza) continue;
    const t = htmlATexto(b.html);
    const destino = resultado.get(pieza.kanji);
    if (pieza.tipo === "KGOC") {
      const m = t.match(/\(OC ([^)]+)\)\s*$/);
      destino.oc = m ? m[1].trim() : null;
    } else if (t && !/Lua error/i.test(t)) {
      destino.textos.push(t);
    }
  }
  const final = new Map();
  for (const [kanji, { textos, oc }] of resultado) {
    const corregidos = textos.map((t) =>
      t.replace(/(\(形聲\s*\/\s*形声), OC [^)]*\)/g, (_, a) => (oc ? `${a}, OC ${oc})` : `${a})`))
    );
    final.set(kanji, [...new Set(corregidos)].join("\n\n").slice(0, 8000));
  }
  return final;
}

async function leerKanjiSupabase() {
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

async function guardar(id, valor) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji?id=eq.${id}`, {
    method: "PATCH",
    headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ [COLUMNA]: valor }),
  });
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status} al guardar id ${id}: ${(await res.text()).slice(0, 200)}`);
}

// ------------------------------------------------------------------ principal
let objetivo;
if (SOLO) {
  objetivo = SOLO.split(/[,\s]+/).filter(Boolean).map((k) => ({ id: null, kanji: k }));
} else {
  if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
  const filas = await leerKanjiSupabase();
  if (filas.length && !(COLUMNA in filas[0])) {
    console.error(`La tabla kanji no tiene la columna "${COLUMNA}": ejecuta antes supabase/glifos.sql.`);
    process.exit(1);
  }
  objetivo = filas
    .filter((f) => f.Kanji && (TODOS || f[COLUMNA] == null))
    .map((f) => ({ id: f.id, kanji: String(f.Kanji).trim() }));
}
objetivo = objetivo.slice(0, LIMITE);
console.log(`Kanji a consultar: ${objetivo.length}${SECO ? " (prueba: no se escribe nada)" : ""}`);

let conGlifo = 0, sinGlifo = 0, hechos = 0;
for (let i = 0; i < objetivo.length; i += LOTE_TEXTO) {
  const lote = objetivo.slice(i, i + LOTE_TEXTO);
  const textos = await wikitextos(lote.map((x) => x.kanji));
  const conSecciones = [], vacios = [];
  for (const x of lote) {
    const secciones = seccionesGlifo(textos.get(x.kanji) || "");
    (secciones.length ? conSecciones : vacios).push({ ...x, secciones });
  }
  const resultados = new Map();
  for (let j = 0; j < conSecciones.length; j += LOTE_RENDER) {
    for (const [k, v] of await renderizar(conSecciones.slice(j, j + LOTE_RENDER))) resultados.set(k, v);
  }
  for (const x of [...conSecciones, ...vacios]) {
    const valor = resultados.get(x.kanji) || "";
    if (valor) conGlifo++; else sinGlifo++;
    if (SECO) console.log(`\n===== ${x.kanji}\n${valor || "(sin Glyph origin)"}`);
    else await guardar(x.id, valor); // "" = consultado y sin datos: no se vuelve a pedir
  }
  hechos += lote.length;
  console.log(`Progreso: ${hechos}/${objetivo.length} · con Glyph origin: ${conGlifo} · sin datos: ${sinGlifo}`);
}
console.log("Terminado.");
