-- Kanji Garden · blog en vivo
-- Los posts PUBLICADOS se pueden leer sin sesión, para que la página muestre la
-- última versión guardada sin esperar a la compilación. Los borradores siguen privados.
-- Se puede volver a ejecutar sin romper nada. (Ya incluido también en blog.sql.)
drop policy if exists "todos leen posts publicados" on public.posts;
create policy "todos leen posts publicados" on public.posts
  for select to anon, authenticated using (publicado);
grant select on public.posts to anon;
