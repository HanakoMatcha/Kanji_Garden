import fs from "fs";
import path from "path";

const ASSETS_REPO = "HanakoMatcha/kanjium-assets";
const ASSETS_CDN = `https://cdn.jsdelivr.net/gh/${ASSETS_REPO}@main`;
const SIN_JLPT = "Sin nivel JLPT";

// Tablas maestras en Supabase (esquema en supabase/maestra.sql). Son privadas: el build
// las lee con la clave secreta, que llega del secret SUPABASE_SECRET_KEY de GitHub.
// Nunca escribir esa clave en el código.
const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY || "";

async function leerSupabase(tabla, filtro = "") {
  const filas = [];
  const paso = 1000; // máximo de filas por petición en Supabase
  for (let desde = 0; ; desde += paso) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?select=*&order=id${filtro}`, {
      headers: { apikey: SUPABASE_KEY, Range: `${desde}-${desde + paso - 1}`, "Range-Unit": "items" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const lote = await res.json();
    for (const fila of lote) {
      delete fila.id;
      delete fila.actualizada;
      filas.push(fila);
    }
    if (lote.length < paso) break;
  }
  return filas;
}

// Lee una tabla de Supabase. Si falla o está vacía se detiene el build, así la web
// publicada se queda como estaba en vez de salir sin datos.
async function leerTabla(tabla) {
  if (!SUPABASE_KEY) throw new Error("Falta el secret SUPABASE_SECRET_KEY en GitHub");
  const filas = await leerSupabase(tabla);
  if (!filas.length) throw new Error(`La tabla ${tabla} de Supabase está vacía`);
  console.log(`  ${tabla}: ${filas.length} filas desde Supabase`);
  return filas;
}

const ETIQUETAS_IMG = {
  origin: "Origen",
  tensho: "Tenshō (sello pequeño)",
  gyousho: "Gyōsho (semicursiva)",
  sousho: "Sōsho (cursiva)",
  kso_images: "KSO",
};

const TIPOS_GRAMATICA_ES = {
  Adverb: "Adverbio",
  "Compound Particle": "Partícula compuesta",
  "Noun / Nominalizer": "Sustantivo / Nominalizador",
  "Suffix / Prefix": "Sufijo / Prefijo",
  Keigo: "Keigo (敬語)",
  Expression: "Expresión",
  "Verb Form": "Forma verbal",
  Conjunction: "Conjunción",
  Particle: "Partícula",
  "Auxiliary Verb": "Verbo auxiliar",
};

const ORDEN_IMG = ["origin", "tensho", "gyousho", "sousho", "kso_images"];
const CONTENT_DIR = "./content";
// JSON con todas las entradas de cada catálogo filtrable; el workflow lo copia a public/static/catalogos.
const CATALOGOS_DIR = "./catalogos";
// Texto de búsqueda de cada página de vocabulario; el workflow lo mete en contentIndex.json.
const BUSQUEDA_VOCAB = "./busqueda_vocab.json";
const PENDIENTES = "./pendientes.json";
// Datos compactos para el analizador de frases (analizador.html); el workflow lo copia a
// public/static/analizador.json. Así cada nodo del gráfico enlaza con su ficha del jardín.
const DATOS_ANALIZADOR = "./analizador_datos.json";
// k: kanji -> [significado, on, kun, componentes, jlpt]; c: componente -> significado;
// v: palabra -> [kana, español]; g: [slug, nombre, lectura, significado, jlpt].
const datosAnalizador = { k: {}, c: {}, v: {}, g: [] };
const significadoBreve = (s) => String(s || "").split(/[;；]/)[0].split(/,(?![^(]*\))/).slice(0, 3).join(",").trim().slice(0, 90);

["vocab", "kanji", "componentes", "colecciones", "gramatica"].forEach((dir) => {
  const p = path.join(CONTENT_DIR, dir);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});

function escribirSiCambio(ruta, contenidoNuevo) {
  if (fs.existsSync(ruta)) {
    const contenidoViejo = fs.readFileSync(ruta, "utf8");
    if (contenidoViejo === contenidoNuevo) return;
  }
  fs.writeFileSync(ruta, contenidoNuevo);
}

// Une los textos en una línea y añade una copia sin tildes, porque el buscador
// no las ignora: así "reduccion" también encuentra "reducción".
function textoBusqueda(partes) {
  const texto = partes.filter(Boolean).join(" · ").replace(/\s+/g, " ").trim();
  const quitarTildes = (p) => p.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  const extra = [...new Set(texto.split(/[\s,;:()·、]+/).filter((p) => quitarTildes(p) !== p).map(quitarTildes))];
  return extra.length > 0 ? `${texto} · ${extra.join(" ")}` : texto;
}

function nombreSeguro(s) {
  return String(s).normalize("NFC").replace(/[\/\\?%*:|"<>#&\s]/g, "_");
}

// Columna «Fuentes» (la rellenas en el editor): una fuente por línea o separadas por «;».
// Se pinta al final de la ficha en letra pequeña y gris (clase fuente-glifo). Acepta
// [texto](https://…), «Nombre | https://…» o una dirección suelta.
function enlaceFuente(f) {
  const enlace = (texto, url) => `<a href="${escaparHtml(url)}" target="_blank" rel="noopener">${escaparHtml(texto)}</a>`;
  let m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(f);
  if (m) return enlace(m[1], m[2]);
  m = /^(.+?)\s*\|\s*(https?:\/\/\S+)$/.exec(f);
  if (m) return enlace(m[1], m[2]);
  if (/^https?:\/\/\S+$/.test(f)) {
    let nombre = f;
    try { nombre = new URL(f).hostname.replace(/^www\./, ""); } catch {}
    return enlace(nombre, f);
  }
  return escaparHtml(f).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
}
function lineaFuentes(row) {
  const fuentes = String(getValor(row, ["Fuentes", "Fuente", "Sources"]) || "")
    .split(/\n|;/).map((f) => f.trim().replace(/^[-*•]\s*/, "")).filter(Boolean);
  if (!fuentes.length) return "";
  return `\n<p class="fuente-glifo">Fuente${fuentes.length > 1 ? "s" : ""}: ${fuentes.map(enlaceFuente).join(" · ")}.</p>\n`;
}

function yamlStr(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// Kanji en cualquier bloque CJK: Extensión A, bloque principal completo,
// compatibilidad y Extensiones B–I (planos 2 y 3). Deja fuera 々, 〇 y los
// radicales sueltos (⺀–⿕), que no tienen ficha propia.
// Bloque de Unicode de un carácter (para la ficha). Rangos según Unicode 17.0.
const COMPAT_UNIFICADOS = new Set([0xfa0e, 0xfa0f, 0xfa11, 0xfa13, 0xfa14, 0xfa1f, 0xfa21, 0xfa23, 0xfa24, 0xfa27, 0xfa28, 0xfa29]);
const BLOQUES_UNICODE = [
  [0x4e00, 0x9fff, "CJK Unified Ideographs (bloque base / URO)", "Plano 0 (BMP)", "uro", "Base (URO)"],
  [0x3400, 0x4dbf, "Extensión A", "Plano 0 (BMP)", "a", "Ext. A"],
  [0x20000, 0x2a6df, "Extensión B", "Plano 2 (SIP)", "b", "Ext. B"],
  [0x2a700, 0x2b73f, "Extensión C", "Plano 2 (SIP)", "c", "Ext. C"],
  [0x2b740, 0x2b81f, "Extensión D", "Plano 2 (SIP)", "d", "Ext. D"],
  [0x2b820, 0x2ceaf, "Extensión E", "Plano 2 (SIP)", "e", "Ext. E"],
  [0x2ceb0, 0x2ebef, "Extensión F", "Plano 2 (SIP)", "f", "Ext. F"],
  [0x30000, 0x3134f, "Extensión G", "Plano 3 (TIP)", "g", "Ext. G"],
  [0x31350, 0x323af, "Extensión H", "Plano 3 (TIP)", "h", "Ext. H"],
  [0x2ebf0, 0x2ee5f, "Extensión I", "Plano 2 (SIP)", "i", "Ext. I"],
  [0x323b0, 0x3347f, "Extensión J", "Plano 3 (TIP)", "j", "Ext. J"],
  [0xf900, 0xfaff, "Ideogramas de compatibilidad", "Plano 0 (BMP)", "compat", "Compatibilidad"],
  [0x2f800, 0x2fa1f, "Suplemento de ideogramas de compatibilidad", "Plano 2 (SIP)", "compat", "Compatibilidad"],
  [0x2e80, 0x2eff, "Suplemento de radicales CJK", "Plano 0 (BMP)", "radicales", "Radicales"],
  [0x2f00, 0x2fdf, "Radicales Kangxi", "Plano 0 (BMP)", "radicales", "Radicales"],
  [0x31c0, 0x31ef, "Trazos CJK", "Plano 0 (BMP)", "otros", "Otros"],
  [0x3000, 0x303f, "Símbolos y puntuación CJK", "Plano 0 (BMP)", "otros", "Otros"],
];
const ORDEN_BLOQUES = ["uro", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "compat", "radicales", "otros"];
function bloqueUnicode(caracter) {
  const cp = String(caracter).codePointAt(0);
  const codigo = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
  if (COMPAT_UNIFICADOS.has(cp)) return { codigo, bloque: "Ideogramas de compatibilidad (uno de los 12 unificados)", plano: "Plano 0 (BMP)", slug: "compat", corto: "Compatibilidad" };
  const b = BLOQUES_UNICODE.find(([ini, fin]) => cp >= ini && cp <= fin);
  return b ? { codigo, bloque: b[2], plano: b[3], slug: b[4], corto: b[5] } : { codigo, bloque: "Otro bloque", plano: "", slug: "otros", corto: "Otros" };
}

function extraerKanjis(texto) {
  if (!texto) return [];
  const regex = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}\u{30000}-\u{3347F}]/gu;
  return Array.from(new Set(texto.match(regex) || []));
}

function filtrarComponentesValidos(texto) {
  if (!texto) return [];
  const regex = /[⺀-⿕㐀-䶿一-鿿豈-﫿\u{20000}-\u{2EBEF}]/gu;
  return Array.from(new Set(texto.match(regex) || []));
}

function etiquetaJlpt(valor) {
  if (!valor || valor === SIN_JLPT) return "";
  const s = String(valor)
    .toLowerCase()
    .replace(/^jlpt[\s-_]*/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s ? `jlpt-${s}` : "";
}

function getValor(row, posiblesNombres) {
  const lista = Array.isArray(posiblesNombres) ? posiblesNombres : [posiblesNombres];
  const clavesFila = Object.keys(row);
  for (const nombre of lista) {
    const target = nombre.trim().toLowerCase();
    const claveEncontrada = clavesFila.find(
      (k) => k.replace(/^\uFEFF/, "").trim().toLowerCase() === target
    );
    if (claveEncontrada && row[claveEncontrada] !== undefined && row[claveEncontrada] !== null) {
      const val = String(row[claveEncontrada]).trim();
      if (val !== "") return val;
    }
  }
  return "";
}

function escaparHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Restos del scraping de la hoja: "飽 く" (furigana eliminado), "end ." o "( to the end )".
function limpiarTextoGramatica(s) {
  return String(s ?? "")
    .replace(/([一-龯々㐀-䶿])[ \t]+(?=[\u3040-\u309f])/gu, "$1")
    .replace(/[ \t]+([.,!?;:)])/g, "$1")
    .replace(/\([ \t]+/g, "(")
    .replace(/[ \t]{2,}/g, " ");
}

// Texto de la hoja -> Markdown seguro: evita que ~ (tachado GFM), $ (LaTeX), * _ [ ] ` |
// o etiquetas HTML sueltas se interpreten como formato.
function escaparMd(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_\[\]~$|#])/g, "\\$1");
}

function slugSimple(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function esVerdadero(val) {
  const s = String(val).trim().toLowerCase();
  return s === "1" || s === "true" || s === "sí" || s === "si";
}

// Códigos de idioma de Wiktionary → nombre. La tabla vive en idiomas_wiktionary.json:
//  - nombres / familias: lenguas y familias frecuentes (nombres en inglés, como en Wiktionary)
//  - iso: tabla ISO 639-3/639-1 completa (nombres en inglés) como respaldo
const TABLA_IDIOMAS = JSON.parse(
  fs.readFileSync(new URL("./idiomas_wiktionary.json", import.meta.url), "utf8")
);

// Palabras inglesas que también son códigos ISO: nunca se tratan como idioma
const PALABRAS_NO_IDIOMA = new Set(`a an the of to in on at by as is it be or and for but not no so do if up us we he me my
are was has had may can see one two six ten how who why way out use due its his her she him our you any all few new old own
per via too yet now off far end act add age ago aid aim air arm art ask bad bag bar bat bed big bit box boy bus buy car cat
cow cry cup cut day did die dig dog dry ear eat egg eye fan fat fee fit fix fly fog fun gas get god got gun guy hat hit hot
ice ill job joy key kid lab law lay led leg let lie lip lot low mad man map mid mix mud net nor nut odd oil ore pan pay pen
pet pie pig pit pot put rat raw red rid rim rod row rub run sad sat saw say sea set sew shy sin sir sit ski sky son spy
sum sun tag tan tap tax tea tie tin tip toe ton top toy try tub van war wax web wet win wit won yes zoo et al ca cf vs pp ad
bc ce ie eg ok oh ah ha hi om tv pc id`.split(/\s+/));

// Lenguas de la entrada: en "zh sit-pro *naq" el primer código es la lengua
// de la entrada (Wiktionary no la muestra) y el segundo la lengua de origen.
const LENGUAS_ENTRADA = new Set(["zh", "ja", "ko", "vi", "yue", "cmn", "nan", "och", "ltc", "lzh", "okm", "ojp"]);
// Palabras tras las que un código conocido se lee como idioma
const CONTEXTO_IDIOMA = new Set(["from", "compare", "cf.", "cognate", "with", "and", "or", "of", "also", "see", "like", "whence", "vs."]);

function nombreProto(base) {
  const n = TABLA_IDIOMAS.familias[base] || TABLA_IDIOMAS.nombres[base];
  const nombre = n || TABLA_IDIOMAS.iso[base];
  return nombre ? `Proto-${nombre}` : null;
}

// Devuelve el nombre del idioma o null si el código no se conoce
function nombreIdioma(codigo) {
  const { nombres, familias, iso } = TABLA_IDIOMAS;
  if (nombres[codigo]) return nombres[codigo];
  if (familias[codigo]) return familias[codigo];
  if (codigo.endsWith("-pro")) return nombreProto(codigo.slice(0, -4));
  return iso[codigo] || null;
}

// ¿Es un código frecuente de la tabla (no solo del respaldo ISO)?
function esIdiomaConocido(codigo) {
  const { nombres, familias } = TABLA_IDIOMAS;
  if (codigo.endsWith("-pro")) {
    const base = codigo.slice(0, -4);
    return Boolean(familias[base] || nombres[base]);
  }
  return Boolean(nombres[codigo] || familias[codigo]);
}

// Plantillas que solo son de mantenimiento o maquetación: se descartan
const PLANTILLAS_DESCARTABLES = /^(rfe|rfv-etym|attention|wp|wikipedia|top\d?|mid\d?|bottom|multiple images|zh-see|ja-see|ja-kanjitab|picdic\w*|cln|c|C|tlb|lb|defdate|nb\.\.\.)$/i;
// Plantillas cuyos argumentos son "lengua destino | lengua origen | forma | alt | glosa"
const PLANTILLAS_ORIGEN = /^(inh|inh\+|der|der\+|bor|bor\+|lbor|slbor|cal|calque|sl|semantic loan|uder|ubor|noncog|ncog)$/i;
// Plantillas "lengua | forma | alt | glosa" que muestran el nombre de la lengua
const PLANTILLAS_COGNADO = /^(cog|cognate|m\+)$/i;
// Igual, pero Wiktionary solo muestra la forma (sin nombre de lengua)
const PLANTILLAS_MENCION = /^(m|mention|l|link|ll)$/i;

// Convierte una plantilla de Wiktionary en texto legible en vez de borrarla
function renderPlantillaWiktionary(cuerpo) {
  const partes = cuerpo.split("|").map((p) => p.trim());
  const nombre = partes.shift() || "";
  if (PLANTILLAS_DESCARTABLES.test(nombre)) return "";

  const posicionales = [];
  const nombrados = {};
  for (const p of partes) {
    const m = p.match(/^([\w-]+)=(.*)$/);
    if (m) nombrados[m[1]] = m[2].trim();
    else posicionales.push(p);
  }

  const forma = (lengua, palabra, alt, glosa) => {
    const glosaFinal = glosa || nombrados.t || nombrados.gloss || "";
    const tr = nombrados.tr ? ` (${nombrados.tr})` : "";
    return [
      lengua ? (nombreIdioma(lengua) ? marcarNombre(nombreIdioma(lengua)) : lengua) : "",
      (alt || (palabra === "-" ? "" : palabra) || "") + tr,
      glosaFinal ? `«${glosaFinal}»` : "",
    ].filter(Boolean).join(" ");
  };

  if (PLANTILLAS_ORIGEN.test(nombre)) {
    const [, origen, palabra, alt, glosa] = posicionales;
    return forma(origen, palabra, alt, glosa);
  }
  if (PLANTILLAS_COGNADO.test(nombre)) {
    const [lengua, palabra, alt, glosa] = posicionales;
    return forma(lengua, palabra, alt, glosa);
  }
  if (PLANTILLAS_MENCION.test(nombre)) {
    const [, palabra, alt, glosa] = posicionales;
    return forma("", palabra, alt, glosa);
  }

  // Plantilla desconocida: conservar sus argumentos visibles
  return posicionales
    .filter(Boolean)
    .map((p) => (esIdiomaConocido(p) ? marcarNombre(nombreIdioma(p)) : p))
    .join(" ");
}

const TOKEN_CODIGO = "[a-z]{2,3}(?:-[a-z]{2,5}){0,2}";

// Los nombres ya traducidos se envuelven en marcadores para que no se vuelvan
// a leer como códigos ("min del sur" → "del" no es Delaware)
const marcarNombre = (n) => `\u0001${n}\u0002`;
const quitarMarcas = (t) => t.replace(/[\u0001\u0002]/g, "");

// Traduce los códigos de idioma sueltos en el texto ya aplanado de Wiktionary.
// Solo se traduce cuando el contexto indica que es un idioma, para no tocar
// palabras inglesas que coinciden con códigos ISO ("to", "may", "sit"...).
function traducirCodigosIdioma(texto) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}_*'’.-])(${TOKEN_CODIGO})(?![\\p{L}\\p{N}_'’=-])`, "gu");
  const reSiguiente = new RegExp(`^\\s+(${TOKEN_CODIGO})(?![\\p{L}\\p{N}_'’-])`, "u");
  const protegidos = [];
  texto = texto.replace(/\u0001[^\u0002]*\u0002/g, (t) => `\u0003${protegidos.push(t) - 1}\u0004`);
  let salida = "";
  let ultimo = 0;
  let m;

  while ((m = re.exec(texto))) {
    const codigo = m[1];
    const inicio = m.index;
    let fin = inicio + codigo.length;
    let reemplazo = null;

    // Cadena "lengua de entrada + lengua de origen": se queda solo la de origen
    const siguienteCodigo = texto.slice(fin).match(reSiguiente);
    const origen = siguienteCodigo && siguienteCodigo[1];
    // También "tbq-blg sit-pro": un código con guion desconocido seguido de otro
    const esLenguaEntrada =
      LENGUAS_ENTRADA.has(codigo) || (codigo.includes("-") && !nombreIdioma(codigo));
    if (
      esLenguaEntrada &&
      origen &&
      nombreIdioma(origen) &&
      // "sit", "map", "tai"... son palabras inglesas pero tras "zh" son familias
      (!PALABRAS_NO_IDIOMA.has(origen) || TABLA_IDIOMAS.familias[origen])
    ) {
      reemplazo = nombreIdioma(siguienteCodigo[1]);
      fin += siguienteCodigo[0].length;
    } else {
      reemplazo = decidirCodigoSuelto(codigo, texto.slice(0, inicio), texto.slice(fin));
    }

    if (reemplazo) {
      // "Old Chinese - /*ni[t]-s/": el guion es una forma vacía de la plantilla
      const formaVacia = texto.slice(fin).match(/^[ \t]+-(?=[ \t])/);
      if (formaVacia) fin += formaVacia[0].length;
      salida += texto.slice(ultimo, inicio) + reemplazo;
      ultimo = fin;
    }
    re.lastIndex = fin;
  }
  return (salida + texto.slice(ultimo)).replace(/\u0003(\d+)\u0004/g, (_, i) => protegidos[i]);
}

function decidirCodigoSuelto(codigo, antes, despues) {
  const nombre = nombreIdioma(codigo);
  if (!nombre) return null;

  const siguiente = (despues.match(/^\s+(\S+)/) || [])[1] || "";
  const anterior = (antes.match(/(\S+)\s*$/) || [])[1] || "";
  const inicioSegmento = /(^|\|)\s*$/.test(antes);
  const siguePalabra = /^\s+[\p{L}\p{N}*]/u.test(despues);
  const trasSeparador = /[,;]$/.test(anterior) && siguePalabra;
  const terminaEnPuntuacion = /^[.,;:)]/.test(despues) || despues.trim() === "";
  // Extranjero = lleva letras/números no ASCII (no basta con ⟩ o comillas tipográficas)
  const siguienteExtranjero =
    siguiente && (/(?![\x00-\x7F])[\p{L}\p{M}\p{N}]/u.test(siguiente) || /^[*-]/.test(siguiente));
  // Romanizaciones coreanas ("리 li 金寳"): no son códigos
  const trasHangul = /\p{Script=Hangul}/u.test(anterior);

  if (PALABRAS_NO_IDIOMA.has(codigo)) {
    // "my" es birmano solo si va seguido de escritura birmana u otra no latina (no china)
    return codigo === "my" && siguienteExtranjero && !/\p{Script=Han}/u.test(siguiente) ? nombre : null;
  }
  if (codigo.includes("-")) return nombre;
  if (siguienteExtranjero && !(trasHangul && !esIdiomaConocido(codigo))) return nombre;

  // A partir de aquí solo códigos frecuentes de la tabla (no familias sueltas,
  // que coinciden con palabras como "map", "sit" o "tai")
  const esFamiliaSuelta = TABLA_IDIOMAS.familias[codigo] && !TABLA_IDIOMAS.nombres[codigo];
  if (!esIdiomaConocido(codigo) || esFamiliaSuelta) return null;
  if ((CONTEXTO_IDIOMA.has(anterior.toLowerCase()) && siguePalabra) || trasSeparador || inicioSegmento) return nombre;
  if (terminaEnPuntuacion && LENGUAS_ENTRADA.has(codigo)) return nombre;
  return null;
}

