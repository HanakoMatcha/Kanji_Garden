// Convierte el HTML que devuelve la API de Wiktionary (action=parse) a texto legible.
// Quita tablas de formas históricas, imágenes, referencias y navegación; conserva
// párrafos y listas. Sin dependencias: el HTML de MediaWiki es regular.

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };

function decodificar(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (todo, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : todo;
    }
    return ENTIDADES[e.toLowerCase()] ?? todo;
  });
}

// Quita un elemento entero (con anidación del mismo tipo) cuando su etiqueta de apertura cumple `filtro`.
function quitarElementos(html, etiqueta, filtro = () => true) {
  const apertura = new RegExp(`<${etiqueta}\\b[^>]*>`, "gi");
  let salida = "", pos = 0, m;
  while ((m = apertura.exec(html))) {
    if (m.index < pos || !filtro(m[0])) continue;
    // Busca el cierre que equilibra las aperturas anidadas.
    const re = new RegExp(`<(/?)${etiqueta}\\b[^>]*>`, "gi");
    re.lastIndex = m.index;
    let prof = 0, fin = html.length, t;
    while ((t = re.exec(html))) {
      prof += t[1] ? -1 : 1;
      if (prof === 0) { fin = t.index + t[0].length; break; }
    }
    salida += html.slice(pos, m.index);
    pos = fin;
    apertura.lastIndex = fin;
  }
  return salida + html.slice(pos);
}

const clase = (re) => (abre) => re.test((abre.match(/class="([^"]*)"/) || [, ""])[1]);

export function htmlATexto(html) {
  let h = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "");
  h = quitarElementos(h, "table");
  h = quitarElementos(h, "figure");
  h = quitarElementos(h, "sup", clase(/\breference\b/));
  h = quitarElementos(h, "ol", clase(/\breferences\b/));
  h = quitarElementos(h, "div", clase(/\b(mw-heading|NavHead|toc|mw-references-wrap|thumb|noprint|maintenance-box|checksense)\b/));
  h = quitarElementos(h, "span", clase(/\b(mw-editsection|noprint)\b/));
  h = h
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<dd\b[^>]*>/gi, "\n  ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|ul|ol|dl|li|dd|dt|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodificar(h)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Separa la salida de un lote: cada bloque empieza con un encabezado de marca
// (===KGMARCA <n>=== o ===KGOC <n>===) y llega hasta la siguiente marca.
export function separarLote(html) {
  const bloques = [];
  const marcas = [...html.matchAll(/<h3 id="(KGMARCA|KGOC)_(\d+)">/g)];
  marcas.forEach((m, i) => {
    const ini = html.indexOf("</div>", m.index) + 6; // fin del contenedor mw-heading
    const fin = i + 1 < marcas.length ? html.lastIndexOf("<div", marcas[i + 1].index) : html.length;
    bloques.push({ tipo: m[1], n: Number(m[2]), html: html.slice(ini, fin) });
  });
  return bloques;
}
