// Adelgaza el HTML que genera Quartz, después de compilar (se corre sobre public/).
// Todo lo que quita es lo mismo repetido en cada una de las ~25 000 páginas:
//  1. Íconos SVG grandes (modo oscuro, lectura, grafo global): se cambian por su versión
//     minificada con SVGO. Se ven igual.
//  2. Las ~25 hojas de estilo locales de cada página se juntan en un solo archivo
//     (mismo orden), y cada página enlaza solo ese.
//  3. En las portadas de los catálogos se quita el listado automático de Quartz con todas
//     las páginas de la carpeta, que ya estaba oculto con CSS (display: none).
//  5. Los íconos de Quartz (buscar, sol/luna, lectura, grafo, índice) pasan a un solo archivo,
//     static/iconos.svg, y cada página los usa con <use>. El 🔗 de cada título se dibuja con CSS.
//  6. La configuración del grafo (igual en todas las páginas) pasa a offline.js.
//  7. Metadatos repetidos: las etiquetas twitter:* que repiten las og:* (X lee las og:*), y
//     otras que no usa nadie.
//  8. Enlaces de cabecera de sobra: la segunda copia de las fuentes de Google, KaTeX (no hay
//     fórmulas) y una precarga del script que se carga justo después.
//  9. Backlinks: si son más de 60, la página trae los primeros y el resto se baja al pedirlo
//     (archivos «<página>.enlaces-N.html» de 500 al lado). 形 pesaba 414 KB por 7 000 enlaces.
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


