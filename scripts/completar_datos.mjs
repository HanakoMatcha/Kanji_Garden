// Rellena huecos de la tabla kanji. Solo escribe en celdas vacías: nunca cambia lo que ya hay.
//   --significados archivo.tsv   desde un TSV revisado. Columnas por su cabecera: kanji, significado y,
//                                si están, etimologia, fuentes y «variante de» (la columna «fuente»
//                                es solo una nota para revisar y no se escribe)
//   --lecturas                   «Onyomi» y «Kunyomi» desde Unihan, solo en fichas sin ninguna lectura (necesita UNIHAN_DIR)
//   --crear                      con --significados: crea la ficha de las filas del TSV que no la tienen
//                                (datos de Unihan si está UNIHAN_DIR y, si no, las columnas radical,
//                                trazos, «trazos extra» y pinyin del TSV)
//   --seco                       solo muestra lo que haría
// Antes de la primera vez: ejecuta supabase/completar.sql en Supabase.
import fs from "node:fs";
import { leerUnihan, lecturasJaponesas, radicalKangxi } from "./unihan.mjs";
import { filaDesdeUnihan } from "./kanji_faltantes.mjs";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const UNIHAN_DIR = process.env.UNIHAN_DIR || "";
const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const SECO = args.includes("--seco");
const ARCHIVO_SIG = opcion("--significados");
const LECTURAS = args.includes("--lecturas");
const CREAR = args.includes("--crear");

const valor = (fila, n) => (fila[n] == null ? "" : String(fila[n]).trim());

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

async function guardar(id, cambios) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji?id=eq.${id}`, {
    method: "PATCH",
    headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(cambios),
  });
  if (res.status === 401 || res.status === 403) throw new Error(`Supabase no deja escribir (HTTP ${res.status}): ejecuta antes supabase/completar.sql.`);
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status} al guardar id ${id}: ${(await res.text()).slice(0, 200)}`);
}

// Separador y escritura de las lecturas que ya hay en la tabla, para escribir igual.
function estiloLecturas(filas) {
  const seps = { "、": 0, ", ": 0, "，": 0, "・": 0, " / ": 0, "; ": 0 };
  let kana = 0, romaji = 0;
  for (const f of filas) for (const col of ["Onyomi", "Kunyomi"]) {
    const v = valor(f, col);
    if (!v) continue;
    for (const s of Object.keys(seps)) if (v.includes(s)) seps[s]++;
    if (/[぀-ヿ]/.test(v)) kana++; else if (/[a-z]/i.test(v)) romaji++;
  }
  const sep = Object.entries(seps).sort((a, b) => b[1] - a[1])[0];
  return { sep: sep[1] > 0 ? sep[0] : "、", kana: kana >= romaji, kana_n: kana, romaji_n: romaji };
}

if (!CLAVE) { console.error("Falta SUPABASE_SECRET_KEY."); process.exit(1); }
if (!ARCHIVO_SIG && !LECTURAS) { console.error("Indica --significados archivo.tsv y/o --lecturas."); process.exit(1); }
const filas = await leerKanji();
const porKanji = new Map(filas.map((f) => [valor(f, "Kanji"), f]));
const cambios = new Map(); // id → {columna: valor}
const nuevas = []; // fichas que no existían (--crear)
const poner = (fila, col, v) => { if (!cambios.has(fila.id)) cambios.set(fila.id, { kanji: valor(fila, "Kanji"), datos: {} }); cambios.get(fila.id).datos[col] = v; };

