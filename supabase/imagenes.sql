-- Kanji Garden · imágenes del blog en Supabase Storage
-- Ejecutar DESPUÉS de supabase/esquema.sql (usa es_admin()).
-- Se puede volver a ejecutar sin romper nada: no borra imágenes.
--
-- Bucket público "blog": cualquiera puede VER las imágenes (salen en los posts),
-- pero solo las admins pueden subir, reemplazar o borrar.
-- El editor reduce cada imagen en el navegador antes de subirla (WebP, máx. 1200 px).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blog', 'blog', true, 5242880, array['image/webp', 'image/jpeg', 'image/png', 'image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "admin ve imagenes del blog" on storage.objects;
create policy "admin ve imagenes del blog" on storage.objects
  for select to authenticated
  using (bucket_id = 'blog' and public.es_admin());

drop policy if exists "admin sube imagenes del blog" on storage.objects;
create policy "admin sube imagenes del blog" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'blog' and public.es_admin());

drop policy if exists "admin cambia imagenes del blog" on storage.objects;
create policy "admin cambia imagenes del blog" on storage.objects
  for update to authenticated
  using (bucket_id = 'blog' and public.es_admin())
  with check (bucket_id = 'blog' and public.es_admin());

drop policy if exists "admin borra imagenes del blog" on storage.objects;
create policy "admin borra imagenes del blog" on storage.objects
  for delete to authenticated
  using (bucket_id = 'blog' and public.es_admin());
