// Adelgaza el HTML que genera Quartz, después de compilar (se corre sobre public/).
// Todo lo que quita es lo mismo repetido en cada una de las ~25 000 páginas:
//  1. Íconos SVG grandes (modo oscuro, lectura, grafo global): se cambian por su versión
//     minificada con SVGO. Se ven igual.
//  2. Las ~25 hojas de estilo locales de cada página se juntan en un solo archivo
//     (mismo orden), y cada página enlaza solo ese.
//  3. En las portadas de los catálogos se quita el listado automático de Quartz con todas
//     las páginas de la carpeta, que ya estaba oculto con CSS (display: none).
// Uso: node scripts/adelgazar_paginas.mjs public
import fs from "node:fs";
import path from "node:path";
import { optimize } from "svgo";

const raiz = process.argv[2] || "public";
const CATALOGOS = ["kanji", "vocab", "componentes", "colecciones", "gramatica"];

const paginas = [];
(function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(p);
    else if (e.name.endsWith(".html")) paginas.push(p);
  }
})(raiz);

// Página de referencia: una ficha normal (la portada del sitio también sirve).
const referencia = path.join(raiz, "index.html");
const htmlRef = fs.readFileSync(referencia, "utf8");

// ---------------------------------------------------------------- 1. íconos
const configSvgo = {
  multipass: true,
  floatPrecision: 2,
  plugins: [
    {
      name: "preset-default",
      params: { overrides: { removeViewBox: false, cleanupIds: false, removeTitle: false } },
    },
    "removeXMLNS",
    { name: "removeAttrs", params: { attrs: ["xml:space", "x", "y", "version", "style"] } },
  ],
};
const iconos = new Map();
for (const m of htmlRef.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
  const svg = m[0];
  if (svg.length < 600 || iconos.has(svg)) continue;
  try {
    const min = optimize(svg, configSvgo).data;
    // Sin xmlns el SVG en línea funciona igual dentro de HTML; si algo raro sale, se deja.
    if (min && min.length < svg.length && min.startsWith("<svg")) iconos.set(svg, min);
  } catch (e) {
    console.log(`::warning::No se pudo minificar un ícono: ${e.message}`);
  }
}
console.log(`Íconos que se minifican: ${iconos.size} (${[...iconos].map(([a, b]) => `${a.length}→${b.length}`).join(", ")} bytes)`);

// ---------------------------------------------------------------- 2. hojas de estilo
const reLinkCss = /<link href="([^"]+\.css)" rel="stylesheet" type="text\/css" data-persist="true"\/>/g;
const hrefLocal = (h) => !/^(https?:)?\/\//.test(h);
const rutaDesde = (pagina, href) => path.normalize(path.join(path.dirname(pagina), href.split(/[?#]/)[0]));
const cssRef = [...htmlRef.matchAll(reLinkCss)].map((m) => m[1]).filter(hrefLocal);
const archivosCss = cssRef.map((h) => rutaDesde(referencia, h));
// Solo se juntan las hojas sin url() relativas (al moverlas cambiaría su base).
const juntables = archivosCss.filter((f) => {
  if (!fs.existsSync(f)) return false;
  const txt = fs.readFileSync(f, "utf8");
  const relativas = [...txt.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((m) => m[1]).filter((u) => !/^(data:|https?:|\/\/|#)/.test(u));
  return path.dirname(f) === path.normalize(raiz) || relativas.length === 0;
});
let archivoJunto = null;
if (juntables.length > 1) {
  const contenido = juntables.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  // Nombre fijo: con una huella en el nombre, cualquier cambio de CSS cambiaba las ~28 000 páginas
  // y la app sin conexión tenía que volver a bajarlas todas. GitHub Pages lo cachea solo 10 min.
  archivoJunto = path.join(raiz, "estilos.css");
  fs.writeFileSync(archivoJunto, contenido);
  console.log(`Hojas de estilo juntadas: ${juntables.length} → ${path.basename(archivoJunto)} (${(contenido.length / 1024).toFixed(0)} KB)`);
}
const claveJuntables = juntables.join("|");

// ---------------------------------------------------------------- 3. listados ocultos
function elementoDesde(html, i) {
  const tag = /^<([a-zA-Z0-9-]+)/.exec(html.slice(i))[1];
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "g");
  re.lastIndex = i;
  let prof = 0, m;
  while ((m = re.exec(html))) {
    prof += m[0].startsWith("</") ? -1 : 1;
    if (prof === 0) return { inicio: i, fin: m.index + m[0].length };
  }
  return null;
}
const portadas = new Set(CATALOGOS.map((c) => path.normalize(path.join(raiz, c, "index.html"))));

// ---------------------------------------------------------------- aplicar
let antes = 0, despues = 0, conCss = 0, sinCss = 0, listados = 0;
for (const p of paginas) {
  let html = fs.readFileSync(p, "utf8");
  const original = html.length;
  antes += Buffer.byteLength(html);

  for (const [grande, chico] of iconos) html = html.split(grande).join(chico);

  if (archivoJunto) {
    const links = [...html.matchAll(reLinkCss)].filter((m) => hrefLocal(m[1]));
    const suyos = links.map((m) => rutaDesde(p, m[1])).filter((f) => juntables.includes(f));
    // Solo si la página carga exactamente las mismas hojas, en el mismo orden.
    if (suyos.join("|") === claveJuntables) {
      const rel = path.relative(path.dirname(p), archivoJunto).split(path.sep).join("/");
      let puesto = false;
      html = html.replace(reLinkCss, (tag, href) => {
        if (!hrefLocal(href) || !juntables.includes(rutaDesde(p, href))) return tag;
        if (puesto) return "";
        puesto = true;
        return `<link href="${rel}" rel="stylesheet" type="text/css" data-persist="true"/>`;
      });
      // La precarga de la hoja principal ya no hace falta.
      html = html.replace(/<link rel="preload" href="[^"]*index-[0-9a-f]+\.css" as="style"\/>/, "");
      conCss++;
    } else if (links.length) sinCss++;
  }

  // 4. La fecha de Quartz en las páginas generadas es la hora de la compilación (fecha del
  //    archivo): no dice nada y hacía que todas las páginas cambiaran en cada compilación.
  //    El blog la conserva (viene de su «date:»).
  const rel = path.relative(raiz, p).split(path.sep).join("/");
  if (!rel.startsWith("blog/")) html = html.replace(/<time datetime="[^"]*">[^<]*<\/time>/g, "");

  if (portadas.has(path.normalize(p))) {
    const m = /<div class="page-listing\b/.exec(html);
    if (m) {
      const el = elementoDesde(html, m.index);
      if (el) {
        let fin = el.fin;
        // El CSS también ocultaba la lista que va justo después (.page-listing + ul).
        const sig = /^\s*<ul\b/.exec(html.slice(fin));
        if (sig) { const ul = elementoDesde(html, fin + sig[0].indexOf("<ul")); if (ul) fin = ul.fin; }
        html = html.slice(0, el.inicio) + html.slice(fin);
        listados++;
      }
    }
  }

  if (html.length !== original) fs.writeFileSync(p, html);
  despues += Buffer.byteLength(html);
}
console.log(`Páginas con hojas juntadas: ${conCss}${sinCss ? ` · se dejaron como estaban: ${sinCss}` : ""}`);
console.log(`Listados ocultos quitados de las portadas de catálogo: ${listados}`);
console.log(`HTML: ${(antes / 1048576).toFixed(0)} MB → ${(despues / 1048576).toFixed(0)} MB (${paginas.length} páginas)`);