function limpiarEtimologiaWiktionary(raw) {
  if (!raw) return "Sin datos registrados.";
  let texto = raw
    .replace(/\[\[(?:[^|{}]*\|)*([^\]]+)\]\]/g, "$1")
    .replace(/\{\{([^{}]*)\}\}/g, (_, cuerpo) => renderPlantillaWiktionary(cuerpo));

  // Resúmenes de etimón: "zh :inh sit-pro:*ku(w)" → "Inherited from Proto-Sino-Tibetan *ku(w)"
  texto = texto.replace(
    new RegExp(`(?:(?<![\\w-])(?:${TOKEN_CODIGO})\\s+)?:(inh|der|bor|cal|uder|ubor)\\s+((?:${TOKEN_CODIGO}:\\S+\\s*)+)`, "g"),
    (todo, tipo, pares) => {
      const VERBOS = { inh: "Inherited from", der: "Derived from", uder: "Derived from", bor: "Borrowed from", ubor: "Borrowed from", cal: "Calque of" };
      const partes = pares.trim().split(/\s+/).map((par) => {
        const [codigo, ...resto] = par.split(":");
        const nombre = nombreIdioma(codigo);
        return nombre ? `${marcarNombre(nombre)} ${resto.join(":")}` : null;
      });
      if (partes.some((x) => !x)) return todo;
      return `${VERBOS[tipo]} ${partes.join(", ")} `;
    }
  );

  // Leyendas de imagen: "thumb|zh 女性 |" → "Illustration (Chinese): 女性 |"
  texto = texto.replace(/(?:thumb|left|right)\|([^|]+)\|/gi, (_, leyenda) => {
    const m = leyenda.trim().match(new RegExp(`^(${TOKEN_CODIGO})\\s+(.+)$`));
    return m && esIdiomaConocido(m[1])
      ? `Illustration (${marcarNombre(nombreIdioma(m[1]))}): ${m[2].trim()} |`
      : `Illustration: ${leyenda.trim()} |`;
  });

  // Lista de idiomas al inicio de un segmento: "zh:,yue: |" → "Languages: Chinese, Cantonese |"
  texto = texto.replace(
    new RegExp(`(^|\\|)\\s*((?:${TOKEN_CODIGO}:\\s*,?\\s*)+)(?=\\||$)`, "g"),
    (todo, inicio, lista) => {
      const codigos = lista.split(/[:,\s]+/).filter(Boolean);
      if (!codigos.every(esIdiomaConocido)) return todo;
      return `${inicio} Languages: ${codigos.map((c) => marcarNombre(nombreIdioma(c))).join(", ")} `;
    }
  );

  // Etiquetas sueltas "zh: texto" → "Chinese: texto"
  texto = texto.replace(
    new RegExp(`(?<![\\w-])(${TOKEN_CODIGO}):`, "g"),
    (todo, c) => (esIdiomaConocido(c) && !PALABRAS_NO_IDIOMA.has(c) ? `${marcarNombre(nombreIdioma(c))}:` : todo)
  );

  texto = quitarMarcas(traducirCodigosIdioma(texto));

  texto = texto
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\|\s*\*\s*/g, "\n\n- ")
    .replace(/\s*\|\s*/g, "\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[ \t]*-[ \t]*/gm, "- ")
    .trim();
  return texto || "Sin datos registrados.";
}