// ---------------------------------------------------------------- 5. íconos compartidos
const reSvg = /<svg\b[^>]*>[\s\S]*?<\/svg>/g;
const reAncla = /(<a role="anchor"[^>]*>)<svg\b[\s\S]*?<\/svg>(<\/a>)/g;
const sinIconos = (html) => html.replace(reAncla, "$1$2");
// Íconos que se repiten en (casi) todas las páginas: los de Quartz. Muestra repartida.
const muestraIconos = paginas.filter((_, i) => i % Math.max(1, Math.floor(paginas.length / 200)) === 0).slice(0, 200);
const cuenta = new Map();
for (const p of muestraIconos) {
  let h = fs.readFileSync(p, "utf8");
  for (const [g, c] of iconos) h = h.split(g).join(c);
  for (const svg of new Set(sinIconos(h).match(reSvg) || [])) if (svg.length >= 200) cuenta.set(svg, (cuenta.get(svg) || 0) + 1);
}
const compartidos = new Map(); // svg completo → id del símbolo
const simbolos = [];
for (const [svg, n] of cuenta) {
  if (n < muestraIconos.length * 0.9) continue;
  const m = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/.exec(svg);
  // Si el dibujo lleva clases (p. ej. la lupa: .search-path pone el trazo), el CSS de la página
  // no llegaría a él dentro de <use>: ese ícono se queda en la página.
  if (/\sclass=/.test(m[2])) continue;
  const attrs = m[1];
  let vb = (/\sviewBox="([^"]*)"/.exec(attrs) || [])[1];
  if (!vb) {
    const w = (/\swidth="([\d.]+)"/.exec(attrs) || [])[1], h = (/\sheight="([\d.]+)"/.exec(attrs) || [])[1];
    if (!w || !h) continue;
    vb = `0 0 ${w} ${h}`;
  }
  const id = "i" + compartidos.size;
  compartidos.set(svg, id);
  simbolos.push(`<symbol id="${id}" viewBox="${vb}">${m[2].replace(/<title>[\s\S]*?<\/title>/g, "")}</symbol>`);
}
const archivoIconos = path.join(raiz, "static", "iconos.svg");
if (compartidos.size) {
  fs.mkdirSync(path.dirname(archivoIconos), { recursive: true });
  fs.writeFileSync(archivoIconos, `<svg xmlns="http://www.w3.org/2000/svg">${simbolos.join("")}</svg>`);
  console.log(`Íconos compartidos en static/iconos.svg: ${compartidos.size} (${[...compartidos.keys()].map((s) => s.length).join(", ")} bytes por página)`);
}
// El SVG queda igual por fuera (clase, tamaño, color, título) y su dibujo se toma del archivo.
function usoDe(svg, id, rel) {
  const m = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/.exec(svg);
  const attrs = m[1].replace(/\s+xmlns(:\w+)?="[^"]*"/g, "").replace(/\s+xml:space="[^"]*"/g, "");
  const titulo = (/<title>[\s\S]*?<\/title>/.exec(m[2]) || [""])[0];
  return `<svg${attrs}>${titulo}<use href="${rel}#${id}"/></svg>`;
}
// 🔗 de los títulos: se dibuja con CSS en la hoja principal (una vez, no en cada título).
const hojaPrincipal = archivoJunto || path.join(raiz, "estilos.css");
let anclaCss = false;
{
  const ej = /<a role="anchor"[^>]*>(<svg\b[\s\S]*?<\/svg>)<\/a>/.exec(htmlRef) ||
    paginas.slice(0, 300).map((p) => /<a role="anchor"[^>]*>(<svg\b[\s\S]*?<\/svg>)<\/a>/.exec(fs.readFileSync(p, "utf8"))).find(Boolean);
  if (ej && fs.existsSync(hojaPrincipal)) {
    let svg = ej[1].replace(/\s(width|height)="[^"]*"/g, "");
    if (!/\sxmlns=/.test(svg)) svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
    const url = "data:image/svg+xml," + encodeURIComponent(svg).replace(/'/g, "%27");
    fs.appendFileSync(hojaPrincipal, `\na[role="anchor"]:empty::before{content:"";display:inline-block;width:18px;height:18px;vertical-align:middle;background:currentColor;-webkit-mask:url('${url}') center/contain no-repeat;mask:url('${url}') center/contain no-repeat}\n`);
    anclaCss = true;
  }
}

// ---------------------------------------------------------------- 6. configuración del grafo
const offlineJs = path.join(raiz, "static", "kg", "offline.js");
const MARCA_GRAFO = "/*KG_GRAFO_CFG*/null";
let cfgGrafo = null; // [cfg del grafo local, cfg del grafo global] tal como van en el HTML
if (fs.existsSync(offlineJs) && fs.readFileSync(offlineJs, "utf8").includes(MARCA_GRAFO)) {
  const vistos = new Map();
  for (const p of muestraIconos) {
    const h = fs.readFileSync(p, "utf8");
    const a = /<div class="graph-container" data-cfg="([^"]*)"/.exec(h), b = /<div class="global-graph-container" data-cfg="([^"]*)"/.exec(h);
    if (a && b) { const k = a[1] + "\u0000" + b[1]; vistos.set(k, (vistos.get(k) || 0) + 1); }
  }
  const [comun, n] = [...vistos].sort((x, y) => y[1] - x[1])[0] || [];
  if (comun && n >= muestraIconos.length * 0.9) {
    cfgGrafo = comun.split("\u0000");
    const desescapar = (t) => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const js = fs.readFileSync(offlineJs, "utf8").replace(MARCA_GRAFO, JSON.stringify(cfgGrafo.map(desescapar)));
    fs.writeFileSync(offlineJs, js);
    console.log(`Configuración del grafo pasada a offline.js (${cfgGrafo[0].length + cfgGrafo[1].length} bytes por página)`);
  }
}

// ---------------------------------------------------------------- 7 y 8. cabecera
const META_FUERA = [
  /<meta name="twitter:(title|description|image)" content="[^"]*"\/>/g,
  /<meta property="twitter:(domain|url)" content="[^"]*"\/>/g,
  /<meta property="og:image:(url|type|alt)" content="[^"]*"\/>/g,
  /<meta name="generator" content="Quartz"\/>/g,
];
function cabecera(html) {
  const fin = html.indexOf("</head>");
  if (fin < 0) return html;
  let head = html.slice(0, fin);
  for (const re of META_FUERA) head = head.replace(re, "");
  // Fuentes de Google: Quartz las pide dos veces (la primera sin codificar). Se deja la segunda.
  const fuentes = head.match(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]*"\/>/g) || [];
  if (fuentes.length > 1) {
    head = head.replace(fuentes[0], "");
    head = head.replace('<link rel="preconnect" href="https://fonts.googleapis.com"/>', "");
    head = head.replace('<link rel="preconnect" href="https://fonts.gstatic.com"/>', "");
  }
  if (!html.includes('class="katex')) {
    head = head.replace(/<link href="https:\/\/cdn\.jsdelivr\.net\/npm\/katex@[^"]*\/katex\.min\.css"[^>]*\/>/, "");
    head = head.replace(/<link rel="preconnect" href="https:\/\/cdnjs\.cloudflare\.com"[^>]*\/>/, "");
  }
  // Precarga del prescript: el <script> que lo carga va en la misma cabecera, sin defer.
  const pre = /<link rel="preload" href="([^"]*prescript-[0-9a-f]+\.js)" as="script"\/>/.exec(head);
  if (pre && head.includes(`<script src="${pre[1]}"`)) head = head.replace(pre[0], "");
  return head + html.slice(fin);
}

