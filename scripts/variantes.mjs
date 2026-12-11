// Rellena la columna "Variante de" de la tabla kanji para las fichas sin significado, con el
// carácter al que Wiktionary remite: {{zh-see|災|a}} («see 災»), {{ja-see|…}}, {{ko-see|…}}.
// El build usa esa columna para heredar el significado (p. ej. 𡿧 → 災).
//
//   node scripts/variantes.mjs                  → fichas sin significado aún no consultadas
//   node scripts/variantes.mjs --todos          → vuelve a consultar todas las sin significado
//   node scripts/variantes.mjs --seco           → prueba: muestra, no escribe
//   node scripts/variantes.mjs --solo 𡿧,𠁩 --seco  → prueba con esos, sin Supabase
//   --limite N                                  → como mucho N fichas
//   --fijar "𥫗=竹,釒=金"                        → escribe esos valores a mano (sin Wiktionary)
//
// "Variante de": NULL = sin consultar · '' = consultado y Wiktionary no remite a otro.
// Necesita supabase/variantes.sql (la columna y su permiso).

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const API = "https://en.wiktionary.org/w/api.php";
const UA = process.env.WIKT_UA || "kanji-garden-variants/1.0 (Node.js; batch job)";
const COLUMNA = "Variante de";
const LOTE = 50;
const PAUSA_MS = 1500;

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const TODOS = args.includes("--todos");
const SECO = args.includes("--seco");
const SOLO = opcion("--solo");
const LIMITE = Number(opcion("--limite")) || Infinity;
const FIJAR = opcion("--fijar");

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

// Caracteres a los que remite la página ("see …"), en el orden en que aparecen.
export function remiteA(kanji, wikitexto) {
  const salida = [];
  for (const m of (wikitexto || "").matchAll(/\{\{\s*(?:zh|ja|ko|vi)-see\s*\|([^|}]+)/g)) {
    const c = m[1].trim();
    if ([...c].length === 1 && /\p{Script=Han}/u.test(c) && c !== kanji && !salida.includes(c)) salida.push(c);
  }
  return salida;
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

async function guardar(id, valor) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji?id=eq.${id}`, {
    method: "PATCH",
    headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ [COLUMNA]: valor }),
  });
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status} al guardar id ${id}: ${(await res.text()).slice(0, 200)}`);
}

// ------------------------------------------------------------------ principal
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  if (FIJAR) {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    const pares = FIJAR.split(/[,\s]+/).filter(Boolean).map((p) => p.split("=").map((x) => x.trim()));
    if (pares.some((p) => p.length !== 2 || !p[0])) { console.error(`--fijar no válido: ${FIJAR}`); process.exit(1); }
    const filas = await leerKanji();
    for (const [k, v] of pares) {
      const fila = filas.find((f) => String(f.Kanji || "").trim() === k);
      if (!fila) { console.log(`  ${k}: no tiene ficha, se omite`); continue; }
      if (SECO) console.log(`  ${k} → ${v} (prueba)`);
      else { await guardar(fila.id, v); console.log(`  ${k} → ${v}`); }
    }
    console.log("Terminado.");
    process.exit(0);
  }
  let objetivo;
  let conSignificado = new Set();
  if (SOLO) {
    objetivo = SOLO.split(/[,\s]+/).filter(Boolean).map((k) => ({ id: null, kanji: k }));
  } else {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    const filas = await leerKanji();
    if (filas.length && !(COLUMNA in filas[0])) {
      console.error(`La tabla kanji no tiene la columna "${COLUMNA}": ejecuta antes supabase/variantes.sql.`);
      process.exit(1);
    }
    conSignificado = new Set(filas.filter((f) => String(f.Significado || "").trim()).map((f) => String(f.Kanji).trim()));
    objetivo = filas
      .filter((f) => f.Kanji && !String(f.Significado || "").trim() && (TODOS || f[COLUMNA] == null))
      .map((f) => ({ id: f.id, kanji: String(f.Kanji).trim() }));
  }
  objetivo = objetivo.slice(0, LIMITE);
  console.log(`Fichas sin significado a consultar: ${objetivo.length}${SECO ? " (prueba: no se escribe nada)" : ""}`);

  let conVariante = 0, heredan = 0;
  for (let i = 0; i < objetivo.length; i += LOTE) {
    const lote = objetivo.slice(i, i + LOTE);
    const textos = await wikitextos(lote.map((x) => x.kanji));
    for (const x of lote) {
      const destinos = remiteA(x.kanji, textos.get(x.kanji));
      const valor = destinos.join(", ");
      if (valor) conVariante++;
      if (destinos.some((c) => conSignificado.has(c))) heredan++;
      if (SECO) console.log(`  ${x.kanji} → ${valor || "(no remite a otro)"}`);
      else await guardar(x.id, valor);
    }
    console.log(`Progreso: ${Math.min(i + LOTE, objetivo.length)}/${objetivo.length} · remiten a otro: ${conVariante}${SOLO ? "" : ` · heredarán significado: ${heredan}`}`);
  }
  console.log("Terminado.");
}
