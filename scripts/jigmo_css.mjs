// Engancha Jigmo al sitio compilado: añade sus @font-face a la hoja de estilos principal de
// Quartz y pone «Jigmo» al final de todas las variables de fuente (--bodyFont, --font-text…),
// en todas las hojas: Quartz las declara dos veces (también en static/resource-style-*.css,
// capa quartz-fonts) y la segunda pisa a la primera. Como va al final y cada trozo tiene su
// unicode-range, el navegador solo descarga un trozo cuando la página tiene un carácter raro
// que ninguna fuente anterior (ni las del sistema) tiene.
//
// Uso: node scripts/jigmo_css.mjs public static/jigmo
import fs from "fs";
import path from "path";

const [raiz, carpeta] = process.argv.slice(2);
const reglas = fs.readFileSync(path.join(raiz, carpeta, "jigmo.css"), "utf8");
// Variables de fuente con valor propio (las que son var(--otra) ya heredan el cambio).
const reVar = /(--(?:title|header|body|code)Font|--font-(?:text|interface|monospace)):(?!\s*var\()([^;}]*)/g;

const hojas = [];
(function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (p !== path.join(raiz, carpeta)) recorrer(p); }
    else if (e.name.endsWith(".css")) hojas.push(p);
  }
})(raiz);

let principal = null, variables = 0;
for (const hoja of hojas) {
  let css = fs.readFileSync(hoja, "utf8");
  let cambios = 0;
  css = css.replace(reVar, (m, nombre, valor) => (/\bJigmo\b/.test(valor) ? m : (cambios++, `${nombre}:${valor.trimEnd()}, Jigmo`)));
  // También las reglas que fijan la fuente a mano (p. ej. «h1,h2…{font-family:Schibsted Grotesk}» de
  // la capa de fuentes de Quartz): sin Jigmo al final, los títulos con kanji raros salían en tofu.
  // Las @font-face se saltan (ahí font-family es el nombre de la fuente, no una lista).
  css = css.replace(/(@font-face\s*\{[^}]*\})|font-family:([^;}]*)/g, (m, cara, valor) => {
    if (cara || /\bJigmo\b|var\(|^\s*(inherit|initial|unset|revert)\b/.test(valor)) return m;
    const imp = valor.match(/\s*!important\s*$/);
    const base = imp ? valor.slice(0, imp.index) : valor;
    cambios++;
    return `font-family:${base.trimEnd()}, Jigmo${imp ? " !important" : ""}`;
  });
  if (!cambios) continue;
  variables += cambios;
  // Las @font-face, una sola vez: en la hoja de la raíz que declara --bodyFont (la de Quartz).
  if (!principal && path.dirname(hoja) === raiz && /--bodyFont:/.test(css) && !css.includes("font-family:Jigmo")) {
    principal = hoja;
    const rel = path.relative(path.dirname(hoja), path.join(raiz, carpeta)).split(path.sep).join("/");
    // Al final: un @import de Quartz (Google Fonts) tiene que seguir siendo lo primero.
    css += "\n" + reglas.replace(/url\("([^"]+)"\)/g, (_, n) => `url("${rel}/${n}")`);
  }
  fs.writeFileSync(hoja, css);
  console.log(`Jigmo en ${hoja}: ${cambios} listas de fuentes${hoja === principal ? " y las @font-face" : ""}`);
}
if (!principal) console.log("::warning::No encontré la hoja principal con --bodyFont: las @font-face de Jigmo no se añadieron");
console.log(`Variables de fuente con Jigmo: ${variables}`);
