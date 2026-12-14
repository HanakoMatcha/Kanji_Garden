-- Kanji Garden · permiso para rellenar huecos de la tabla kanji (scripts/completar_datos.mjs)
-- Significados revisados y lecturas on/kun de Unihan. El script solo escribe en celdas vacías.
-- Se puede volver a ejecutar sin romper nada.

grant update ("Significado", "Onyomi", "Kunyomi") on public.kanji to service_role;

-- Etimología y fuentes desde los diccionarios clásicos (scripts/datos/edu_*.tsv, revisados a mano).
grant update ("Etimología", "Fuentes") on public.kanji to service_role;
