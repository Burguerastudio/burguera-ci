create table public.mensajes (
  id bigint generated always as identity primary key,
  usuario uuid not null,
  texto text not null
);

alter table public.mensajes enable row level security;

create policy "cada persona ve sus mensajes" on public.mensajes
  for select using (auth.uid() = usuario);