if (ARCHIVO_SIG) {
  const COLUMNAS = { significado: "Significado", etimologia: "Etimología", fuentes: "Fuentes", "variante de": "Variante de" };
  const [cabecera, ...lineas] = fs.readFileSync(ARCHIVO_SIG, "utf8").split("\n").filter((l) => l.trim());
  const nombres = cabecera.split("\t").map((x) => x.trim().toLowerCase());
  const cuenta = {};
  let sinFicha = 0;
  const unihanCrear = CREAR && UNIHAN_DIR ? leerUnihan(UNIHAN_DIR, ["kRSUnicode", "kTotalStrokes", "kMandarin", "kCantonese"]) : new Map();
  const numRadical = new Map(Array.from({ length: 214 }, (_, i) => [radicalKangxi(i + 1), i + 1]));
  for (const l of lineas) {
    const celdas = l.split("\t").map((x) => (x || "").trim().replace(/\\n/g, "\n"));
    const celda = (n) => (nombres.indexOf(n) === -1 ? "" : celdas[nombres.indexOf(n)] || "");
    const k = celda("kanji");
    if (!k) continue;
    const f = porKanji.get(k);
    if (!f && CREAR) {
      // Ficha nueva: lo básico de Unihan (o del TSV) más las columnas revisadas del TSV.
      const cp = k.codePointAt(0);
      const base = filaDesdeUnihan(k, unihanCrear.get(k)) || {
        Kanji: k,
        UNICODE: `U+${cp.toString(16).toUpperCase()}`,
        "Radical (Wikt)": celda("radical"),
        "Nº radical (Wikt)": numRadical.has(celda("radical")) ? String(numRadical.get(celda("radical"))) : "",
        "Trazos extra (Wikt)": celda("trazos extra"),
        "Trazos totales (Wikt)": celda("trazos"),
        "Mandarín pinyin (Wikt)": celda("pinyin"),
      };
      // Lo que Unihan no trae (pinyin, trazos), del TSV.
      if (!base["Mandarín pinyin (Wikt)"] && celda("pinyin")) base["Mandarín pinyin (Wikt)"] = celda("pinyin");
      if (!base["Trazos totales (Wikt)"] && celda("trazos")) base["Trazos totales (Wikt)"] = celda("trazos");
      nombres.forEach((n, i) => { if (COLUMNAS[n] && celdas[i]) base[COLUMNAS[n]] = celdas[i]; });
      nuevas.push(base);
      continue;
    }
    if (!f) { sinFicha++; continue; }
    nombres.forEach((n, i) => {
      const col = COLUMNAS[n];
      if (!col || !celdas[i]) return;
      cuenta[col] ??= { nuevas: 0, ocupadas: 0 };
      if (valor(f, col)) { cuenta[col].ocupadas++; return; }
      poner(f, col, celdas[i]);
      cuenta[col].nuevas++;
    });
  }
  if (CREAR) console.log(`Fichas nuevas por crear: ${nuevas.length}`);
  for (const [col, c] of Object.entries(cuenta)) console.log(`${col}: ${c.nuevas} por escribir · ya tenían texto: ${c.ocupadas}`);
  console.log(`Sin ficha (no se tocan): ${sinFicha}`);
}

if (LECTURAS) {
  if (!UNIHAN_DIR) { console.error("Falta UNIHAN_DIR (carpeta con los Unihan_*.txt)."); process.exit(1); }
  const unihan = leerUnihan(UNIHAN_DIR, ["kJapanese", "kJapaneseOn", "kJapaneseKun"]);
  const estilo = estiloLecturas(filas);
  console.log(`Lecturas ya escritas: ${estilo.kana_n} en kana, ${estilo.romaji_n} en rōmaji · separador más usado: «${estilo.sep}»`);
  if (!estilo.kana) { console.log("::warning::La tabla usa rōmaji en las lecturas: no se escribe nada para no mezclar estilos."); }
  else {
    // Solo fichas sin ninguna lectura. Un kanji con on'yomi y sin kun'yomi (工, 茶, 院…) lo
    // tiene así a propósito: Unihan le pondría lecturas arcaicas o que ni son kun.
    let on = 0, kun = 0, conAlguna = 0;
    for (const f of filas) {
      if (valor(f, "Onyomi") || valor(f, "Kunyomi")) { conAlguna++; continue; }
      const l = lecturasJaponesas(unihan.get(valor(f, "Kanji")));
      if (l.on.length) { poner(f, "Onyomi", l.on.join(estilo.sep)); on++; }
      if (l.kun.length) { poner(f, "Kunyomi", l.kun.join(estilo.sep)); kun++; }
    }
    console.log(`Lecturas desde Unihan (solo fichas sin ninguna lectura; ${conAlguna} ya tienen alguna): ${on} on'yomi y ${kun} kun'yomi por escribir`);
  }
}

if (nuevas.length) {
  if (SECO) for (const n of nuevas) console.log(`  + ${n.Kanji}  ${Object.entries(n).filter(([c]) => c !== "Kanji").map(([c, v]) => `${c}: ${String(v).replace(/\n/g, " / ")}`).join(" · ")}`);
  // De una en una: no todas traen las mismas columnas (Unihan o TSV) y PostgREST las pide iguales.
  else for (const n of nuevas) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/kanji`, {
      method: "POST",
      headers: { apikey: CLAVE, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(n),
    });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status} al crear ${n.Kanji}: ${(await res.text()).slice(0, 300)}`);
  }
  console.log(`${SECO ? "Se crearían" : "Fichas creadas"}: ${nuevas.length}`);
}

let hechos = 0;
for (const [id, { kanji, datos }] of cambios) {
  if (SECO) { if (hechos < 400) console.log(`  ${kanji}  ${Object.entries(datos).map(([c, v]) => `${c}: ${v}`).join(" · ")}`); }
  else await guardar(id, datos);
  hechos++;
  if (!SECO && hechos % 500 === 0) console.log(`Progreso: ${hechos}/${cambios.size}`);
}
console.log(`${SECO ? "Se cambiarían" : "Fichas actualizadas"}: ${hechos}${SECO ? " (prueba: no se escribió nada)" : ""}`);
