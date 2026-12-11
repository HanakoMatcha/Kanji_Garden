-- Kanji Garden · permiso para el workflow «Agregar kanji que faltan»
-- (scripts/kanji_faltantes.mjs). Deja que la clave secreta (service_role) agregue filas
-- nuevas a la tabla kanji. No borra ni cambia filas existentes.
-- Se puede volver a ejecutar sin romper nada.

grant insert on public.kanji to service_role;