// ---------------------------------------------------------------- 9. backlinks largos
const TOPE_ENLACES = 60, POR_PARTE = 500;
// El mismo texto lo pone offline.js después de cada «Ver más».
const textoMas = (quedan) => quedan > POR_PARTE ? `Ver ${POR_PARTE} más (quedan ${quedan.toLocaleString("es-MX")})` : `Ver ${quedan.toLocaleString("es-MX")} más`;
let conEnlacesAparte = 0, bytesEnlacesAparte = 0;
function backlinks(html, p) {
  const i = html.indexOf('<div class="backlinks">');
  if (i < 0) return html;
  const ul = /<ul\b[^>]*>/.exec(html.slice(i));
  if (!ul) return html;
  const ini = i + ul.index + ul[0].length;
  const fin = html.indexOf("</ul>", ini);
  if (fin < 0) return html;
  const items = html.slice(ini, fin).match(/<li>[\s\S]*?<\/li>/g) || [];
  if (items.length <= TOPE_ENLACES + 20) return html;
  const resto = items.slice(TOPE_ENLACES);
  // El resto, en archivos de 500 al lado de la página: cada «Ver más» baja e inserta solo uno.
  const base = path.basename(p, ".html") + ".enlaces";
  const partes = Math.ceil(resto.length / POR_PARTE);
  for (let k = 0; k < partes; k++) {
    const trozo = resto.slice(k * POR_PARTE, (k + 1) * POR_PARTE).join("");
    fs.writeFileSync(path.join(path.dirname(p), `${base}-${k + 1}.html`), trozo);
    bytesEnlacesAparte += Buffer.byteLength(trozo);
  }
  conEnlacesAparte++;
  const boton = `<li class="kg-mas-enlaces"><button type="button" class="kg-btn" data-kg-enlaces="${base.replace(/"/g, "&quot;")}" data-parte="1" data-partes="${partes}" data-quedan="${resto.length}">${textoMas(resto.length)}</button></li>`;
  const cola = html.slice(ini, fin).replace(/<li>[\s\S]*?<\/li>/g, "");
  return html.slice(0, ini) + items.slice(0, TOPE_ENLACES).join("") + boton + cola + html.slice(fin);
}

// ---------------------------------------------------------------- aplicar
let antes = 0, despues = 0, conCss = 0, sinCss = 0, listados = 0;
for (const p of paginas) {
  let html = fs.readFileSync(p, "utf8");
  const original = html.length;
  antes += Buffer.byteLength(html);

  for (const [grande, chico] of iconos) html = html.split(grande).join(chico);
  if (anclaCss) html = sinIconos(html);
  if (compartidos.size) {
    let relIconos = path.relative(path.dirname(p), archivoIconos).split(path.sep).join("/");
    if (!relIconos.startsWith(".")) relIconos = "./" + relIconos;
    html = html.replace(reSvg, (svg) => (compartidos.has(svg) ? usoDe(svg, compartidos.get(svg), relIconos) : svg));
  }
  if (cfgGrafo) {
    html = html.replace(`<div class="graph-container" data-cfg="${cfgGrafo[0]}"`, '<div class="graph-container"');
    html = html.replace(`<div class="global-graph-container" data-cfg="${cfgGrafo[1]}"`, '<div class="global-graph-container"');
  }
  html = cabecera(html);
  html = backlinks(html, p);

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
console.log(`Páginas con backlinks aparte: ${conEnlacesAparte} (${(bytesEnlacesAparte / 1048576).toFixed(1)} MB que ya no van dentro de la página)`);
console.log(`HTML: ${(antes / 1048576).toFixed(0)} MB → ${(despues / 1048576).toFixed(0)} MB (${paginas.length} páginas)`);
