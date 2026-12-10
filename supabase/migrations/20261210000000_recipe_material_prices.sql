create table public.recipe_material_prices (
  user_id uuid not null references auth.users(id) on delete cascade,
  server_id integer not null check (server_id > 0),
  material text not null check (char_length(material) between 1 and 180),
  unit_price numeric not null check (unit_price between 0 and 9007199254740991),
  primary key (user_id, server_id, material)
);

alter table public.recipe_material_prices enable row level security;
revoke all on public.recipe_material_prices from anon, authenticated;
grant select, insert, update, delete on public.recipe_material_prices to authenticated;

create policy "Users manage their own recipe material prices"
  on public.recipe_material_prices
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
