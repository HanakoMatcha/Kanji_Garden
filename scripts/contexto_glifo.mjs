// Solo lectura: para cada componente, muestra las frases del origen del glifo (Wiktionary)
// de las fichas que lo mencionan. Sirve para redactar a mano el significado de componentes
// que no tienen definición en ningún diccionario.
// Uso: SUPABASE_SECRET_KEY=… node scripts/contexto_glifo.mjs 𠙴𡉉…
const SUPABASE_URL = process.env.SUPABASE_URL || "https://hkobulaglbllhosujlqz.supabase.co";
const CLAVE = process.env.SUPABASE_SECRET_KEY || "";
const buscados = [...(process.argv[2] || "")];
const filas = [];
for (let desde = 0; ; desde += 1000) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/kanji?select=id,UNICODE,created_at,Kanji,Significado,%22Glyph%20origin%20(Wikt)%22,%22IDS%20(Wikt)%22,%22Composici%C3%B3n%20glifo%20(Wikt)%22&order=id`, {
    headers: { apikey: CLAVE, Range: `${desde}-${desde + 999}`, "Range-Unit": "items" },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const lote = await r.json();
  filas.push(...lote);
  if (lote.length < 1000) break;
}
// Filas cuyo «Kanji» no es un solo carácter válido (texto corrompido, U+FFFD, espacios…).
const raras = filas.filter((f) => { const k = f.Kanji || ""; return [...k].length !== 1 || /[\uFFFD\s]/.test(k); });
console.log(`Filas con «Kanji» raro: ${raras.length}`);
for (const f of raras) {
  const k = f.Kanji || "";
  console.log(`  id ${f.id} · «${k}» · ${[...k].map((x) => "U+" + x.codePointAt(0).toString(16).toUpperCase()).join(" ")} · UNICODE ${f.UNICODE || "—"} · ${f.Significado || "sin significado"} · creada ${f.created_at || "?"}`);
}
for (const c of buscados) {
  console.log(`\n══ ${c}`);
  const propia = filas.find((f) => f.Kanji === c);
  if (propia) console.log(`  ficha: IDS ${propia["IDS (Wikt)"] || "—"} · composición ${propia["Composición glifo (Wikt)"] || "—"}`);
  for (const f of filas) {
    const g = f["Glyph origin (Wikt)"] || "";
    if (f.Kanji === c || !g.includes(c)) continue;
    const frases = g.split(/(?<=[.;])\s+|\n+/).filter((s) => s.includes(c));
    console.log(`  ← ${f.Kanji} (${f.Significado || "sin significado"}): ${frases.join(" … ").slice(0, 500)}`);
  }
}
