// Engancha Jigmo al sitio compilado: añade sus @font-face a la hoja de estilos de Quartz y pone
// «Jigmo» al final de las fuentes del sitio. Como va al final y cada trozo tiene su
// unicode-range, el navegador solo descarga un trozo cuando la página tiene un carácter raro
// que ninguna fuente anterior (ni las del sistema) tiene.
//
// Uso: node scripts/jigmo_css.mjs public static/jigmo
import fs from "fs";
import path from "path";

const [raiz, carpeta] = process.argv.slice(2);
const reglas = fs.readFileSync(path.join(raiz, carpeta, "jigmo.css"), "utf8");
const reVar = /(--(?:title|header|body|code)Font:[^;}]*)/g;

const hojas = fs
  .readdirSync(raiz)
  .filter((f) => f.endsWith(".css"))
  .map((f) => path.join(raiz, f))
  .filter((f) => /--bodyFont:/.test(fs.readFileSync(f, "utf8")));
if (!hojas.length) {
  console.log("::warning::No encontré la hoja de estilos con --bodyFont: Jigmo no se enganchó");
  process.exit(0);
}
for (const hoja of hojas) {
  let css = fs.readFileSync(hoja, "utf8");
  if (css.includes("font-family:Jigmo")) continue;
  const rel = path.relative(path.dirname(hoja), path.join(raiz, carpeta)).split(path.sep).join("/");
  const caras = reglas.replace(/url\("([^"]+)"\)/g, (_, n) => `url("${rel}/${n}")`);
  let cambios = 0;
  css = css.replace(reVar, (m) => (cambios++, `${m}, Jigmo`));
  // Al final: un @import de Quartz (Google Fonts) tiene que seguir siendo lo primero.
  fs.writeFileSync(hoja, css + "\n" + caras);
  console.log(`Jigmo en ${hoja}: ${cambios} variables de fuente, ${(caras.match(/@font-face/g) || []).length} trozos`);
}
