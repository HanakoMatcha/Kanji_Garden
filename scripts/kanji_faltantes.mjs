// Agrega a la tabla kanji los caracteres que otras fichas enlazan pero que aún no tienen
// ficha propia (los del informe «Kanji enlazados sin ficha» del build), con los datos
// básicos de Wiktionary: radical, trazos, IDS, pinyin y jyutping. El «Origen del glifo»
// lo rellena después scripts/glifos_wiktionary.mjs (las filas nuevas quedan en NULL).
//
//   node scripts/kanji_faltantes.mjs               → agrega todos los que falten
//   node scripts/kanji_faltantes.mjs --seco        → prueba: muestra la lista, no escribe
//   node scripts/kanji_faltantes.mjs --limite 50   → como mucho 50 en esta ejecución
//   node scripts/kanji_faltantes.mjs --solo 𡿧,㫃 --seco  → prueba con esos, sin Supabase
//   node scripts/kanji_faltantes.mjs --relaciones-joyo     → en lugar de los enlaces, las variantes
//        (tabla relaciones, sin derivados) de los kanji Jōyō y Jinmeiyō que aún no tienen ficha;
//        se guardan con «Variante de» = su kanji Jōyō/Jinmeiyō para que hereden el significado.
//
// Solo se agregan los caracteres con sección «Han character» en Wiktionary; los demás
// (p. ej. 〇 o formas de radical sin entrada) se listan aparte y no se tocan.
// Necesita SUPABASE_SECRET_KEY con permiso de INSERT en kanji (supabase/faltantes.sql).

import { leerUnihan, radicalKangxi, radicalYTrazos } from "./unihan.mjs";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const API = "https://en.wiktionary.org/w/api.php";
const UA = process.env.WIKT_UA || "kanji-garden-missing-kanji/1.0 (Node.js; batch job)";
const LOTE = 50; // títulos por consulta (máximo de la API)
const PAUSA_MS = 1500;

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const SECO = args.includes("--seco");
const SOLO = opcion("--solo");
const LIMITE = Number(opcion("--limite")) || Infinity;
const RELACIONES_JOYO = args.includes("--relaciones-joyo");
// Con UNIHAN_DIR, los que no tienen «Han character» en Wiktionary se toman de Unihan.
const UNIHAN_DIR = process.env.UNIHAN_DIR || "";

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ultimaPeticion = 0;

