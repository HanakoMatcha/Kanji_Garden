-- Kanji Garden · columna "Glyph origin (Wikt)" en la tabla kanji
-- La rellena el workflow «Glyph origin desde Wiktionary» (scripts/glifos_wiktionary.mjs).
-- No toca la columna "Etimología". Se puede volver a ejecutar sin romper nada.
--   NULL = aún no consultado · '' = consultado y Wiktionary no tiene esa sección

alter table public.kanji add column if not exists "Glyph origin (Wikt)" text;

-- El workflow escribe con la clave secreta (service_role): solo puede cambiar esta columna.
grant update ("Glyph origin (Wikt)") on public.kanji to service_role;
