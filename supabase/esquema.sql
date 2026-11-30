-- Kanji Garden · notas de usuario con Supabase
-- Pegar entero en Supabase → SQL Editor → Run. Se puede volver a ejecutar sin romper nada.
--
-- Modelo:
--   · Cualquier persona registrada guarda notas privadas por página (kanji, vocab, componente, gramática).
--   · Las administradoras (tabla `admins`) pueden además marcar una nota como pública:
--     esa nota la ve todo el mundo, con o sin cuenta, como "Nota de la autora".
--   · La seguridad la aplica Postgres con RLS: el JavaScript del sitio solo pinta la interfaz.

-- ---------------------------------------------------------------
-- Administradoras
-- ---------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.admins enable row level security;
-- Sin políticas de escritura: nadie puede hacerse admin desde el navegador.
-- Solo se añade a mano desde el SQL Editor (ver final del archivo).
drop policy if exists "cada quien ve si es admin" on public.admins;
create policy "cada quien ve si es admin" on public.admins
  for select to authenticated
  using (user_id = auth.uid());

-- security definer: las políticas de `notas` pueden consultar `admins`
-- sin que el usuario tenga acceso a toda la tabla.
create or replace function public.es_admin(uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = uid);
$$;

-- ---------------------------------------------------------------
-- Notas
-- ---------------------------------------------------------------
create table if not exists public.notas (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug        text not null check (char_length(slug) between 1 and 300),
  titulo      text not null default '' check (char_length(titulo) <= 300),
  texto       text not null default '' check (char_length(texto) <= 20000),
  publica     boolean not null default false,
  actualizada timestamptz not null default now(),
  unique (user_id, slug)
);

create index if not exists notas_slug_publica on public.notas (slug) where publica;

create or replace function public.notas_tocar()
returns trigger language plpgsql as $$
begin
  new.actualizada := now();
  return new;
end;
$$;

drop trigger if exists notas_tocar on public.notas;
create trigger notas_tocar before update on public.notas
  for each row execute function public.notas_tocar();

alter table public.notas enable row level security;

-- Leer: las propias, y las públicas escritas por una admin (también sin sesión).
drop policy if exists "leer notas" on public.notas;
create policy "leer notas" on public.notas
  for select to anon, authenticated
  using (
    user_id = auth.uid()
    or (publica and public.es_admin(user_id))
  );

-- Crear / editar: solo las propias; marcar pública solo si eres admin.
drop policy if exists "crear notas" on public.notas;
create policy "crear notas" on public.notas
  for insert to authenticated
  with check (user_id = auth.uid() and (not publica or public.es_admin()));

drop policy if exists "editar notas" on public.notas;
create policy "editar notas" on public.notas
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and (not publica or public.es_admin()));

drop policy if exists "borrar notas" on public.notas;
create policy "borrar notas" on public.notas
  for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------
-- Permisos de la API (por si el proyecto no los da solo a las tablas nuevas).
-- Qué filas ve cada quien lo siguen decidiendo las políticas RLS de arriba.
-- ---------------------------------------------------------------
grant select on public.admins to authenticated;
grant select on public.notas to anon, authenticated;
grant insert, update, delete on public.notas to authenticated;
grant execute on function public.es_admin(uuid) to anon, authenticated;

-- ---------------------------------------------------------------
-- Hacerte admin (una sola vez, después de registrarte en la web):
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'TU_EMAIL_AQUI'
--   on conflict do nothing;
-- ---------------------------------------------------------------
