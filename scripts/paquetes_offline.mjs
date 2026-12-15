// Paquetes para usar el sitio sin conexión (offline.js + pwa/sw.js). Se ejecuta al final del
// deploy, con el sitio ya terminado: recorre public/, calcula la huella de cada archivo y lo
// reparte en paquetes. Escribe public/offline/indice.json y public/offline/<id>.json.
// Con las huellas, la app solo vuelve a bajar lo que cambió entre una compilación y otra.
//
// Uso: node scripts/paquetes_offline.mjs public
import fs from "fs";
import path from "path";
import crypto from "crypto";

const raiz = process.argv[2] || "public";
const salida = path.join(raiz, "offline");

const PAQUETES = [
  { id: "base", nombre: "Básico", descripcion: "Portada, catálogos, blog, buscador, estilos y scripts. Siempre se incluye." },
  { id: "kanji-joyo", nombre: "Kanji Jōyō y Jinmeiyō", descripcion: "Las fichas de los kanji de uso común y de nombres, con sus trazos para practicar." },
  { id: "vocab", nombre: "Vocabulario", descripcion: "Todas las palabras." },
  { id: "gramatica", nombre: "Gramática", descripcion: "Todos los puntos de gramática." },
  { id: "kanji-resto", nombre: "Resto de los kanji", descripcion: "Los kanji raros, variantes y de las extensiones de Unicode." },
  { id: "componentes", nombre: "Componentes", descripcion: "Las fichas de componentes y radicales." },
  { id: "fuentes-raras", nombre: "Fuente para kanji raros", descripcion: "Jigmo: para ver sin conexión los caracteres que tu sistema no trae." },
  { id: "analizador", nombre: "Analizador de frases", descripcion: "El diccionario del analizador (kuromoji)." },
  { id: "etiquetas", nombre: "Páginas de etiquetas", descripcion: "Listados por etiqueta." },
];

// Qué es ficha de qué tipo, según el índice de Quartz (slug → etiquetas).
const indiceQuartz = JSON.parse(fs.readFileSync(path.join(raiz, "static", "contentIndex.json"), "utf8"));
const etiquetas = new Map();
for (const [slug, d] of Object.entries(indiceQuartz)) etiquetas.set(slug.normalize("NFC"), d.tags || []);

function paqueteDe(ruta) {
  if (ruta.startsWith("offline/") || ruta.startsWith("editor/") || ruta === "sw.js" || ruta.endsWith(".map")) return null;
  if (ruta.startsWith("static/jigmo/") && ruta.endsWith(".woff2")) return "fuentes-raras";
  if (ruta.startsWith("static/kuromoji/") || ruta.startsWith("analizador/") || ruta === "static/analizador.json") return "analizador";
  if (ruta.startsWith("tags/")) return "etiquetas";
  // «<página>.enlaces-N.html» (backlinks aparte) va en el mismo paquete que su página.
  const slug = ruta.replace(/(\.enlaces-\d+)?\.html$/, "").normalize("NFC");
  const tags = etiquetas.get(slug);
  // Solo las fichas van a su paquete; los índices y catálogos de cada carpeta, al básico.
  if (ruta.startsWith("kanji/") && tags && tags.includes("kanji")) return tags.includes("joyo") || tags.includes("jinmeiyo") ? "kanji-joyo" : "kanji-resto";
  if (ruta.startsWith("vocab/") && tags && tags.includes("vocabulario")) return "vocab";
  if (ruta.startsWith("gramatica/") && tags && tags.includes("gramatica")) return "gramatica";
  if (ruta.startsWith("componentes/") && ruta !== "componentes/index.html" && !/\/pagina-|\/index\.html$/.test(ruta)) return "componentes";
  return "base";
}

// Trazos de Hanzi Writer (jsDelivr) de las fichas que tienen práctica de trazo.
const HANZI = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/";
// Imágenes de kanjium (jsDelivr) que salen en las fichas.
const reImagen = /<img[^>]+src="(https:\/\/cdn\.jsdelivr\.net\/gh\/HanakoMatcha\/kanjium-assets[^"]+)"/g;

const contenido = Object.fromEntries(PAQUETES.map((p) => [p.id, { archivos: [], externos: new Set() }]));
(function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { recorrer(p); continue; }
    const ruta = path.relative(raiz, p).split(path.sep).join("/");
    const paq = paqueteDe(ruta);
    if (!paq) continue;
    const datos = fs.readFileSync(p);
    const huella = crypto.createHash("sha1").update(datos).digest("hex").slice(0, 10);
    contenido[paq].archivos.push([ruta, huella, datos.length]);
    if (ruta.endsWith(".html") && (paq.startsWith("kanji") || paq === "componentes")) {
      const html = datos.toString("utf8");
      if (html.includes("kanji-quiz-container") || html.includes("kanji-writer-target")) {
        const c = [...path.basename(ruta, ".html")][0];
        if (c) contenido[paq].externos.add(HANZI + encodeURIComponent(c) + ".json");
      }
      for (const m of html.matchAll(reImagen)) contenido[paq].externos.add(m[1].replace(/&amp;/g, "&"));
    }
  }
})(raiz);
// La librería del practicador se carga desde jsDelivr en todas las páginas.
contenido.base.externos.add("https://cdn.jsdelivr.net/npm/hanzi-writer@3.7/dist/hanzi-writer.min.js");

fs.mkdirSync(salida, { recursive: true });
const indice = { generado: new Date().toISOString(), paquetes: [] };
for (const p of PAQUETES) {
  const c = contenido[p.id];
  if (!c.archivos.length) continue;
  c.archivos.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const lista = { archivos: c.archivos, externos: [...c.externos].sort() };
  const texto = JSON.stringify(lista);
  fs.writeFileSync(path.join(salida, `${p.id}.json`), texto);
  const bytes = c.archivos.reduce((s, f) => s + f[2], 0) + lista.externos.length * 3000;
  const huella = crypto.createHash("sha1").update(texto).digest("hex").slice(0, 10);
  indice.paquetes.push({ ...p, archivos: c.archivos.length, externos: lista.externos.length, bytes, huella });
  console.log(`${p.id}: ${c.archivos.length} archivos${lista.externos.length ? ` + ${lista.externos.length} externos` : ""} · ${(bytes / 1048576).toFixed(1)} MB`);
}
fs.writeFileSync(path.join(salida, "indice.json"), JSON.stringify(indice, null, 1));
