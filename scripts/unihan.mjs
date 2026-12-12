// Lectura de la base Unihan de Unicode (https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip).
// Los workflows la descargan y descomprimen en la carpeta UNIHAN_DIR.
import fs from "node:fs";
import path from "node:path";

// Map(carácter → {campo: valor}) con solo los campos pedidos, de todos los Unihan_*.txt.
export function leerUnihan(dir, campos) {
  const quiero = new Set(campos);
  const mapa = new Map();
  for (const archivo of fs.readdirSync(dir).filter((f) => /^Unihan_.*\.txt$/.test(f))) {
    for (const linea of fs.readFileSync(path.join(dir, archivo), "utf8").split("\n")) {
      if (!linea.startsWith("U+")) continue;
      const [cp, campo, v] = linea.split("\t");
      if (!quiero.has(campo) || !v) continue;
      const c = String.fromCodePoint(parseInt(cp.slice(2), 16));
      if (!mapa.has(c)) mapa.set(c, {});
      mapa.get(c)[campo] = v.trim();
    }
  }
  return mapa;
}

// Radical Kangxi n.º n → carácter (el bloque de radicales Kangxi empieza en U+2F00 y cada
// uno se descompone con NFKC en su ideograma: U+2F08 ⼈ → 人).
export const radicalKangxi = (n) => (n >= 1 && n <= 214 ? String.fromCodePoint(0x2f00 + n - 1).normalize("NFKC") : "");

// kRSUnicode "9.14" → {radical: 9, extra: 14}. "9'.14" (radical simplificado) cuenta igual.
// Si hay varios valores, se toma el primero.
export function radicalYTrazos(rs) {
  const m = /^(\d+)'*\.(-?\d+)/.exec(String(rs || "").trim().split(" ")[0]);
  return m ? { radical: Number(m[1]), extra: Number(m[2]) } : null;
}

// ------------------------------------------------------------------ rōmaji → kana
// Unihan da las lecturas japonesas en rōmaji (kJapaneseOn en mayúsculas, kJapaneseKun
// también). Se pasan a katakana (on) o hiragana (kun), estilo Hepburn.
const SILABAS = {
  a: "あ", i: "い", u: "う", e: "え", o: "お",
  ka: "か", ki: "き", ku: "く", ke: "け", ko: "こ", ga: "が", gi: "ぎ", gu: "ぐ", ge: "げ", go: "ご",
  sa: "さ", shi: "し", si: "し", su: "す", se: "せ", so: "そ", za: "ざ", ji: "じ", zi: "じ", zu: "ず", ze: "ぜ", zo: "ぞ",
  ta: "た", chi: "ち", ti: "ち", tsu: "つ", tu: "つ", te: "て", to: "と", da: "だ", di: "ぢ", du: "づ", de: "で", do: "ど",
  na: "な", ni: "に", nu: "ぬ", ne: "ね", no: "の",
  ha: "は", hi: "ひ", fu: "ふ", hu: "ふ", he: "へ", ho: "ほ", ba: "ば", bi: "び", bu: "ぶ", be: "べ", bo: "ぼ",
  pa: "ぱ", pi: "ぴ", pu: "ぷ", pe: "ぺ", po: "ぽ",
  ma: "ま", mi: "み", mu: "む", me: "め", mo: "も", ya: "や", yu: "ゆ", yo: "よ",
  ra: "ら", ri: "り", ru: "る", re: "れ", ro: "ろ", wa: "わ", wi: "ゐ", we: "ゑ", wo: "を",
  kya: "きゃ", kyu: "きゅ", kyo: "きょ", gya: "ぎゃ", gyu: "ぎゅ", gyo: "ぎょ",
  sha: "しゃ", shu: "しゅ", sho: "しょ", sya: "しゃ", syu: "しゅ", syo: "しょ",
  ja: "じゃ", ju: "じゅ", jo: "じょ", jya: "じゃ", jyu: "じゅ", jyo: "じょ", zya: "じゃ", zyu: "じゅ", zyo: "じょ",
  cha: "ちゃ", chu: "ちゅ", cho: "ちょ", tya: "ちゃ", tyu: "ちゅ", tyo: "ちょ",
  nya: "にゃ", nyu: "にゅ", nyo: "にょ", hya: "ひゃ", hyu: "ひゅ", hyo: "ひょ",
  bya: "びゃ", byu: "びゅ", byo: "びょ", pya: "ぴゃ", pyu: "ぴゅ", pyo: "ぴょ",
  mya: "みゃ", myu: "みゅ", myo: "みょ", rya: "りゃ", ryu: "りゅ", ryo: "りょ",
  kwa: "くゎ", gwa: "ぐゎ",
};
const aKatakana = (h) => h.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

// Una lectura en rōmaji → kana. null si queda algo sin convertir (mejor no guardar nada).
export function romajiAKana(romaji, katakana) {
  const r = String(romaji).toLowerCase().replace(/[^a-z']/g, "");
  let salida = "";
  for (let i = 0; i < r.length; ) {
    if (r[i] === "'") { i++; continue; }
    // Consonante doble (kk, ss, tt, pp, tch) → っ
    if (i + 1 < r.length && r[i] === r[i + 1] && !"aiueon".includes(r[i])) { salida += "っ"; i++; continue; }
    if (r[i] === "t" && r.startsWith("ch", i + 1)) { salida += "っ"; i++; continue; }
    // n silábica: al final, antes de consonante (no y) o antes de ' / n
    if (r[i] === "n" && (i + 1 === r.length || (!"aiueoy".includes(r[i + 1])))) {
      salida += "ん";
      i += r[i + 1] === "n" && (i + 2 === r.length || !"aiueoy".includes(r[i + 2])) ? 2 : 1;
      continue;
    }
    let ok = false;
    for (const largo of [3, 2, 1]) {
      const s = r.slice(i, i + largo);
      if (SILABAS[s]) { salida += SILABAS[s]; i += largo; ok = true; break; }
    }
    if (!ok) return null;
  }
  return katakana ? aKatakana(salida) : salida;
}

// Lecturas de Unihan → {on: [...], kun: [...]} en kana. kJapanese (Unicode 15.1+) ya trae
// kana (katakana = on, hiragana = kun); si no está, se convierten kJapaneseOn/kJapaneseKun.
export function lecturasJaponesas(datos) {
  const on = [], kun = [];
  const agregar = (lista, v) => { if (v && !lista.includes(v)) lista.push(v); };
  if (datos?.kJapanese) {
    for (const v of datos.kJapanese.split(/\s+/)) {
      if (/^[゠-ヿ・ー]+$/.test(v)) agregar(on, v);
      else if (/^[぀-ゟ.・ー-]+$/.test(v)) agregar(kun, v);
    }
  }
  if (!on.length && datos?.kJapaneseOn) for (const v of datos.kJapaneseOn.split(/\s+/)) agregar(on, romajiAKana(v, true));
  if (!kun.length && datos?.kJapaneseKun) for (const v of datos.kJapaneseKun.split(/\s+/)) agregar(kun, romajiAKana(v, false));
  return { on: on.filter(Boolean), kun: kun.filter(Boolean) };
}