function renderBarraPaginacion(numPagina, totalPaginas, rutaBase) {
  const anteriorHref = numPagina === 1
    ? ""
    : (numPagina === 2 ? `${rutaBase}/` : `${rutaBase}/pagina-${numPagina - 1}`);
  const siguienteHref = numPagina < totalPaginas
    ? `${rutaBase}/pagina-${numPagina + 1}`
    : "";

  const enlaceAnterior = numPagina === 1
    ? `<span class="btn-nav-desactivado">← Anterior</span>`
    : `<a href="${anteriorHref}" class="btn-nav-catalogo">← Anterior</a>`;

  const enlaceSiguiente = numPagina < totalPaginas
    ? `<a href="${siguienteHref}" class="btn-nav-catalogo">Siguiente →</a>`
    : `<span class="btn-nav-desactivado">Siguiente →</span>`;

  let opciones = "";
  for (let p = 1; p <= totalPaginas; p++) {
    const valorOpcion = p === 1 ? `${rutaBase}/` : `${rutaBase}/pagina-${p}`;
    const selected = p === numPagina ? "selected" : "";
    opciones += `<option value="${valorOpcion}" ${selected}>Página ${p} de ${totalPaginas}</option>`;
  }

  return `
<div class="barra-paginacion-catalogo">
  <div style="min-width: 100px; text-align: left;">${enlaceAnterior}</div>
  <div class="selector-pagina-wrapper">
    <select class="selector-pagina-dropdown" onchange="const b = window.location.pathname.startsWith('/Kanji_Garden') ? '/Kanji_Garden' : ''; window.location.href = b + this.value;">
      ${opciones}
    </select>
  </div>
  <div style="min-width: 100px; text-align: right;">${enlaceSiguiente}</div>
</div>`;
}

// gruposExtra: [{ etiqueta, opciones: [{ filtro, texto }] }] para chips adicionales (p. ej. tipo gramatical).
// Solo genera el panel: la lógica vive en catalogo.js (inyectado por el workflow), que filtra
// sobre el catálogo completo (static/catalogos/<id>.json) y no solo sobre la página actual.
function renderFiltrosCatalogo(incluirTaxonomia = true, gruposExtra = []) {
  const htmlGruposExtra = gruposExtra
    .map(
      (g) => `
  <div class="grupo-filtro-chips">
    <span class="etiqueta-filtro-chip">${escaparHtml(g.etiqueta)}:</span>
    ${g.opciones
      .map((o) => `<button type="button" class="btn-chip-filtro" data-filtro="${escaparHtml(o.filtro)}">${escaparHtml(o.texto)}</button>`)
      .join("\n    ")}
  </div>`
    )
    .join("");
  return `
<div class="contenedor-filtros-catalogo">
  <div class="grupo-filtro-chips">
    <span class="etiqueta-filtro-chip">JLPT:</span>
    <button type="button" class="btn-chip-filtro" data-filtro="jlpt-n5">N5</button>
    <button type="button" class="btn-chip-filtro" data-filtro="jlpt-n4">N4</button>
    <button type="button" class="btn-chip-filtro" data-filtro="jlpt-n3">N3</button>
    <button type="button" class="btn-chip-filtro" data-filtro="jlpt-n2">N2</button>
    <button type="button" class="btn-chip-filtro" data-filtro="jlpt-n1">N1</button>
    <button type="button" class="btn-chip-reset" id="btn-limpiar-chips">Limpiar</button>
  </div>
  ${
    incluirTaxonomia
      ? `
  <div class="grupo-filtro-chips">
    <span class="etiqueta-filtro-chip">Taxonomía:</span>
    <button type="button" class="btn-chip-filtro" data-filtro="joyo">Jōyō</button>
    <button type="button" class="btn-chip-filtro" data-filtro="jinmeiyo">Jinmeiyō</button>
    <button type="button" class="btn-chip-filtro" data-filtro="hyougaiji">Hyougaiji</button>
    <button type="button" class="btn-chip-filtro" data-filtro="kyuujitai">Kyūjitai</button>
  </div>`
      : ""
  }${htmlGruposExtra}
</div>
`;
}

// Trazos del radical de Kangxi según su número (1-214): la tabla clásica está ordenada por trazos.
const LIMITES_TRAZOS_RADICAL = [
  [6, 1], [29, 2], [60, 3], [94, 4], [117, 5], [146, 6], [166, 7], [175, 8], [186, 9],
  [194, 10], [200, 11], [204, 12], [208, 13], [210, 14], [211, 15], [213, 16], [214, 17],
];
function trazosDeRadical(num) {
  const par = LIMITES_TRAZOS_RADICAL.find(([hasta]) => num <= hasta);
  return par ? par[1] : 0;
}

// "Trazos totales (Wikt)" suele ser un número, pero a veces trae variantes regionales:
// "8 (Mainland), 9 (Hong Kong, Japan, Taiwan)" o "11 or 10". Se prefiere la cifra de Japón.
function numeroTrazos(raw) {
  if (!raw) return 0;
  const japon = String(raw).match(/(\d+)\s*\([^)]*Japan[^)]*\)/i);
  const n = parseInt(japon ? japon[1] : (String(raw).match(/\d+/) || [""])[0], 10);
  return isNaN(n) || n <= 0 ? 0 : n;
}

// A partir de este número de trazos todo se agrupa en un único chip ("30+").
const TRAZOS_TOPE = 30;
function etiquetaTrazos(n) {
  if (!n) return "";
  return n >= TRAZOS_TOPE ? `trazos-${TRAZOS_TOPE}mas` : `trazos-${n}`;
}

// Menús desplegables de búsqueda por radical (los 214 de Kangxi, agrupados por sus trazos)
// y por número total de trazos. Cada menú es un grupo de chips más: catalogo.js los combina
// con "o" dentro del menú y con "y" frente a JLPT/Taxonomía.
// radicales: Map(num -> { glifo, significado, total }) con solo los radicales presentes.
function renderMenusRadicalTrazos(radicales, trazosVistos) {
  const filasRad = new Map();
  Array.from(radicales.keys())
    .sort((a, b) => a - b)
    .forEach((num) => {
      const t = trazosDeRadical(num);
      if (!filasRad.has(t)) filasRad.set(t, []);
      const r = radicales.get(num);
      const titulo = `Radical ${num} · ${r.glifo}${r.significado ? " · " + r.significado : ""} (${r.total} kanji)`;
      filasRad.get(t).push(
        `<button type="button" class="btn-chip-filtro btn-chip-glifo" data-filtro="rad-${num}" title="${escaparHtml(titulo)}">${escaparHtml(r.glifo)}</button>`
      );
    });
  const htmlRad = Array.from(filasRad.entries())
    .map(([t, btns]) => `      <div class="fila-menu-filtro"><span class="num-trazos-fila" title="Radicales de ${t} trazo${t === 1 ? "" : "s"}">${t}</span>${btns.join("")}</div>`)
    .join("\n");

  const htmlTrazos = Array.from(trazosVistos)
    .sort((a, b) => a - b)
    .map((n) => {
      const texto = n >= TRAZOS_TOPE ? `${TRAZOS_TOPE}+` : String(n);
      return `<button type="button" class="btn-chip-filtro btn-chip-num" data-filtro="${etiquetaTrazos(n)}">${texto}</button>`;
    })
    .join("");

  return `
  <div class="grupo-filtro-chips grupo-filtro-desplegable">
    <details class="menu-filtro-desplegable">
      <summary><span class="etiqueta-filtro-chip">Radical:</span> <span class="seleccion-menu-filtro">elige uno o varios radicales</span></summary>
${htmlRad}
    </details>
  </div>
  <div class="grupo-filtro-chips grupo-filtro-desplegable">
    <details class="menu-filtro-desplegable">
      <summary><span class="etiqueta-filtro-chip">Trazos:</span> <span class="seleccion-menu-filtro">número total de trazos</span></summary>
      <div class="fila-menu-filtro">${htmlTrazos}</div>
    </details>
  </div>`;
}

// Caracteres con datos de trazo en HanziWriter (paquete hanzi-writer-data, el mismo que lee
// del CDN en el navegador). Sin datos, el practicador se queda en blanco: no se pone.
// Si el paquete no está instalado, se pone en todas las fichas como antes.
const trazosHanziWriter = (() => {
  try {
    const dir = path.join("node_modules", "hanzi-writer-data");
    const set = new Set(fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "package.json").map((f) => f.slice(0, -5)));
    console.log(`Datos de trazo de HanziWriter: ${set.size} caracteres`);
    return set;
  } catch (e) {
    console.log("::warning::No se encontró hanzi-writer-data: el practicador se pone en todas las fichas");
    return null;
  }
})();
const sinPracticador = [];