async function wikt(params) {
  for (let intento = 1; intento <= 8; intento++) {
    const espera = ultimaPeticion + PAUSA_MS - Date.now();
    if (espera > 0) await esperar(espera);
    ultimaPeticion = Date.now();
    const cuerpo = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
    const res = await fetch(`${API}?${cuerpo}`, { headers: { "User-Agent": UA } });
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

async function wikitextos(titulos) {
  const r = await wikt({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: titulos.join("|") });
  const mapa = new Map();
  for (const p of r.query?.pages || []) {
    if (p.missing || !p.revisions) continue;
    mapa.set(p.title, p.revisions[0].slots.main.content);
  }
  return mapa;
}

// Parámetros de una plantilla {{nombre|a=b|...}} (la primera que aparezca).
function plantilla(texto, nombre) {
  const i = texto.search(new RegExp(`\\{\\{\\s*${nombre}\\s*\\|`));
  if (i === -1) return null;
  let nivel = 0, fin = i;
  for (; fin < texto.length - 1; fin++) {
    if (texto.startsWith("{{", fin)) { nivel++; fin++; }
    else if (texto.startsWith("}}", fin)) { nivel--; fin++; if (nivel === 0) break; }
  }
  const cuerpo = texto.slice(i + 2, fin - 1);
  const params = {};
  cuerpo.split("|").slice(1).forEach((p) => {
    const j = p.indexOf("=");
    if (j > 0) params[p.slice(0, j).trim()] = p.slice(j + 1).trim();
  });
  return params;
}

const limpiarLectura = (v) => (v || "").replace(/\[\[|\]\]/g, "").split(/[,;]/).map((s) => s.trim()).filter(Boolean).join(", ");

// Fila nueva para la tabla kanji a partir del wikitexto de Wiktionary (null si no es un Han character).
export function filaDesdeWikitexto(kanji, wikitexto) {
  const hc = plantilla(wikitexto || "", "Han char");
  if (!hc) return null;
  const cp = kanji.codePointAt(0).toString(16).toUpperCase();
  const zh = plantilla(wikitexto, "zh-pron") || {};
  const extra = hc.as !== undefined && hc.as !== "" ? String(parseInt(hc.as, 10)) : "";
  return {
    Kanji: kanji,
    UNICODE: `U+${cp}`,
    "Radical (Wikt)": hc.rad || "",
    "Nº radical (Wikt)": hc.rn || "",
    "Trazos extra (Wikt)": extra === "NaN" ? "" : extra,
    "Trazos totales (Wikt)": hc.sn || "",
    "IDS (Wikt)": hc.ids || "",
    "Mandarín pinyin (Wikt)": limpiarLectura(zh.m),
    "Cantonés jyutping (Wikt)": limpiarLectura(zh.c),
  };
}

// Fila nueva a partir de Unihan, para los caracteres sin entrada en Wiktionary. No se usan
// los ideogramas de compatibilidad (NFC los cambia por el ideograma normal, que ya existe)
// ni los bloques de radicales.
export function filaDesdeUnihan(kanji, d) {
  if (!d || kanji.normalize("NFC") !== kanji) return null;
  const cp = kanji.codePointAt(0);
  if (cp >= 0x2e80 && cp <= 0x2fdf) return null;
  const rs = radicalYTrazos(d.kRSUnicode);
  if (!rs) return null;
  const total = String(d.kTotalStrokes || "").split(" ")[0];
  return {
    Kanji: kanji,
    UNICODE: `U+${cp.toString(16).toUpperCase()}`,
    "Radical (Wikt)": radicalKangxi(rs.radical),
    "Nº radical (Wikt)": String(rs.radical),
    "Trazos extra (Wikt)": String(rs.extra),
    "Trazos totales (Wikt)": total,
    "IDS (Wikt)": "",
    "Mandarín pinyin (Wikt)": (d.kMandarin || "").split(" ").join(", "),
    "Cantonés jyutping (Wikt)": (d.kCantonese || "").split(" ").join(", "),
  };
}

async function leerTabla(tabla) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?select=*&order=id`, {
      headers: { apikey: CLAVE, Range: `${desde}-${desde + 999}`, "Range-Unit": "items" },
    });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const lote = await res.json();
    filas.push(...lote);
    if (lote.length < 1000) break;
  }
  return filas;
}

const valor = (fila, nombres) => {
  for (const n of nombres) if (fila[n] != null && String(fila[n]).trim()) return String(fila[n]).trim();
  return "";
};
const kanjisDe = (t) => Array.from(new Set(String(t || "").match(/[㐀-䶿一-鿿豈-﫿\u{20000}-\u{2FA1F}\u{30000}-\u{323AF}]/gu) || []));
const hanDe = (t) => Array.from(new Set(String(t || "").match(/\p{Script=Han}/gu) || []));

// Los mismos enlaces que hace build_test.js: origen del glifo, kyūjitai y vocabulario.
function faltantes(kanjiFilas, vocabFilas) {
  const conFicha = new Set(kanjiFilas.map((r) => valor(r, ["Kanji", "Character"])).filter(Boolean));
  const desde = new Map();
  const apuntar = (c, origen) => {
    if (conFicha.has(c)) return;
    if (!desde.has(c)) desde.set(c, new Set());
    desde.get(c).add(origen);
  };
  for (const r of kanjiFilas) {
    const k = valor(r, ["Kanji", "Character"]);
    if (!k) continue;
    hanDe(valor(r, ["Glyph origin (Wikt)"])).forEach((c) => c !== k && apuntar(c, k));
    kanjisDe(valor(r, ["Kyujitai (Kanji Antiguo)", "Kyujitai"])).forEach((c) => c !== k && apuntar(c, k));
  }
  for (const r of vocabFilas) {
    const p = valor(r, ["日本語", "Palabra", "Vocabulario"]);
    kanjisDe(p).forEach((c) => apuntar(c, p));
  }
  return Array.from(desde).sort((a, b) => b[1].size - a[1].size).map(([c]) => c);
}

const esVerdadero = (v) => ["1", "true", "sí", "si"].includes(String(v ?? "").trim().toLowerCase());
const TIPOS_VARIANTE = new Set(["tradicional", "simplificado", "variante semántica", "variante semántica parcial", "variante de forma", "forma alternativa", "relacionado"]);

// Variantes (sin derivados) de los kanji Jōyō y Jinmeiyō que aún no tienen ficha → Map(carácter → kanji padre).
function variantesJoyo(kanjiFilas, relaciones) {
  const conFicha = new Set(kanjiFilas.map((r) => valor(r, ["Kanji", "Character"])).filter(Boolean));
  const base = new Set(kanjiFilas
    .filter((r) => esVerdadero(valor(r, ["Jōyō Kanji (常用漢字)", "Joyo Kanji (常用漢字)", "Joyo", "Jōyō"])) ||
      esVerdadero(valor(r, ["Jinmeiyō Kanji (人名用漢字)", "Jinmeiyo Kanji (人名用漢字)", "Jinmeiyo", "Jinmeiyō"])))
    .map((r) => valor(r, ["Kanji", "Character"])));
  const padre = new Map();
  for (const r of relaciones) {
    const b = String(r.relacionado || "").trim();
    if (!base.has(String(r.kanji || "").trim()) || !TIPOS_VARIANTE.has(r.tipo) || !b || conFicha.has(b) || padre.has(b)) continue;
    if ([...b].length !== 1) continue;
    padre.set(b, String(r.kanji).trim());
  }
  console.log(`Kanji Jōyō/Jinmeiyō: ${base.size}`);
  return padre;
}

async function insertar(filas) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji`, {
    method: "POST",
    headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(filas),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(`Supabase no deja agregar filas (HTTP ${res.status}): ejecuta antes supabase/faltantes.sql.`);
  }
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status} al agregar: ${(await res.text()).slice(0, 200)}`);
}

// ------------------------------------------------------------------ principal
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  let objetivo;
  let padres = new Map();
  if (SOLO) {
    objetivo = SOLO.split(/[,\s]+/).filter(Boolean);
  } else if (RELACIONES_JOYO) {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    padres = variantesJoyo(await leerTabla("kanji"), await leerTabla("relaciones"));
    objetivo = Array.from(padres.keys());
  } else {
    if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
    const [kanjiFilas, vocabFilas] = [await leerTabla("kanji"), await leerTabla("vocabulario")];
    objetivo = faltantes(kanjiFilas, vocabFilas);
  }
  objetivo = objetivo.slice(0, LIMITE);
  console.log(`${RELACIONES_JOYO ? "Variantes de Jōyō/Jinmeiyō sin ficha" : "Kanji enlazados sin ficha"}: ${objetivo.length}${SECO ? " (prueba: no se escribe nada)" : ""}`);

  const unihan = UNIHAN_DIR ? leerUnihan(UNIHAN_DIR, ["kRSUnicode", "kTotalStrokes", "kMandarin", "kCantonese"]) : null;
  if (unihan) console.log(`Unihan como respaldo: ${unihan.size} caracteres`);
  let agregados = 0, deUnihan = 0;
  const sinEntrada = [];
  for (let i = 0; i < objetivo.length; i += LOTE) {
    const lote = objetivo.slice(i, i + LOTE);
    const textos = await wikitextos(lote);
    const nuevas = [];
    for (const k of lote) {
      let fila = filaDesdeWikitexto(k, textos.get(k));
      if (!fila && unihan) { fila = filaDesdeUnihan(k, unihan.get(k)); if (fila) deUnihan++; }
      if (fila && padres.has(k)) fila["Variante de"] = padres.get(k);
      if (fila) nuevas.push(fila); else sinEntrada.push(k);
    }
    if (SECO) nuevas.forEach((f) => console.log(`  ${f.Kanji}  rad ${f["Nº radical (Wikt)"]} (${f["Radical (Wikt)"]}) +${f["Trazos extra (Wikt)"]} · ${f["Trazos totales (Wikt)"]} trazos · ${f["IDS (Wikt)"]} · ${f["Mandarín pinyin (Wikt)"]}${f["Variante de"] ? ` · variante de ${f["Variante de"]}` : ""}`));
    else if (nuevas.length) await insertar(nuevas);
    agregados += nuevas.length;
    console.log(`Progreso: ${Math.min(i + LOTE, objetivo.length)}/${objetivo.length} · ${SECO ? "se agregarían" : "agregados"}: ${agregados}`);
  }
  if (unihan) console.log(`De ellos, tomados de Unihan (sin entrada en Wiktionary): ${deUnihan}`);
  if (sinEntrada.length) console.log(`Sin «Han character» en Wiktionary${unihan ? " ni datos en Unihan" : ""} (no se agregan, ${sinEntrada.length}): ${sinEntrada.join(" ")}`);
  console.log("Terminado.");
}
