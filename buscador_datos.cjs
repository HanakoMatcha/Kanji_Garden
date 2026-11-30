// Genera los datos del buscador de kanji por radicales (buscador.html) a partir de los ficheros
// RADKFILE / RADKFILE2 / RADKFILEX y KANJIDIC2 del EDRDG (los mismos que usa jisho.org).
//
// Uso: node buscador_datos.cjs <salida.json> [--kanjidic kanjidic2.xml] <radkfile> [<radkfile2> ...]
//
// Salida: { r: [[radical, trazos, glifoVisible, "kanjis…"], …], t: { "<trazos>": "kanjis…" } }
//   r: cada radical con los kanji que lo contienen (orden del fichero, que va por trazos).
//   t: trazos totales de cada kanji según KANJIDIC2, agrupados para que el JSON pese poco.
"use strict";
const fs = require("fs");

// En RADKFILE algunos radicales se representan con un kanji que los contiene porque el
// glifo suelto no existía en JIS X 0208. Para mostrarlos se usa el glifo real, como jisho.
const GLIFO_VISIBLE = {
  "化": "⺅", "个": "𠆢", "并": "丷", "刈": "⺉", "込": "⻌", "尚": "⺌", "忙": "⺖",
  "扎": "⺘", "汁": "⺡", "犯": "⺨", "艾": "⺾", "邦": "⻏", "阡": "⻖", "老": "⺹",
  "杰": "灬", "礼": "⺭", "疔": "疒", "禹": "禸", "初": "⻂", "買": "⺲", "滴": "啇", "乞": "𠂉",
};

function leerTexto(ruta) {
  const buf = fs.readFileSync(ruta);
  // RADKFILE va en EUC-JP; si alguien pasa una copia ya convertida a UTF-8, también vale.
  const utf8 = buf.toString("utf8");
  if (!utf8.includes("�")) return utf8;
  return new TextDecoder("euc-jp").decode(buf);
}

function leerRadkfile(ruta, radicales) {
  let actual = null;
  for (const linea of leerTexto(ruta).split(/\r?\n/)) {
    if (!linea || linea.startsWith("#")) continue;
    if (linea.startsWith("$")) {
      const [, glifo, trazos] = linea.split(/\s+/);
      if (!radicales.has(glifo)) radicales.set(glifo, { trazos: parseInt(trazos, 10) || 0, kanjis: new Set() });
      actual = radicales.get(glifo);
      continue;
    }
    if (actual) for (const k of linea.trim()) actual.kanjis.add(k);
  }
}

function leerTrazosKanjidic(ruta) {
  const trazos = new Map();
  const xml = fs.readFileSync(ruta, "utf8");
  const re = /<literal>([^<]+)<\/literal>[\s\S]*?<stroke_count>(\d+)<\/stroke_count>/g;
  let m;
  while ((m = re.exec(xml))) if (!trazos.has(m[1])) trazos.set(m[1], parseInt(m[2], 10));
  return trazos;
}

function main() {
  const args = process.argv.slice(2);
  const salida = args.shift();
  let kanjidic = null;
  const radks = [];
  while (args.length) {
    const a = args.shift();
    if (a === "--kanjidic") kanjidic = args.shift();
    else radks.push(a);
  }
  if (!salida || radks.length === 0) {
    console.error("Uso: node buscador_datos.cjs <salida.json> [--kanjidic kanjidic2.xml] <radkfile> [...]");
    process.exit(1);
  }

  const radicales = new Map();
  radks.filter((r) => fs.existsSync(r)).forEach((r) => leerRadkfile(r, radicales));
  if (radicales.size === 0) throw new Error("No se encontró ningún radical en " + radks.join(", "));

  const r = Array.from(radicales.entries())
    .sort((a, b) => a[1].trazos - b[1].trazos)
    .map(([glifo, d]) => [glifo, d.trazos, GLIFO_VISIBLE[glifo] || glifo, Array.from(d.kanjis).join("")]);

  const t = {};
  if (kanjidic && fs.existsSync(kanjidic)) {
    const todos = new Set(r.flatMap((x) => Array.from(x[3])));
    for (const [k, n] of leerTrazosKanjidic(kanjidic)) {
      if (!todos.has(k)) continue;
      t[n] = (t[n] || "") + k;
    }
  }

  fs.writeFileSync(salida, JSON.stringify({ r, t }));
  const nKanji = new Set(r.flatMap((x) => Array.from(x[3]))).size;
  console.log(`Buscador: ${r.length} radicales, ${nKanji} kanji, trazos de ${Object.values(t).join("").length} kanji`);
}

main();
