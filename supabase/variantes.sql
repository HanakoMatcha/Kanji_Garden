-- Kanji Garden · columna "Variante de" en la tabla kanji
-- Carácter al que remite Wiktionary para una ficha sin significado (𡿧 → 災). El build la
-- usa para heredar el significado. La rellena scripts/variantes.mjs y se puede editar a mano.
--   NULL = sin consultar · '' = consultado y Wiktionary no remite a otro
-- Se puede volver a ejecutar sin romper nada.

alter table public.kanji add column if not exists "Variante de" text;
grant update ("Variante de") on public.kanji to service_role;