// Registros históricos y estándares nacionales, desde Unihan (si el deploy lo descargó en
// UNIHAN_DIR). Kangxi «1029.130» = página 1029, carácter 13; Hanyu Da Zidian «53211.080» =
// tomo 5, página 3211; Guangyun «314.27» = página 314; Dai Kan-Wa = número de entrada.
const registrosUnihan = (() => {
  const dir = process.env.UNIHAN_DIR;
  if (!dir) return null;
  try {
    const mapa = new Map();
    const campos = new Set(["kKangXi", "kHanYu", "kSBGY", "kMorohashi"]);
    for (const archivo of ["Unihan_DictionaryIndices.txt", "Unihan_IRGSources.txt"]) {
      for (const linea of fs.readFileSync(path.join(dir, archivo), "utf8").split("\n")) {
        if (!linea.startsWith("U+")) continue;
        const [cp, campo, v] = linea.split("\t");
        if (!v) continue;
        const irg = /^kIRG_(\w+)Source$/.exec(campo);
        if (!campos.has(campo) && !irg) continue;
        const c = String.fromCodePoint(parseInt(cp.slice(2), 16));
        if (!mapa.has(c)) mapa.set(c, { estandares: [] });
        if (irg) mapa.get(c).estandares.push(irg[1]);
        else mapa.get(c)[campo] = v.trim().split(" ")[0];
      }
    }
    console.log(`Registros históricos de Unihan: ${mapa.size} caracteres`);
    return mapa;
  } catch (e) {
    console.log(`::warning::No se pudieron leer los registros de Unihan: ${e.message}`);
    return null;
  }
})();
const NOMBRES_ESTANDAR = { G: "China", H: "Hong Kong", J: "Japón", K: "Corea del Sur", KP: "Corea del Norte", M: "Macao", T: "Taiwán", V: "Vietnam", U: "Unicode", UK: "Reino Unido", S: "SAT (budismo)" };
function lineasRegistros(c) {
  const r = registrosUnihan && registrosUnihan.get(c);
  if (!r) return [];
  const partes = [];
  const kx = /^(\d{4})\.(\d{2})(\d)$/.exec(r.kKangXi || "");
  if (kx) partes.push(`Kangxi (p. ${Number(kx[1])}${kx[3] === "1" ? ", posición virtual" : `, n.º ${Number(kx[2])}`})`);
  const hy = /^(\d)(\d{4})\.\d{3}$/.exec(r.kHanYu || "");
  if (hy) partes.push(`Hanyu Da Zidian (t. ${hy[1]}, p. ${Number(hy[2])})`);
  const gy = /^(\d{3})\.\d{2}$/.exec(r.kSBGY || "");
  if (gy) partes.push(`Guangyun (p. ${Number(gy[1])})`);
  const mh = /^(\d+)('*)/.exec(r.kMorohashi || "");
  if (mh) partes.push(`Dai Kan-Wa Jiten (n.º ${Number(mh[1])}${mh[2]})`);
  const lineas = [];
  if (partes.length) lineas.push(`**Registros históricos:** ${partes.join(" · ")}`);
  const est = [...new Set(r.estandares)].sort().map((e) => NOMBRES_ESTANDAR[e] || e);
  if (est.length) lineas.push(`**Estándares que lo incluyen:** ${est.join(", ")}`);
  return lineas;
}

// Contenedor semántico puro: el script global se encargará de HanziWriter
function seccionPracticadorKanji(caracter) {
  if (trazosHanziWriter && !trazosHanziWriter.has(caracter)) {
    sinPracticador.push(caracter);
    return "";
  }
  return `
## Práctica de trazo
<div class="kanji-quiz-container" data-kanji="${caracter}">
  <div class="kanji-writer-target"></div>
  <div class="kanji-quiz-botones">
    <button type="button" class="btn-quiz-start">Trazar</button>
    <button type="button" class="btn-quiz-animate">Ver orden</button>
    <button type="button" class="btn-quiz-reset">Limpiar</button>
  </div>
</div>
`;
}

const indiceImagenes = new Map();
async function cargarIndiceImagenes() {
  try {
    const headers = {
      "User-Agent": "kanji-garden-build",
      Accept: "application/vnd.github+json",
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }
    const res = await fetch(
      `https://api.github.com/repos/${ASSETS_REPO}/git/trees/main?recursive=1`,
      { headers }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    for (const item of data.tree || []) {
      if (item.type !== "blob") continue;
      const partes = item.path.split("/");
      if (partes[0] !== "images" || partes.length < 3) continue;
      const carpeta = partes[1];
      const archivo = partes[partes.length - 1];
      const m = archivo.match(/^(.+)\.(png|jpg|jpeg|webp|svg)$/i);
      if (!m) continue;
      const stem = m[1];
      let clave = null;
      const num = stem.match(/^(\d+)/);
      if (num) clave = num[1];
      else if (Array.from(stem).length === 1) clave = String(stem.codePointAt(0));
      if (!clave) continue;
      if (!indiceImagenes.has(clave)) indiceImagenes.set(clave, []);
      indiceImagenes.get(clave).push({ carpeta, archivo, ruta: item.path });
    }
  } catch (err) {
    console.warn("No se pudo cargar el índice de imágenes:", err.message);
  }
}

function seccionImagenes(caracter) {
  const lista = indiceImagenes.get(String(caracter.codePointAt(0)));
  if (!lista || lista.length === 0) return "";
  const porCarpeta = new Map();
  for (const it of lista) {
    if (!porCarpeta.has(it.carpeta)) porCarpeta.set(it.carpeta, []);
    porCarpeta.get(it.carpeta).push(it);
  }
  const carpetas = Array.from(porCarpeta.keys()).sort((a, b) => {
    const ia = ORDEN_IMG.indexOf(a);
    const ib = ORDEN_IMG.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
  });
  let md = "\n## Escritura\n";
  for (const carpeta of carpetas) {
    const etiqueta = ETIQUETAS_IMG[carpeta] || carpeta;
    const esOrigen = carpeta === "origin";
    const claseTipo = esOrigen ? "img-origen" : "img-estilo";
    const items = porCarpeta.get(carpeta).sort((a, b) => a.archivo.localeCompare(b.archivo));
    const imgs = items.map((it) => {
      const url = `${ASSETS_CDN}/${it.ruta.split("/").map(encodeURIComponent).join("/")}`;
      return `<img src="${url}" alt="${caracter} ${etiqueta}" class="${claseTipo}" loading="lazy" />`;
    });
    md += `\n### ${etiqueta}\n<div class="contenedor-imagenes ${esOrigen ? "contenedor-origen" : "contenedor-estilos"}">\n${imgs.join("\n")}\n</div>\n`;
  }
  return md;
}

function generarCatalogoPaginado({
  directorioDestino,
  rutaBase,
  tituloCatalogo,
  items,
  porPagina = 50,
  renderItemMarkdown,
  filtrosHtml = "",
  tipoGrid = "grid-catalogo-general",
}) {
  if (!fs.existsSync(directorioDestino)) {
    fs.mkdirSync(directorioDestino, { recursive: true });
  }
  const totalPaginas = Math.ceil(items.length / porPagina) || 1;

  // Catálogo con filtros: se exporta el universo completo para que los chips filtren
  // todas las entradas y paginen los resultados, no solo las 50 de la página abierta.
  if (filtrosHtml) {
    const idCatalogo = rutaBase.replace(/^\/+|\/+$/g, "").replace(/\//g, "__");
    if (!fs.existsSync(CATALOGOS_DIR)) fs.mkdirSync(CATALOGOS_DIR, { recursive: true });
    const datos = {
      porPagina,
      items: items.map((it) => {
        const html = renderItemMarkdown(it);
        const tags = (html.match(/data-tags="([^"]*)"/) || [])[1] || "";
        return [tags, html];
      }),
    };
    escribirSiCambio(path.join(CATALOGOS_DIR, `${idCatalogo}.json`), JSON.stringify(datos));
    filtrosHtml = filtrosHtml.replace(
      '<div class="contenedor-filtros-catalogo">',
      `<div class="contenedor-filtros-catalogo" data-catalogo="${idCatalogo}" data-por-pagina="${porPagina}">`
    );
  }

  for (let i = 0; i < totalPaginas; i++) {
    const numPagina = i + 1;
    const inicio = i * porPagina;
    const lote = items.slice(inicio, inicio + porPagina);
    const navBar = renderBarraPaginacion(numPagina, totalPaginas, rutaBase);

    const itemsMarkdown = lote.map((it) => renderItemMarkdown(it)).join("\n");

    // Wikilinks CON carpeta (sin "/" inicial, igual que los enlaces a componentes de las
    // fichas). Sin carpeta, Quartz ("shortest") no puede resolver nombres que existen en
    // varias carpetas (日 está en kanji/, componentes/ y vocab/) y el nodo desaparece del grafo.
    const enlacesOcultosGrafo = lote
      .map((it) => {
        if (it.enlaceGrafo) return it.enlaceGrafo;
        const id = it.kanji || it.comp || it.palabra;
        const sub = it.kanji ? "kanji" : it.comp ? "componentes" : "vocab";
        return `[[${sub}/${nombreSeguro(id)}|${id}]]`;
      })
      .join(" ");

    const contenidoIndice = `---
title: "${tituloCatalogo} (Pág. ${numPagina})"
showTitle: false
showDate: false
showReadingTime: false
showToc: false
enableFolderListing: false
---
# ${tituloCatalogo}
<p class="resumen-catalogo">Mostrando <strong>${lote.length}</strong> de <strong>${items.length}</strong> entradas registradas.</p>
${filtrosHtml}
${navBar}

<div class="${tipoGrid}">
${itemsMarkdown}
</div>

${navBar}

<div class="seccion-oculta-grafo">
${enlacesOcultosGrafo}
</div>
`;
    const nombreArchivo = numPagina === 1 ? "index.md" : `pagina-${numPagina}.md`;
    escribirSiCambio(path.join(directorioDestino, nombreArchivo), contenidoIndice);
  }
}

async function main() {
  await cargarIndiceImagenes();

  // 1. Kanjis
  console.log("Descargando y procesando kanjis...");
  const kanjiRecords = await leerTabla("kanji");
  // Relaciones entre caracteres (tabla opcional: si no existe o falla, la ficha sale sin la sección).
  let relacionesRecords = [];
  try {
    relacionesRecords = await leerSupabase("relaciones");
    console.log(`  relaciones: ${relacionesRecords.length} filas desde Supabase`);
  } catch (err) {
    console.warn("  relaciones: no se pudieron leer, se omite la sección:", err.message.slice(0, 120));
  }

  const mapaSignificados = new Map();
  kanjiRecords.forEach((row) => {
    const k = getValor(row, ["Kanji", "Character"]);
    const s = getValor(row, ["Significado", "Meaning"]);
    if (k && s) mapaSignificados.set(k, s);
  });

  const componentesGlobales = new Set();
  const listaKanjisCatalogo = [];
  // Radicales de Kangxi presentes (num -> { glifos: Map(glifo -> veces), total }) y trazos vistos,
  // para construir los menús de búsqueda del catálogo.
  const radicalesVistos = new Map();
  const trazosVistos = new Set();
  const bloquesVistos = new Map();
  const conteoBloques = new Map(); // nombre completo del bloque -> nº de kanji
  const BLOQUES_RAROS = new Set(["c", "d", "e", "f", "g", "h", "i", "j"]);
  const kanjiBloquesRaros = new Map(); // bloque -> ["𲎯 U+323AF", …]
  const colecciones = {
    joyo: [],
    jinmeiyo: [],
    kyuujitai: [],
    hyougaiji: [],
    "jlpt-n5": [],
    "jlpt-n4": [],
    "jlpt-n3": [],
    "jlpt-n2": [],
    "jlpt-n1": [],
  };

  // Kanji con ficha propia: el texto de «Origen del glifo» enlaza a ellos.
  const kanjiConFicha = new Set(kanjiRecords.map((r) => getValor(r, ["Kanji", "Character"])).filter(Boolean));
  // «Caracteres relacionados»: agrupados por tipo. Los derivados solo si tienen ficha (son
  // muchísimos); los demás enlazan a su ficha o a Wiktionary.
  const TIPOS_RELACION = [
    ["tradicional", "Forma tradicional"],
    ["simplificado", "Forma simplificada"],
    ["variante semántica", "Variantes semánticas"],
    ["variante semántica parcial", "Variantes semánticas parciales"],
    ["variante de forma", "Variantes de forma"],
    ["forma alternativa", "Formas alternativas"],
    ["relacionado", "Relacionados"],
    ["derivado", "Derivados con ficha"],
  ];
  const relacionesDe = new Map();
  for (const r of relacionesRecords) {
    const k = String(r.kanji || "").trim(), b = String(r.relacionado || "").trim();
    if (!k || !b || k === b) continue;
    if (!relacionesDe.has(k)) relacionesDe.set(k, new Map());
    const porTipo = relacionesDe.get(k);
    if (!porTipo.has(r.tipo)) porTipo.set(r.tipo, new Set());
    porTipo.get(r.tipo).add(b);
  }
  const enlaceRelacion = (c) =>
    kanjiConFicha.has(c) ? `[[kanji/${nombreSeguro(c)}|${c}]]` : `[${c}](https://en.wiktionary.org/wiki/${encodeURIComponent(c)})`;
  const seccionRelacionados = (kanji) => {
    const porTipo = relacionesDe.get(kanji);
    if (!porTipo) return "";
    const lineas = TIPOS_RELACION.map(([tipo, titulo]) => {
      let lista = Array.from(porTipo.get(tipo) || []);
      if (tipo === "derivado") lista = lista.filter((c) => kanjiConFicha.has(c));
      return lista.length ? `**${titulo}:** ${lista.map(enlaceRelacion).join(" ")}` : "";
    }).filter(Boolean);
    if (!lineas.length) return "";
    return `\n## Caracteres relacionados\n\n${lineas.join("\n\n")}\n\n<p class="fuente-glifo">Fuentes: Unicode Unihan y Wiktionary (CC BY-SA 4.0).</p>\n`;
  };

  // Enlace a la ficha de un kanji. Si no tiene ficha, enlaza a Wiktionary (así no aparece
  // un nodo fantasma en el graph) y lo apunta para el informe del final del build.
  const kanjiSinFicha = new Map();
  // Fichas sin significado: existen pero aún están por hacer. Se listan igual en el informe.
  const kanjiPorHacer = new Set(
    kanjiRecords
      .filter((r) => !getValor(r, ["Significado", "Meaning"]))
      .map((r) => getValor(r, ["Kanji", "Character"]))
      .filter(Boolean)
  );
  const enlacesAPorHacer = new Map();
  const apuntarPorHacer = (c, desde) => {
    if (!kanjiPorHacer.has(c) || significadoHeredado.has(c)) return;
    if (!enlacesAPorHacer.has(c)) enlacesAPorHacer.set(c, new Set());
    enlacesAPorHacer.get(c).add(desde);
  };
  // Formas de radical sin ficha propia: enlazan a la ficha de su forma completa (la primera
  // que exista). Los radicales Kangxi (⼚, ⾷…) y los ideogramas de compatibilidad se
  // resuelven con NFKC; los del suplemento de radicales y los componentes simplificados
  // (讠, 钅) no tienen descomposición, así que van en esta tabla.
  const FORMAS_RADICAL = {
    "⺅": ["亻", "人"], "⺈": ["𠂊", "刀"], "⺕": ["彐", "彑"], "⺘": ["扌", "手"],
    "⺜": ["日"], "⺩": ["王", "玉"], "⺮": ["𥫗", "竹"], "⺾": ["艹", "艸"], "⺿": ["艹", "艸"],
    "⻀": ["艹", "艸"], "⻂": ["衤", "衣"], "⻏": ["阝", "邑"], "⻖": ["阝", "阜"], "⺡": ["氵", "水"],
    "⺖": ["忄", "心"], "⺨": ["犭", "犬"], "⺪": ["疋"], "⺫": ["罒", "目"], "⺲": ["罒", "网"],
    "⺶": ["⺶", "羊"], "⻊": ["⻊", "足"], "⻗": ["雨"], "⻞": ["食"], "⻟": ["食"], "⻠": ["飠", "食"],
    "⺙": ["攵", "攴"], "⺝": ["月"], "⺼": ["月", "肉"], "⻌": ["辶", "辵"], "⻍": ["辶", "辵"], "⻎": ["辶", "辵"],
    "讠": ["訁", "言"], "钅": ["釒", "金"], "饣": ["飠", "食"], "纟": ["糹", "糸"], "门": ["門"],
  };
  const formaCompleta = (c) => {
    const candidatos = [...(FORMAS_RADICAL[c] || [])];
    const nfkc = c.normalize("NFKC");
    if (nfkc !== c) candidatos.push(nfkc);
    return candidatos.find((x) => x !== c && kanjiConFicha.has(x)) || null;
  };
  const enlaceKanji = (c, desde) => {
    if (kanjiConFicha.has(c)) {
      apuntarPorHacer(c, desde);
      return `[[kanji/${nombreSeguro(c)}|${c}]]`;
    }
    const completa = formaCompleta(c);
    if (completa) return `[[kanji/${nombreSeguro(completa)}|${c}]]`;
    if (!kanjiSinFicha.has(c)) kanjiSinFicha.set(c, new Set());
    kanjiSinFicha.get(c).add(desde);
    return `[${c}](https://en.wiktionary.org/wiki/${encodeURIComponent(c)})`;
  };
  const formatearGlifo = (texto, propio) =>
    texto
      .split("\n")
      .map((linea) => {
        const lista = /^- /.test(linea);
        const cuerpo = (lista ? linea.slice(2) : linea)
          .replace(/([\\`*_\[\]<>|~#=$])/g, "\\$1")
          .replace(/\p{Script=Han}/gu, (c) => (c === propio ? c : enlaceKanji(c, `${propio} (origen del glifo)`)));
        return (lista ? "- " : "") + cuerpo;
      })
      .join("\n");

  // Un kyūjitai sin «Origen del glifo» lo hereda de su forma nueva: la fila del kanji nuevo
  // apunta a él en «Kyujitai (Kanji Antiguo)» (p. ej. 胤 → 𦙍).
  const formaNuevaDe = new Map();
  kanjiRecords.forEach((r) => {
    const nuevo = getValor(r, ["Kanji", "Character"]);
    const glifo = getValor(r, ["Glyph origin (Wikt)"]);
    if (!nuevo || !glifo) return;
    extraerKanjis(getValor(r, ["Kyujitai (Kanji Antiguo)", "Kyujitai"])).forEach((antiguo) => {
      if (antiguo !== nuevo && !formaNuevaDe.has(antiguo)) formaNuevaDe.set(antiguo, { kanji: nuevo, glifo });
    });
  });

  // Significado heredado: una ficha sin significado toma el del kanji del que es kyūjitai
  // (otra fila lo pone en «Kyujitai (Kanji Antiguo)») o variante (columna «Variante de»).
  const nuevoDeAntiguo = new Map();
  kanjiRecords.forEach((r) => {
    const nuevo = getValor(r, ["Kanji", "Character"]);
    if (!nuevo) return;
    extraerKanjis(getValor(r, ["Kyujitai (Kanji Antiguo)", "Kyujitai"])).forEach((a) => {
      if (a !== nuevo && !nuevoDeAntiguo.has(a)) nuevoDeAntiguo.set(a, nuevo);
    });
  });
  const significadoHeredado = new Map();
  kanjiRecords.forEach((r) => {
    const k = getValor(r, ["Kanji", "Character"]);
    if (!k || mapaSignificados.has(k)) return;
    const varianteDe = getValor(r, ["Variante de"]);
    if (/^[—–-]$/.test(varianteDe)) return; // «—» en «Variante de»: no heredar nada
    const candidatos = [
      ...extraerKanjis(varianteDe).map((c) => ({ de: c, tipo: "variante" })),
      ...(nuevoDeAntiguo.has(k) ? [{ de: nuevoDeAntiguo.get(k), tipo: "kyūjitai" }] : []),
    ];
    const elegido = candidatos.find((c) => c.de !== k && mapaSignificados.has(c.de));
    if (elegido) significadoHeredado.set(k, elegido);
  });
  significadoHeredado.forEach((h, k) => mapaSignificados.set(k, mapaSignificados.get(h.de)));

  kanjiRecords.forEach((row) => {
    const kanji = getValor(row, ["Kanji", "Character"]);
    if (!kanji) return;

    const onyomi = getValor(row, ["Onyomi", "On'yomi", "音読み"]);
    const kunyomi = getValor(row, ["Kunyomi", "Kun'yomi", "訓読み"]);
    const infoUnicode = bloqueUnicode(kanji);
    const herenciaSignificado = significadoHeredado.get(kanji) || null;
    const significado = getValor(row, ["Significado", "Meaning"]) || (herenciaSignificado ? mapaSignificados.get(kanji) : "");
    const notaSignificado = herenciaSignificado
      ? `\n\n*Significado heredado de [[kanji/${nombreSeguro(herenciaSignificado.de)}|${herenciaSignificado.de}]] (${herenciaSignificado.tipo}).*`
      : "";
    const componentesRaw = getValor(row, ["Componentes Reales (Completos)", "Componentes Reales", "Componentes"]);
    const kyujitaiAntiguo = getValor(row, ["Kyujitai (Kanji Antiguo)", "Kyujitai"]);
    const etimologiaRaw = getValor(row, ["Etimología", "Etimologia", "Etymology"]);
    const etimologia = limpiarEtimologiaWiktionary(etimologiaRaw);
    const esKyujitai = esVerdadero(getValor(row, ["Kyūjitai (旧字体)", "Kyujitai (旧字体)", "Kyujitai"]));
    // Sin origen del glifo propio, un kyūjitai lo hereda de su forma nueva.
    const glifoPropio = getValor(row, ["Glyph origin (Wikt)"]);
    const formaNueva = glifoPropio ? null : formaNuevaDe.get(kanji) || null;
    const glifoWikt = formaNueva ? formaNueva.glifo : glifoPropio;
    const notaHerencia = formaNueva
      ? `*Origen del glifo heredado de [[kanji/${nombreSeguro(formaNueva.kanji)}|${formaNueva.kanji}]].*\n\n`
      : "";
    const esHyougaiji = esVerdadero(getValor(row, ["Hyōgaiji (表外字)", "Hyougaiji (表外字)", "Hyogaiji", "Hyougaiji"]));
    const esJoyo = esVerdadero(getValor(row, ["Jōyō Kanji (常用漢字)", "Joyo Kanji (常用漢字)", "Joyo", "Jōyō"]));
    const esJinmeiyo = esVerdadero(getValor(row, ["Jinmeiyō Kanji (人名用漢字)", "Jinmeiyo Kanji (人名用漢字)", "Jinmeiyo", "Jinmeiyō"]));
    const jlptKanji = getValor(row, ["JLPT"]);
    const radicalGlifo = getValor(row, ["Radical (Wikt)", "Radical"]);
    const numRadical = parseInt(getValor(row, ["Nº radical (Wikt)", "N° radical (Wikt)", "Nº radical", "Numero radical"]), 10);
    const trazosTotales = numeroTrazos(getValor(row, ["Trazos totales (Wikt)", "Trazos totales", "Trazos"]));
    const trazosExtra = getValor(row, ["Trazos extra (Wikt)", "Trazos extra"]);
    const composicionGlifo = getValor(row, ["Composición glifo (Wikt)", "Composicion glifo (Wikt)", "Composición glifo"])
      .replace(/—\s*psc\s*$/i, "— compuesto fonosemántico");
    const tieneRadical = numRadical >= 1 && numRadical <= 214;

    const tags = ["kanji"];
    if (esJoyo) tags.push("joyo");
    if (esJinmeiyo) tags.push("jinmeiyo");
    if (esHyougaiji) tags.push("hyougaiji");
    if (esKyujitai) tags.push("kyuujitai");
    const tagJlpt = etiquetaJlpt(jlptKanji);
    if (tagJlpt) tags.push(tagJlpt);

    // Radical y trazos solo se usan para filtrar el catálogo: no van al frontmatter para que
    // Quartz no genere cientos de páginas de etiqueta (rad-75, trazos-12...).
    const tagsFiltro = [...tags];
    tagsFiltro.push(`bloque-${infoUnicode.slug}`);
    bloquesVistos.set(infoUnicode.slug, infoUnicode);
    conteoBloques.set(infoUnicode.bloque, (conteoBloques.get(infoUnicode.bloque) || 0) + 1);
    if (BLOQUES_RAROS.has(infoUnicode.slug)) {
      if (!kanjiBloquesRaros.has(infoUnicode.bloque)) kanjiBloquesRaros.set(infoUnicode.bloque, []);
      kanjiBloquesRaros.get(infoUnicode.bloque).push(`${kanji} ${infoUnicode.codigo}`);
    }
    if (tieneRadical) {
      tagsFiltro.push(`rad-${numRadical}`);
      if (!radicalesVistos.has(numRadical)) radicalesVistos.set(numRadical, { glifos: new Map(), total: 0 });
      const r = radicalesVistos.get(numRadical);
      r.total++;
      if (radicalGlifo) r.glifos.set(radicalGlifo, (r.glifos.get(radicalGlifo) || 0) + 1);
    }
    if (trazosTotales) {
      tagsFiltro.push(etiquetaTrazos(trazosTotales));
      trazosVistos.add(Math.min(trazosTotales, TRAZOS_TOPE));
    }

    const itemData = {
      kanji,
      significado,
      onyomi,
      kunyomi,
      tags: tagsFiltro.join(" "),
    };

    listaKanjisCatalogo.push(itemData);
    if (esJoyo) colecciones.joyo.push(itemData);
    if (esJinmeiyo) colecciones.jinmeiyo.push(itemData);
    if (esKyujitai) colecciones.kyuujitai.push(itemData);
    if (esHyougaiji) colecciones.hyougaiji.push(itemData);
    if (tagJlpt && colecciones[tagJlpt]) colecciones[tagJlpt].push(itemData);

    const listaClasificacion = [];
    if (esJoyo) listaClasificacion.push("Jōyō (常用漢字)");
    if (esJinmeiyo) listaClasificacion.push("Jinmeiyō (人名用漢字)");
    if (esHyougaiji) listaClasificacion.push("Hyōgaiji (表外字)");
    if (esKyujitai) listaClasificacion.push("Kyūjitai (旧字体)");
    const textoClasificacion = listaClasificacion.length > 0 ? listaClasificacion.join(" · ") : "Sin clasificar";

    const comps = filtrarComponentesValidos(componentesRaw);
    comps.forEach((c) => componentesGlobales.add(c));
    datosAnalizador.k[kanji] = [significadoBreve(significado), onyomi, kunyomi, comps.filter((c) => c !== kanji), jlptKanji || ""];
    const compsLinks = comps.length > 0
      ? comps.map((c) => `[[componentes/${nombreSeguro(c)}|${c}]]`).join(", ")
      : "Ninguno";

    // El campo puede traer varias formas, a veces con el propio kanji (千韆): cada una va aparte.
    const formasAntiguas = extraerKanjis(kyujitaiAntiguo).filter((c) => c !== kanji);
    const kyujitaiLink = formasAntiguas.length
      ? formasAntiguas.map((c) => enlaceKanji(c, `${kanji} (kyūjitai)`)).join(", ")
      : "—";

    const md = `---
title: "${yamlStr(kanji)}"
tipo: kanji
onyomi: "${yamlStr(onyomi)}"
kunyomi: "${yamlStr(kunyomi)}"
jlpt: "${yamlStr(jlptKanji || SIN_JLPT)}"
tags:
${tags.map((t) => `  - ${t}`).join("\n")}
---
# ${kanji}
> **${significado || "—"}**${notaSignificado}

${[
  `**Clasificación:** ${textoClasificacion}`,
  jlptKanji && jlptKanji !== SIN_JLPT ? `**JLPT:** ${jlptKanji}` : "",
  `**On:** ${onyomi || "—"}`,
  `**Kun:** ${kunyomi || "—"}`,
  `**Kyūjitai:** ${kyujitaiLink}`,
  `**Componentes:** ${compsLinks}`,
  `**Nº radical:** ${tieneRadical ? `${numRadical}${radicalGlifo ? ` (${radicalGlifo})` : ""}${trazosExtra && trazosExtra !== "0" ? ` + ${trazosExtra} trazo${trazosExtra === "1" ? "" : "s"}` : ""}` : "—"}`,
  `**Trazos totales:** ${trazosTotales || "—"}`,
  `**Unicode:** ${infoUnicode.codigo}`,
  `**Bloque Unicode:** ${infoUnicode.bloque}${infoUnicode.plano ? ` · ${infoUnicode.plano}` : ""}`,
  `**Composición del glifo:** ${composicionGlifo || "—"}`,
  ...lineasRegistros(kanji),
].filter(Boolean).join("\n\n")}
${seccionRelacionados(kanji)}
---

## Etimología
${glifoWikt ? `### Origen del glifo

${formatearGlifo(glifoWikt, kanji)}

${notaHerencia}<p class="fuente-glifo">Fuente: Wiktionary, «Glyph origin» (CC BY-SA 4.0).</p>

### Etimología

` : ""}${etimologia}

${lineaFuentes(row)}
${seccionPracticadorKanji(kanji)}
${seccionImagenes(kanji)}`;

    escribirSiCambio(path.join(CONTENT_DIR, "kanji", `${nombreSeguro(kanji)}.md`), md);
  });

  // Glifo representativo de cada radical: el más frecuente en la hoja (麥 frente a 麦, etc.).
  const menuRadicales = new Map();
  for (const [num, r] of radicalesVistos) {
    const glifo = Array.from(r.glifos.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || String(num);
    const significado = (mapaSignificados.get(glifo) || "").split(",")[0].trim();
    menuRadicales.set(num, { glifo, significado, total: r.total });
  }

  // Catálogo Kanji
  generarCatalogoPaginado({
    directorioDestino: path.join(CONTENT_DIR, "kanji"),
    rutaBase: "/kanji",
    tituloCatalogo: "Catálogo de Kanjis",
    items: listaKanjisCatalogo,
    tipoGrid: "grid-catalogo-kanjis",
    renderItemMarkdown: (it) =>
      `<a href="/kanji/${nombreSeguro(it.kanji)}" class="card-catalogo-item" data-tags="${it.tags}"><div class="glifo-item-kanji">${it.kanji}</div></a>`,
    filtrosHtml: renderFiltrosCatalogo(true, [{
      etiqueta: "Bloque Unicode",
      opciones: ORDEN_BLOQUES.filter((b) => bloquesVistos.has(b)).map((b) => ({ filtro: `bloque-${b}`, texto: bloquesVistos.get(b).corto })),
    }]).replace(
      /\n<\/div>\n$/,
      renderMenusRadicalTrazos(menuRadicales, trazosVistos) + "\n</div>\n"
    ),
  });

  // 2. Componentes / Radicales
  console.log("Procesando componentes...");
  const catalogoComponentes = Array.from(componentesGlobales).map((comp) => {
    const significadoComp = mapaSignificados.get(comp) || "Componente estructural / radical";
    const md = `---
title: "${yamlStr(comp)}"
tipo: componente
tags:
  - radical
---
# Componente: ${comp}
> **${significadoComp}**

Revisa los backlinks o el gráfico para ver los kanjis que contienen este componente.
${seccionImagenes(comp)}`;
    escribirSiCambio(path.join(CONTENT_DIR, "componentes", `${nombreSeguro(comp)}.md`), md);
    if (mapaSignificados.has(comp)) datosAnalizador.c[comp] = significadoBreve(mapaSignificados.get(comp));
    return { comp, significado: significadoComp };
  });

  generarCatalogoPaginado({
    directorioDestino: path.join(CONTENT_DIR, "componentes"),
    rutaBase: "/componentes",
    tituloCatalogo: "Catálogo de Radicales y Componentes",
    items: catalogoComponentes,
    tipoGrid: "grid-catalogo-kanjis",
    renderItemMarkdown: (it) =>
      `<a href="/componentes/${nombreSeguro(it.comp)}" class="card-catalogo-item"><div class="glifo-item-kanji">${it.comp}</div></a>`,
  });

  // 3. Vocabulario
  console.log("Descargando y procesando vocabulario...");
  const vocabRecords = await leerTabla("vocabulario");

  const listaVocabCatalogo = [];
  // Texto de búsqueda por página de vocabulario: el workflow lo pone como "content"
  // en contentIndex.json para que el buscador encuentre las palabras por su
  // traducción (ES/EN) y su lectura, no solo por el título en japonés.
  const busquedaVocab = {};
  vocabRecords.forEach((row) => {
    const palabra = getValor(row, ["日本語", "Palabra", "Vocabulario"]);
    if (!palabra) return;

    const kana = getValor(row, ["かな", "Kana"]);
    const en = getValor(row, ["English", "Inglés", "Ingles"]);
    const es = getValor(row, ["Español", "Espanol"]);
    const tradChinese = getValor(row, ["Traditional Chinese", "繁體中文"]);
    const simpChinese = getValor(row, ["Simplified Chinese", "简体中文"]);
    const pinyin = getValor(row, ["Pinyin"]);
    const fr = getValor(row, ["Français", "Francais", "French"]);
    const de = getValor(row, ["Deutsche", "Deutsch", "German"]);
    const jlpt = getValor(row, ["JLPT"]) || SIN_JLPT;
    const jlptTag = etiquetaJlpt(jlpt);

    const tagsVocab = ["vocabulario"];
    if (jlptTag) tagsVocab.push(jlptTag);

    const itemVocab = {
      palabra,
      kana,
      es,
      en,
      fr,
      de,
      tradChinese,
      simpChinese,
      pinyin,
      jlpt,
      tags: tagsVocab.join(" "),
    };
    listaVocabCatalogo.push(itemVocab);
    if (!datosAnalizador.v[palabra]) datosAnalizador.v[palabra] = [kana, significadoBreve(es || en)];

    const kanjis = extraerKanjis(palabra);
    const kanjiLinks = kanjis.length > 0
      ? kanjis.map((k) => enlaceKanji(k, `${palabra} (vocabulario)`)).join(", ")
      : "Kana puro";

    const lineasTraducciones = [
      es ? `> **ES:** ${es}` : null,
      en ? `> **EN:** ${en}` : null,
      fr ? `> **FR:** ${fr}` : null,
      de ? `> **DE:** ${de}` : null,
      tradChinese ? `> **繁體:** ${tradChinese}` : null,
      simpChinese ? `> **简体:** ${simpChinese}` : null,
      pinyin ? `> **Pinyin:** ${pinyin}` : null,
    ].filter(Boolean);

    const bloqueTraducciones = lineasTraducciones.length > 0 ? lineasTraducciones.join("  \n") : "> —";
    const encabezadoTitulo = kana ? `# ${palabra} (${kana})` : `# ${palabra}`;

    const md = `---
title: "${yamlStr(palabra)}"
kana: "${yamlStr(kana)}"
jlpt: "${yamlStr(jlpt)}"
tipo: vocabulario
tags:
  - vocabulario${jlptTag ? `\n  - ${jlptTag}` : ""}
---
${encabezadoTitulo}
${bloqueTraducciones}

**Kanjis:** ${kanjiLinks}
**JLPT:** ${jlpt}
${lineaFuentes(row)}`;
    escribirSiCambio(path.join(CONTENT_DIR, "vocab", `${nombreSeguro(palabra)}.md`), md);
    busquedaVocab[`vocab/${nombreSeguro(palabra)}.md`] = textoBusqueda([kana, es, en]);
  });
  fs.writeFileSync(BUSQUEDA_VOCAB, JSON.stringify(busquedaVocab));
  console.log(`Texto de búsqueda para ${Object.keys(busquedaVocab).length} palabras en ${BUSQUEDA_VOCAB}`);

  generarCatalogoPaginado({
    directorioDestino: path.join(CONTENT_DIR, "vocab"),
    rutaBase: "/vocab",
    tituloCatalogo: "Catálogo de Vocabulario",
    items: listaVocabCatalogo,
    tipoGrid: "grid-catalogo-vocab",
    renderItemMarkdown: (it) => {
      const partesIdiomas = [
        it.en ? `EN: ${it.en}` : null,
        it.fr ? `FR: ${it.fr}` : null,
        it.de ? `DE: ${it.de}` : null,
        it.tradChinese ? `繁: ${it.tradChinese}` : null,
        it.simpChinese ? `简: ${it.simpChinese}` : null,
        it.pinyin ? `Pin: ${it.pinyin}` : null,
      ].filter(Boolean);
      const glosa = partesIdiomas.length > 0
        ? `<div class="glosa-multilingue">${partesIdiomas.join(" · ")}</div>`
        : "";
      return `<a href="/vocab/${nombreSeguro(it.palabra)}" class="card-catalogo-vocab" data-tags="${it.tags}"><div class="cabecera-card-vocab"><span class="palabra-card-vocab">${it.palabra}</span><span class="kana-card-vocab">${it.kana || ""}</span></div><div class="traduccion-es-card">${it.es || it.en || "—"}</div>${glosa}</a>`;
    },
    filtrosHtml: renderFiltrosCatalogo(false),
  });

  // 4. Gramática
  // Un fallo en la hoja de gramática no debe tumbar el resto del jardín.
  console.log("Descargando y procesando gramática...");
  const listaGramaticaCatalogo = [];
  const coleccionesGramatica = {
    "jlpt-n5": [],
    "jlpt-n4": [],
    "jlpt-n3": [],
    "jlpt-n2": [],
    "jlpt-n1": [],
  };
  const tiposGramaticaVistos = new Map();
  try {
    const gramRecords = await leerTabla("gramatica");

    const kanjisExistentes = new Set(listaKanjisCatalogo.map((it) => it.kanji));
    const vocabExistente = new Set(listaVocabCatalogo.map((it) => it.palabra));
    const slugsUsados = new Map();

    gramRecords.forEach((row) => {
      const puntoRaw = getValor(row, ["Grammar point", "Gramática", "Gramatica", "Punto gramatical"]);
      const lectura = getValor(row, ["Reading", "Lectura", "かな", "Kana"]);
      const jlpt = getValor(row, ["JLPT Level", "JLPT", "Nivel"]) || SIN_JLPT;
      const tipoEn = getValor(row, ["Type", "Tipo"]);
      const significado = limpiarTextoGramatica(getValor(row, ["Meaning", "Significado"]));
      const explicacion = limpiarTextoGramatica(getValor(row, ["Explanation", "Explicación", "Explicacion"]));
      const ejemplosRaw = limpiarTextoGramatica(getValor(row, ["Examples", "Ejemplos"]));
      if (!puntoRaw && !significado) return;

      // La hoja trae restos de scraping: "ことだし()", "とあって...(", "風に~", o solo "()".
      const punto = puntoRaw
        .replace(/[（(][\s\-]*[)）]/g, "")
        .replace(/[\s.…~〜'（(]+$/u, "")
        .replace(/^[\s~〜]+/u, "")
        .trim();
      // Coma que no esté dentro de un paréntesis: "The 'one' that... (Indefinite pronoun, Adjective…)".
      const significadoCorto = significado.split(/,(?![^(]*\))/)[0].trim();
      const nombreVisible = punto || `「${significadoCorto}」`;
      // La columna Reading a veces contiene una categoría ("Adjective", "Verb[て]") en lugar de kana.
      const lecturaEsKana = /[぀-ヿ]/u.test(lectura) && !/[A-Za-z]/.test(lectura) && lectura !== punto;

      let base = punto
        ? nombreSeguro(punto.replace(/[\[\]()（）]/g, ""))
        : `punto-${slugSimple(significadoCorto).slice(0, 40)}`;
      // No pisar los índices del catálogo (index.md, pagina-N.md).
      if (!base || base === "index" || /^pagina-\d+$/.test(base)) base = `punto-${base || "gramatical"}`;
      const n = (slugsUsados.get(base) || 0) + 1;
      slugsUsados.set(base, n);
      const slug = n === 1 ? base : `${base}-${n}`;

      const jlptTag = etiquetaJlpt(jlpt);
      const tipoTag = tipoEn ? `gtipo-${slugSimple(tipoEn)}` : "";
      if (tipoEn && !tiposGramaticaVistos.has(tipoTag)) tiposGramaticaVistos.set(tipoTag, tipoEn);
      const tipoEs = TIPOS_GRAMATICA_ES[tipoEn] || tipoEn;

      const tags = ["gramatica"];
      if (jlptTag) tags.push(jlptTag);
      if (tipoTag) tags.push(tipoTag);

      const aliasSeguro = (s) => String(s).replace(/[\[\]|]/g, "");
      const item = {
        slug,
        nombre: nombreVisible,
        lectura: lecturaEsKana ? lectura : "",
        significado,
        jlpt,
        tipoEs,
        tags: tags.join(" "),
        enlaceGrafo: `[[gramatica/${slug}|${aliasSeguro(nombreVisible)}]]`,
      };
      listaGramaticaCatalogo.push(item);
      datosAnalizador.g.push([slug, nombreVisible, item.lectura, significadoBreve(significado), jlpt === SIN_JLPT ? "" : jlpt]);
      if (jlptTag && coleccionesGramatica[jlptTag]) coleccionesGramatica[jlptTag].push(item);

      // Conexiones con el resto del jardín (solo a páginas que existen, para no crear nodos fantasma).
      const kanjis = extraerKanjis(punto).filter((k) => kanjisExistentes.has(k));
      const kanjiLinks = kanjis.length > 0
        ? kanjis.map((k) => `[[kanji/${nombreSeguro(k)}|${k}]]`).join(", ")
        : "—";
      const vocabRelacionado = [punto, lecturaEsKana ? lectura : ""]
        .flatMap((s) => s.split(/[・／/]/))
        .map((s) => s.trim())
        .filter((s) => s && vocabExistente.has(s));
      const vocabLinks = Array.from(new Set(vocabRelacionado))
        .map((v) => `[[vocab/${nombreSeguro(v)}|${aliasSeguro(v)}]]`)
        .join(", ");

      // Ejemplos: bloques separados por línea en blanco; 1.ª línea japonés, resto traducción.
      const ejemplos = ejemplosRaw
        .split(/\n\s*\n/)
        .map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean))
        .filter((lineas) => lineas.length > 0)
        .map((lineas) => {
          const ja = escaparHtml(lineas[0]);
          const tr = escaparHtml(lineas.slice(1).join(" "));
          return `<div class="ejemplo-gramatica"><div class="ejemplo-ja" lang="ja">${ja}</div>${tr ? `<div class="ejemplo-tr">${tr}</div>` : ""}</div>`;
        });

      const encabezado = item.lectura ? `# ${escaparMd(nombreVisible)} (${escaparMd(item.lectura)})` : `# ${escaparMd(nombreVisible)}`;
      const md = `---
title: "${yamlStr(nombreVisible)}"
tipo: gramatica
lectura: "${yamlStr(item.lectura)}"
jlpt: "${yamlStr(jlpt)}"
categoria: "${yamlStr(tipoEs)}"
tags:
${tags.map((t) => `  - ${t}`).join("\n")}
---
${encabezado}
> **${escaparMd(significado) || "—"}**

${[
  jlpt !== SIN_JLPT ? `**JLPT:** [[colecciones/gramatica-${jlptTag.replace(/^jlpt-/, "")}/|${jlpt}]]` : "",
  `**Tipo:** ${escaparMd(tipoEs || "—")}${tipoEs && tipoEs !== tipoEn ? ` (${escaparMd(tipoEn)})` : ""}`,
  !lecturaEsKana && lectura && lectura !== punto ? `**Forma:** ${escaparMd(lectura)}` : "",
  `**Kanjis:** ${kanjiLinks}`,
  vocabLinks ? `**Vocabulario:** ${vocabLinks}` : "",
].filter(Boolean).join("  \n")}

---

## Explicación
${escaparMd(explicacion) || "Sin datos registrados."}
${ejemplos.length > 0 ? `
## Ejemplos
<div class="ejemplos-gramatica">
${ejemplos.join("\n")}
</div>
` : ""}${lineaFuentes(row)}`;
      escribirSiCambio(path.join(CONTENT_DIR, "gramatica", `${slug}.md`), md);
    });
  } catch (err) {
    console.warn("No se pudo generar la sección de gramática:", err.message);
  }

  const renderCardGramatica = (it) =>
    `<a href="/gramatica/${it.slug}" class="card-catalogo-gramatica" data-tags="${escaparHtml(it.tags)}"><div class="cabecera-card-vocab"><span class="punto-card-gramatica" lang="ja">${escaparHtml(it.nombre)}</span><span class="kana-card-vocab">${escaparHtml(it.lectura)}</span></div><div class="traduccion-es-card">${escaparHtml(it.significado || "—")}</div><div class="glosa-multilingue">${escaparHtml([it.jlpt !== SIN_JLPT ? it.jlpt : "", it.tipoEs].filter(Boolean).join(" · "))}</div></a>`;

  if (listaGramaticaCatalogo.length > 0) {
    const ordenNiveles = { "jlpt-n5": 0, "jlpt-n4": 1, "jlpt-n3": 2, "jlpt-n2": 3, "jlpt-n1": 4 };
    const nivelDe = (it) => {
      const t = it.tags.split(" ").find((x) => x.startsWith("jlpt-"));
      return t in ordenNiveles ? ordenNiveles[t] : 9;
    };
    // Orden pedagógico: N5 → N1, conservando el orden de la hoja dentro de cada nivel.
    const ordenada = listaGramaticaCatalogo
      .map((it, i) => ({ it, i }))
      .sort((a, b) => nivelDe(a.it) - nivelDe(b.it) || a.i - b.i)
      .map((x) => x.it);

    const chipsTipo = Array.from(tiposGramaticaVistos.entries())
      .map(([filtro, en]) => ({ filtro, texto: TIPOS_GRAMATICA_ES[en] || en }))
      .sort((a, b) => a.texto.localeCompare(b.texto, "es"));

    generarCatalogoPaginado({
      directorioDestino: path.join(CONTENT_DIR, "gramatica"),
      rutaBase: "/gramatica",
      tituloCatalogo: "Catálogo de Gramática",
      items: ordenada,
      tipoGrid: "grid-catalogo-vocab",
      renderItemMarkdown: renderCardGramatica,
      filtrosHtml: renderFiltrosCatalogo(false, [{ etiqueta: "Tipo", opciones: chipsTipo }]),
    });

    for (const [clave, listado] of Object.entries(coleccionesGramatica)) {
      if (listado.length === 0) continue;
      const nivel = clave.replace(/^jlpt-/, "");
      generarCatalogoPaginado({
        directorioDestino: path.join(CONTENT_DIR, "colecciones", `gramatica-${nivel}`),
        rutaBase: `/colecciones/gramatica-${nivel}`,
        tituloCatalogo: `Gramática JLPT ${nivel.toUpperCase()}`,
        items: listado,
        tipoGrid: "grid-catalogo-vocab",
        renderItemMarkdown: renderCardGramatica,
        filtrosHtml: renderFiltrosCatalogo(false, [{ etiqueta: "Tipo", opciones: chipsTipo }]).replace(
          /<div class="grupo-filtro-chips">\s*<span class="etiqueta-filtro-chip">JLPT:<\/span>[\s\S]*?<\/div>/,
          ""
        ),
      });
    }
  }

  // 5. Colecciones
  console.log("Generando catálogos paginados para colecciones y taxonomías...");
  const titulosColecciones = {
    joyo: "Kanjis Jōyō (常用漢字)",
    jinmeiyo: "Kanjis Jinmeiyō (人名用漢字)",
    kyuujitai: "Kanjis Kyūjitai (旧字体)",
    hyougaiji: "Kanjis Hyōgaiji (表外字)",
    "jlpt-n5": "Kanjis JLPT N5",
    "jlpt-n4": "Kanjis JLPT N4",
    "jlpt-n3": "Kanjis JLPT N3",
    "jlpt-n2": "Kanjis JLPT N2",
    "jlpt-n1": "Kanjis JLPT N1",
  };

  for (const [clave, listado] of Object.entries(colecciones)) {
    if (listado.length === 0) continue;
    generarCatalogoPaginado({
      directorioDestino: path.join(CONTENT_DIR, "colecciones", clave),
      rutaBase: `/colecciones/${clave}`,
      tituloCatalogo: titulosColecciones[clave] || `Colección: ${clave}`,
      items: listado,
      tipoGrid: "grid-catalogo-kanjis",
      renderItemMarkdown: (it) =>
        `<a href="/kanji/${nombreSeguro(it.kanji)}" class="card-catalogo-item" data-tags="${it.tags}"><div class="glifo-item-kanji">${it.kanji}</div></a>`,
    });
  }

  // 6. Blog: posts publicados desde Supabase (escritos en el editor, pestaña Blog).
  let postsBlog = [];
  if (SUPABASE_KEY) {
    try {
      postsBlog = await leerSupabase("posts", "&publicado=is.true");
    } catch (e) {
      console.log(`::warning::No se pudo leer el blog: ${e.message}`);
    }
  }
  postsBlog.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(a.titulo).localeCompare(String(b.titulo)));
  if (postsBlog.length) {
    console.log(`Generando blog: ${postsBlog.length} posts`);
    const dirBlog = path.join(CONTENT_DIR, "blog");
    fs.mkdirSync(dirBlog, { recursive: true });
    const etiquetaSegura = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    const fechaLarga = (f) => {
      const d = new Date(`${f}T12:00:00Z`);
      return isNaN(d) ? String(f) : d.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    };
    for (const post of postsBlog) {
      const etiquetas = [...new Set(String(post.etiquetas || "").split(/[,;]+/).map((t) => etiquetaSegura(t.trim())).filter(Boolean))];
      const md = `---
title: "${yamlStr(post.titulo || post.slug)}"
date: ${post.fecha}
tags:
  - blog
${etiquetas.map((t) => `  - ${t}`).join("\n")}
---
<p class="blog-fecha">${escaparHtml(fechaLarga(post.fecha))}</p>
${post.resumen ? `<p class="blog-resumen">${escaparHtml(post.resumen)}</p>\n` : ""}
${post.texto || ""}

<div class="kg-corazon" data-post="${escaparHtml(post.slug)}" data-actualizada="${escaparHtml(post.actualizada || "")}"></div>
`;
      escribirSiCambio(path.join(dirBlog, `${post.slug}.md`), md);
    }
    // Sin el listado automático de Quartz: quedaría fijo hasta compilar. La lista de abajo se pone al día sola.
    const indiceBlog = `---
title: "Blog"
showDate: false
showReadingTime: false
enableFolderListing: false
---
Textos sobre kanji, etimología e historia de Japón.

<ul class="kg-blog-lista">
${postsBlog.map((p) => `<li><strong><a href="/blog/${p.slug}">${escaparHtml(p.titulo || p.slug)}</a></strong> · ${escaparHtml(fechaLarga(p.fecha))}${p.resumen ? `<br>${escaparHtml(p.resumen)}` : ""}</li>`).join("\n")}
</ul>
`;
    escribirSiCambio(path.join(dirBlog, "index.md"), indiceBlog);
  }

  // 7. Portada principal
  const indexMd = `---
title: "Inicio"
showDate: false
showReadingTime: false
showToc: false
enableFolderListing: false
---
# Jardín Digital de Kanji y Léxico
Base de datos viva e interconectada.

<form class="barra-analizador" action="./analizador/" method="get" data-router-ignore>
  <label class="titulo-barra-analizador" for="entrada-analizador">Analizador de frases · 文の解剖</label>
  <div class="fila-barra-analizador">
    <input id="entrada-analizador" name="t" type="text" lang="ja" autocomplete="off" placeholder="吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。" required>
    <button type="submit">Analizar</button>
  </div>
  <div class="ayuda-barra-analizador">Escribe una frase en japonés y pulsa Intro: se separa en palabras, partículas, gramática, kanji y componentes.</div>
</form>

<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; margin: 2rem 0;">
  <a href="./kanji/" class="card-dashboard" style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--secondary);">漢</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Kanjis</div>
    <div style="font-size: 0.85rem; color: var(--gray);">${listaKanjisCatalogo.length} entradas analizadas</div>
  </a>
  <a href="./vocab/" class="card-dashboard" style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--tertiary);">語</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Vocabulario</div>
    <div style="font-size: 0.85rem; color: var(--gray);">${listaVocabCatalogo.length} términos y lecturas</div>
  </a>
  <a href="./buscar/" class="card-dashboard" data-router-ignore style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--tertiary);">検</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Buscar kanji</div>
    <div style="font-size: 0.85rem; color: var(--gray);">Dibújalo a mano o elige sus radicales</div>
  </a>
  <a href="./componentes/" class="card-dashboard" style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--secondary);">部</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Radicales</div>
    <div style="font-size: 0.85rem; color: var(--gray);">${catalogoComponentes.length} componentes glíficos</div>
  </a>${listaGramaticaCatalogo.length > 0 ? `
  <a href="./gramatica/" class="card-dashboard" style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--tertiary);">文</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Gramática</div>
    <div style="font-size: 0.85rem; color: var(--gray);">${listaGramaticaCatalogo.length} puntos gramaticales</div>
  </a>` : ""}${postsBlog.length > 0 ? `
  <a href="./blog/" class="card-dashboard" style="padding: 20px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--lightgray); display: block; text-decoration: none;">
    <div style="font-size: 2.2rem; margin-bottom: 6px; color: var(--secondary);">筆</div>
    <div style="font-weight: bold; font-size: 1.15rem; color: var(--dark);">Blog</div>
    <div style="font-size: 0.85rem; color: var(--gray);">${postsBlog.length} ${postsBlog.length === 1 ? "texto" : "textos"} sobre kanji, etimología e historia</div>
  </a>` : ""}
</div>

### Exploración rápida por nivel (JLPT)
<div style="display: flex; gap: 10px; flex-wrap: wrap; margin: 1rem 0 2rem 0;">
  <a href="./colecciones/jlpt-n5/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(255, 79, 216, 0.08); border: 1px solid var(--tertiary); font-weight: bold; font-size: 0.9rem; color: var(--tertiary); text-decoration: none;">N5 (${colecciones["jlpt-n5"].length})</a>
  <a href="./colecciones/jlpt-n4/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(255, 79, 216, 0.08); border: 1px solid var(--tertiary); font-weight: bold; font-size: 0.9rem; color: var(--tertiary); text-decoration: none;">N4 (${colecciones["jlpt-n4"].length})</a>
  <a href="./colecciones/jlpt-n3/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(255, 79, 216, 0.08); border: 1px solid var(--tertiary); font-weight: bold; font-size: 0.9rem; color: var(--tertiary); text-decoration: none;">N3 (${colecciones["jlpt-n3"].length})</a>
  <a href="./colecciones/jlpt-n2/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(255, 79, 216, 0.08); border: 1px solid var(--tertiary); font-weight: bold; font-size: 0.9rem; color: var(--tertiary); text-decoration: none;">N2 (${colecciones["jlpt-n2"].length})</a>
  <a href="./colecciones/jlpt-n1/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(255, 79, 216, 0.08); border: 1px solid var(--tertiary); font-weight: bold; font-size: 0.9rem; color: var(--tertiary); text-decoration: none;">N1 (${colecciones["jlpt-n1"].length})</a>
</div>

${listaGramaticaCatalogo.length > 0 ? `### Gramática por nivel (JLPT)
<div style="display: flex; gap: 10px; flex-wrap: wrap; margin: 1rem 0 2rem 0;">
${["n5", "n4", "n3", "n2", "n1"]
  .filter((n) => coleccionesGramatica[`jlpt-${n}`].length > 0)
  .map((n) => `  <a href="./colecciones/gramatica-${n}/" class="chip-jlpt" style="padding: 4px 16px; border-radius: 20px; background: rgba(93, 255, 154, 0.06); border: 1px solid var(--secondary); font-weight: bold; font-size: 0.9rem; color: var(--secondary); text-decoration: none;">${n.toUpperCase()} (${coleccionesGramatica[`jlpt-${n}`].length})</a>`)
  .join("\n")}
</div>

` : ""}### Taxonomía de caracteres
<div style="display: flex; gap: 8px; flex-wrap: wrap; margin: 1rem 0;">
  <a href="./colecciones/joyo/" class="chip-tax" style="padding: 6px 14px; border-radius: 6px; background: rgba(93, 255, 154, 0.06); border: 1px solid var(--secondary); font-weight: bold; color: var(--secondary); text-decoration: none;">Jōyō (${colecciones.joyo.length})</a>
  <a href="./colecciones/jinmeiyo/" class="chip-tax" style="padding: 6px 14px; border-radius: 6px; background: rgba(93, 255, 154, 0.06); border: 1px solid var(--secondary); font-weight: bold; color: var(--secondary); text-decoration: none;">Jinmeiyō (${colecciones.jinmeiyo.length})</a>
  <a href="./colecciones/kyuujitai/" class="chip-tax" style="padding: 6px 14px; border-radius: 6px; background: rgba(93, 255, 154, 0.06); border: 1px solid var(--secondary); font-weight: bold; color: var(--secondary); text-decoration: none;">Kyūjitai (${colecciones.kyuujitai.length})</a>
  <a href="./colecciones/hyougaiji/" class="chip-tax" style="padding: 6px 14px; border-radius: 6px; background: rgba(93, 255, 154, 0.06); border: 1px solid var(--secondary); font-weight: bold; color: var(--secondary); text-decoration: none;">Hyōgaiji (${colecciones.hyougaiji.length})</a>
</div>

<div class="seccion-oculta-grafo">
[[kanji/|Kanjis]] [[vocab/|Vocabulario]] [[componentes/|Componentes]]${listaGramaticaCatalogo.length > 0 ? " [[gramatica/|Gramática]]" : ""}${postsBlog.length > 0 ? " [[blog/|Blog]]" : ""}
[[colecciones/jlpt-n5/|N5]] [[colecciones/jlpt-n4/|N4]] [[colecciones/jlpt-n3/|N3]] [[colecciones/jlpt-n2/|N2]] [[colecciones/jlpt-n1/|N1]]
[[colecciones/joyo/|Jōyō]] [[colecciones/jinmeiyo/|Jinmeiyō]] [[colecciones/kyuujitai/|Kyūjitai]] [[colecciones/hyougaiji/|Hyōgaiji]]
</div>
`;

  escribirSiCambio(path.join(CONTENT_DIR, "index.md"), indexMd);

  // Política de privacidad (la pide Google para «Entrar con Google»). Enlazada en el pie.
  escribirSiCambio(path.join(CONTENT_DIR, "privacidad.md"), `---
title: Privacidad
---

Kanji Garden es un proyecto personal y gratuito para estudiar japonés. Esta página explica qué datos se guardan, para qué y cómo pedir que se borren. *Última actualización: 16 de diciembre de 2026.*

## Sin cuenta

Puedes usar todo el sitio sin crear una cuenta. En ese caso no se guarda nada que te identifique.

- **Estadísticas de visitas.** Se cuentan las páginas vistas con [GoatCounter](https://www.goatcounter.com/) y [Plausible](https://plausible.io/), que no usan cookies ni guardan datos personales: solo cifras agregadas (qué páginas se visitan, desde qué país o tipo de dispositivo).
- **Tu dispositivo.** El navegador guarda tus ajustes (modo oscuro, último buscador usado) y, si activas la app sin conexión, las páginas descargadas. Todo eso se queda en tu dispositivo; puedes borrarlo desde el panel «Usar sin conexión» o desde los ajustes del navegador.

## Con cuenta

Las cuentas las gestiona [Supabase](https://supabase.com/), el servicio donde vive la base de datos del sitio.

- **Con email y contraseña:** se guarda tu correo. La contraseña se guarda cifrada; nadie, ni la autora, puede leerla.
- **Con Google:** Google comparte con el sitio tu correo, tu nombre y tu foto de perfil. Solo se usa el correo, para identificar tu cuenta. No se tiene acceso a tu Gmail, contactos ni ningún otro dato de Google.
- **Tus notas** («Mis notas») son privadas: solo tú puedes verlas. Las notas públicas que se ven como «Nota de la autora» solo las puede escribir la administradora.
- **Los corazones del blog** se guardan unidos a tu cuenta para que no se cuenten dos veces.

## Sugerencias

Si envías una sugerencia o corrección, se guarda el texto, la página y, si lo escribes, un correo de contacto. Solo la administradora puede leerlas.

## Lo que no se hace

- No se venden ni se comparten tus datos con nadie.
- No hay publicidad ni seguimiento entre sitios.
- No se te envían correos salvo los necesarios para tu cuenta (confirmar el registro o cambiar la contraseña).

## Borrar tus datos

Para borrar tu cuenta y todo lo que tenga asociado (notas, corazones), escribe a [kanjigarden.notif@gmail.com](mailto:kanjigarden.notif@gmail.com) desde el correo de la cuenta. Si entraste con Google, también puedes quitarle el acceso a Kanji Garden en [tu cuenta de Google](https://myaccount.google.com/connections).
`);

  escribirSiCambio(DATOS_ANALIZADOR, JSON.stringify(datosAnalizador));
  console.log(`Datos del analizador: ${Object.keys(datosAnalizador.k).length} kanjis, ${Object.keys(datosAnalizador.v).length} palabras, ${datosAnalizador.g.length} puntos gramaticales`);

  if (conteoBloques.size) {
    const total = Array.from(conteoBloques.values()).reduce((x, y) => x + y, 0);
    const orden = BLOQUES_UNICODE.map((b) => b[2]);
    console.log(`Kanji por bloque Unicode (${total}):`);
    Array.from(conteoBloques)
      .sort((x, y) => (orden.indexOf(x[0]) + 1 || 99) - (orden.indexOf(y[0]) + 1 || 99))
      .forEach(([b, n]) => console.log(`  ${b}: ${n} (${((100 * n) / total).toFixed(1)} %)`));
  }
  if (kanjiBloquesRaros.size) {
    console.log("Kanji de los bloques raros (Extensiones C a J):");
    const orden = BLOQUES_UNICODE.map((b) => b[2]);
    Array.from(kanjiBloquesRaros)
      .sort((x, y) => orden.indexOf(x[0]) - orden.indexOf(y[0]))
      .forEach(([b, lista]) => console.log(`  ${b} (${lista.length}): ${lista.join(" · ")}`));
  }
  if (trazosHanziWriter) {
    console.log(`Fichas sin práctica de trazo (HanziWriter no tiene sus trazos): ${sinPracticador.length}`);
    const ejemplos = sinPracticador.slice(0, 80);
    if (ejemplos.length) console.log(`  Ejemplos: ${ejemplos.join(" ")}`);
  }
  if (kanjiSinFicha.size) {
    console.log(`Kanji enlazados sin ficha (${kanjiSinFicha.size}), enlazan a Wiktionary (los más enlazados primero):`);
    Array.from(kanjiSinFicha)
      .sort((a, b) => b[1].size - a[1].size)
      .forEach(([c, desde]) => console.log(`  ${c} (${desde.size}) ← ${Array.from(desde).join(", ")}`));
  }
  if (enlacesAPorHacer.size) {
    console.log(`Kanji enlazados cuya ficha no tiene significado (${enlacesAPorHacer.size}):`);
    for (const [c, desde] of enlacesAPorHacer) console.log(`  ${c} ← ${Array.from(desde).join(", ")}`);
  }
  // Los mismos pendientes para la sección «Pendientes» del editor (/editor/pendientes.json).
  const RUTA_ORIGEN = { "origen del glifo": "kanji", "kyūjitai": "kanji", "vocabulario": "vocab" };
  const aOrigenes = (desde) =>
    Array.from(desde).map((d) => {
      const m = /^(.*) \(([^)]+)\)$/.exec(d);
      if (!m) return { texto: d };
      const carpeta = RUTA_ORIGEN[m[2]];
      return { texto: m[1], motivo: m[2], ficha: carpeta ? `${carpeta}/${nombreSeguro(m[1])}` : null };
    });
  const aLista = (mapa) =>
    Array.from(mapa)
      .sort((a, b) => b[1].size - a[1].size)
      .map(([c, desde]) => ({ c, desde: aOrigenes(desde) }));
  fs.writeFileSync(
    PENDIENTES,
    JSON.stringify({
      generado: new Date().toISOString(),
      sinSignificado: aLista(enlacesAPorHacer),
      sinFicha: aLista(kanjiSinFicha),
    })
  );
  console.log(`Pendientes para el editor en ${PENDIENTES}`);
  console.log("Compilación finalizada.");
}

main();
