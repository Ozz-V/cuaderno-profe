-- Todo se lee y escribe solo desde la función "api" (service_role). Sin políticas: la clave pública no ve nada.
create table public.profes (id uuid primary key default gen_random_uuid(), nombre text not null, token_hash text not null unique, creado timestamptz not null default now());
create table public.alumnos (id uuid primary key default gen_random_uuid(), profe_id uuid not null references public.profes on delete cascade, nombre text not null check (length(nombre) between 1 and 60), token text not null unique default encode(extensions.gen_random_bytes(20),'hex'), creado timestamptz not null default now());
create table public.clases (id uuid primary key default gen_random_uuid(), profe_id uuid not null references public.profes on delete cascade, alumno_id uuid not null references public.alumnos on delete cascade, inicio timestamptz not null, estado text not null default 'pendiente' check (estado in ('pendiente','va','no_puede')), creado timestamptz not null default now());
create table public.mensajes (id bigint generated always as identity primary key, profe_id uuid not null references public.profes on delete cascade, alumno_id uuid not null references public.alumnos on delete cascade, de text not null check (de in ('profe','alumno')), texto text not null check (length(texto) between 1 and 500), leido boolean not null default false, creado timestamptz not null default now());
create table public.avisos (endpoint text primary key, profe_id uuid not null references public.profes on delete cascade, alumno_id uuid references public.alumnos on delete cascade, p256dh text not null, auth text not null, creado timestamptz not null default now());
create table public.config (clave text primary key, valor jsonb not null);
create index on public.alumnos (profe_id);
create index on public.clases (profe_id, inicio);
create index on public.clases (alumno_id);
create index on public.mensajes (profe_id, id desc);
create index on public.mensajes (alumno_id, id desc);
create index on public.avisos (profe_id);
create index on public.avisos (alumno_id);
alter table public.profes enable row level security;
alter table public.alumnos enable row level security;
alter table public.clases enable row level security;
alter table public.mensajes enable row level security;
alter table public.avisos enable row level security;
alter table public.config enable row level security;
revoke all on public.profes, public.alumnos, public.clases, public.mensajes, public.avisos, public.config from anon, authenticated;
grant select, insert, update, delete on public.profes, public.alumnos, public.clases, public.mensajes, public.avisos, public.config to service_role;

alter table public.alumnos
  add column apellido text not null default '' check (length(apellido) <= 60),
  add column telefono text not null default '' check (telefono ~ '^([0-9]{8,15})?$'),
  add column correo text not null default '' check (length(correo) <= 120),
  add column genero text not null default '' check (genero in ('','Mujer','Varón','Otro')),
  add column nivel text not null default '' check (nivel in ('','Inicial','Intermedio','Avanzado','Competición')),
  add column nota text not null default '' check (length(nota) <= 500);

-- Recordatorios y respuestas. El trabajo de pg_cron llama a la función "api" cada 5 minutos.
create extension if not exists pg_cron;
create extension if not exists pg_net;
alter table public.clases drop constraint clases_estado_check;
alter table public.clases
  add constraint clases_estado_check check (estado in ('pendiente','va','tarde','no_puede')),
  add column decision text not null default 'pendiente' check (decision in ('pendiente','confirmada','suspendida')),
  add column clave_alumno text not null unique default encode(extensions.gen_random_bytes(20),'hex'),
  add column clave_profe text not null unique default encode(extensions.gen_random_bytes(20),'hex'),
  add column aviso_2h timestamptz,
  add column aviso_1h timestamptz;
create index on public.clases (inicio);
