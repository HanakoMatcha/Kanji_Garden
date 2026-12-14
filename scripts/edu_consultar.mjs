// Consulta de solo lectura en 教育百科 (pedia.cloud.edu.tw, del Ministerio de Educación de
// Taiwán). Su robots.txt deja leer las páginas /Entry/Detail; vamos de una en una y con pausa.
// Saca los datos factuales (radical, trazos, pinyin, variantes) y un extracto corto de la
// primera definición, solo para redactar nosotras el significado en español: las
// definiciones son CC BY-NC-ND 3.0 TW y no se copian ni se traducen a las fichas.
// No escribe nada en Supabase.
//
// Uso: node scripts/edu_consultar.mjs <pendientes.json o -> [caracteres extra…]
// EDU_DESDE=n salta los n primeros (para seguir tras una pausa); EDU_PAUSA=ms entre consultas.
import fs from "fs";

const [fuente, ...extra] = process.argv.slice(2);
const BASE = "https://pedia.cloud.edu.tw";
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let lista = [];
if (fuente && fuente !== "-" && fs.existsSync(fuente)) {
  const p = JSON.parse(fs.readFileSync(fuente, "utf8"));
  lista = [...p.sinSignificado.map((x) => [x.c, "sin significado"]), ...p.sinFicha.map((x) => [x.c, "sin ficha"])];
}
lista.push(...extra.map((c) => [c, "extra"]));
lista = lista.slice(+process.env.EDU_DESDE || 0);
if (process.env.EDU_SOLO) lista = [...process.env.EDU_SOLO].map((c) => [c, "prueba"]);
const PAUSA = +process.env.EDU_PAUSA || 10000;

const aLineas = (h) =>
  h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .split("\n").map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/^[ㄅ-ㄩˊˇˋ˙]+$/.test(l)); // el zhuyin que va entre carácter y carácter

const tras = (l, etiqueta) => {
  const i = l.indexOf(etiqueta);
  return i === -1 ? "" : l[i + 1] || "";
};

function analizar(lineas) {
  const texto = lineas.join("");
  const d = {
    radical: tras(lineas, "部首"),
    resto: tras(lineas, "部首外筆畫"),
    trazos: tras(lineas, "總筆畫"),
    pinyin: tras(lineas, "漢語拼音") || (/漢語拼音：([a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+)/i.exec(texto) || [])[1] || "",
    diccionarios: [...new Set(texto.match(/教育部[^_：「」\s]{2,12}(?=_)/g) || [])].join("、"),
    definicion: "",
    variantes: "",
    nivel: tras(lineas, "字級："),   // 正字 (forma estándar) o 異體字 (variante)
    estandar: tras(lineas, "正字："), // si es variante: de qué carácter
  };
  // Primera definición: lo que sigue a «解釋：» o «正字釋義：» (la página la repite troceada después).
  // Cada diccionario la trae dos veces (entera y troceada en palabras): nos quedamos con la primera.
  const defs = [...texto.matchAll(/(?:正字釋義|解釋|異體字\/附錄字內容)：(.+?)(?:資料來源|相關異體字)/g)].map((m) => {
    const t = m[1].replace(/\s+/g, "");
    const mitad = t.length >> 1;
    return t.slice(0, mitad) === t.slice(mitad) ? t.slice(0, mitad) : t;
  });
  d.definicion = defs.join(" ‖ ");
  // Obras citadas: 《說文解字．木部》, 《廣韻．入聲．鐸韻》, 段玉裁注…
  const obras = new Set();
  for (const m of texto.matchAll(/《([^》．]+)(?:．[^》]*)?》/g)) obras.add(m[1]);
  if (/段玉裁/.test(texto)) obras.add("段玉裁注");
  d.obras = [...obras].join("、");
  const v = /相關異體字：(.+?)資料來源/.exec(texto);
  if (v) d.variantes = v[1].replace(/[、\s]+/g, " ").trim();
  return d;
}

const filas = [];
const pedir = (c) =>
  fetch(`${BASE}/Entry/Detail?title=${encodeURIComponent(c)}`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; kanji-garden-consulta)" },
  });
let pausas = 0;
for (const [c, motivo] of lista) {
  await esperar(PAUSA);
  let estado = "";
  try {
    let r = await pedir(c);
    // Si pide parar: una sola espera larga y un reintento; si insiste, se acaba aquí.
    if (r.status === 429 && pausas++ === 0) {
      console.log(`429 en ${c}: espero 3 minutos…`);
      await esperar(180000);
      r = await pedir(c);
    }
    estado = r.status;
    if (r.status === 429) { console.log(`429 otra vez en ${c} (n.º ${filas.length + 1}): me detengo aquí.`); break; }
    if (!r.ok) { filas.push({ c, motivo, estado }); continue; }
    const lineas = aLineas(await r.text());
    // EDU_VOLCAR="字字": vuelca el texto de esas páginas en el log, para estudiar su estructura.
    if ((process.env.EDU_VOLCAR || "").includes(c)) {
      const i = lineas.findIndex((l) => l === "部首");
      console.log(`── ${c} ──\n` + lineas.slice(Math.max(0, i - 3), i + 160).join(" | "));
    }
    filas.push({ c, motivo, estado, ...analizar(lineas) });
  } catch (e) {
    filas.push({ c, motivo, estado: "error " + e.message });
  }
}

const enc = filas.filter((f) => f.estado === 200 && (f.trazos || f.definicion));
console.log(`Consultados ${filas.length}: con datos ${enc.length}, sin página ${filas.length - enc.length}`);
console.log(["kanji", "motivo", "nivel", "variante de", "radical", "trazos", "resto", "pinyin", "variantes", "diccionarios", "obras citadas", "definicion"].join("\t"));
for (const f of filas)
  console.log([f.c, f.motivo, f.nivel || "", f.estandar || "", f.radical || "", f.trazos || "", f.resto || "", f.pinyin || "", f.variantes || "", f.diccionarios || (f.estado === 200 ? "" : `(${f.estado})`), f.obras || "", f.definicion || ""].join("\t"));
