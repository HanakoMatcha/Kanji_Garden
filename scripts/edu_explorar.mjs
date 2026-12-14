// Prueba de solo lectura con 教育雲 (pedia.cloud.edu.tw, CC BY-NC-ND 3.0 TW): descarga unas
// pocas páginas para ver cómo están organizadas. No escribe nada en Supabase.
// Uso: node scripts/edu_explorar.mjs <carpeta de salida> <caracteres…>
import fs from "fs";
import path from "path";

const [salida, ...chars] = process.argv.slice(2);
fs.mkdirSync(salida, { recursive: true });
const BASE = "https://pedia.cloud.edu.tw";
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;

async function bajar(url, nombre) {
  await esperar(1500); // con calma: es un sitio público
  try {
    const r = await fetch(url, { redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; kanji-garden-prueba)" } });
    const texto = await r.text();
    const archivo = `${String(++n).padStart(2, "0")}_${nombre}.html`;
    fs.writeFileSync(path.join(salida, archivo), texto);
    console.log(`${r.status} ${url} → ${r.url} (${texto.length} B) ${archivo}`);
    return texto;
  } catch (e) {
    console.log(`ERROR ${url}: ${e.message}`);
    return "";
  }
}

await bajar(`${BASE}/robots.txt`, "robots");
const portada = await bajar(`${BASE}/`, "portada");
const enlaces = new Set([...portada.matchAll(/(?:href|action)="([^"#]+)"/g)].map((m) => m[1]));
console.log("Enlaces y formularios de la portada:\n  " + [...enlaces].slice(0, 120).join("\n  "));
for (const c of chars) {
  const q = encodeURIComponent(c);
  const cp = c.codePointAt(0).toString(16);
  await bajar(`${BASE}/Search/Result?search=${q}`, `buscar_${cp}`);
  await bajar(`${BASE}/Entry/Detail/?title=${q}&search=${q}`, `detalle_${cp}`);
}
