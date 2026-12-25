-- mise. — plafonds d'utilisation, et partages qu'on ne peut plus lister
--
-- 1. PLAFONDS. Chaque recette, photo ou lecture vocale est facturée par un
--    fournisseur. Le compteur vivait dans la mémoire du serveur, qui s'efface :
--    il est maintenant en base, par compte, par adresse et au total. Les nombres
--    sont dans api/_garde.js. L'IP n'y est jamais en clair (empreinte, 48 h).
--
-- 2. PARTAGES. La table `shares` se lisait en entier avec la clé publique : un
--    inconnu pouvait lister toutes les recettes partagées, avec l'identifiant de
--    leur auteur. Désormais on ne lit un partage qu'avec son lien.
--
-- À appliquer dans Supabase → SQL Editor du projet mise. Rejouable sans dommage.
-- Sans elle l'appli marche : plafonds en mémoire, partages lus comme avant.

create table if not exists public.mise_usage (
  qui   text        not null,   -- 'c:<compte>', 'ip:<empreinte>' ou 'total'
  type  text        not null,
  heure timestamptz not null,
  n     int         not null default 0,
  primary key (qui, type, heure)
);
create index if not exists mise_usage_heure on public.mise_usage (heure);
comment on table public.mise_usage is 'Compteurs d''utilisation. Écrits uniquement par le serveur (service_role).';
alter table public.mise_usage enable row level security;   -- aucune politique : personne d'autre n'y touche
revoke all on table public.mise_usage from anon, authenticated;

-- Vérifie tous les plafonds puis réserve, d'un seul geste : mille demandes
-- simultanées ne passent pas mieux qu'une par une.
-- Rend '' si c'est bon, sinon 'heure' | 'jour' | 'mois' | 'ip' | 'total'.
create or replace function public.mise_compter(
  p_type text, p_n int, p_compte text, p_ip text,
  p_heure int, p_jour int, p_mois int, p_max_ip int, p_max_total int
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_h timestamptz := date_trunc('hour', now());
  v_heure bigint; v_jour bigint; v_mois bigint;
begin
  if p_n is null or p_n < 1 then raise exception 'p_n invalide'; end if;
  perform pg_advisory_xact_lock(hashtext('mise_usage:' || p_type));

  if v_h > coalesce((select max(heure) from public.mise_usage where qui = 'total'), '-infinity') then
    delete from public.mise_usage where heure < now() - interval '62 days'
       or (qui like 'ip:%' and heure < now() - interval '47 hours');
  end if;

  if p_compte is not null and p_heure is not null then
    select coalesce(sum(n) filter (where heure >= v_h), 0),
           coalesce(sum(n) filter (where heure > now() - interval '24 hours'), 0),
           coalesce(sum(n), 0)
      into v_heure, v_jour, v_mois
      from public.mise_usage
     where qui = 'c:' || p_compte and type = p_type and heure > now() - interval '30 days';
    if v_mois + p_n > p_mois then return 'mois'; end if;
    if v_jour + p_n > p_jour then return 'jour'; end if;
    if v_heure + p_n > p_heure then return 'heure'; end if;
  end if;
  if p_ip is not null and p_max_ip is not null and p_n + (select coalesce(sum(n), 0) from public.mise_usage
       where qui = 'ip:' || p_ip and type = p_type and heure > now() - interval '24 hours') > p_max_ip then
    return 'ip';
  end if;
  if p_n + (select coalesce(sum(n), 0) from public.mise_usage
       where qui = 'total' and type = p_type and heure > now() - interval '24 hours') > p_max_total then
    return 'total';
  end if;

  insert into public.mise_usage (qui, type, heure, n)
  select q, p_type, v_h, p_n
    from unnest(array['total', 'c:' || p_compte, case when p_max_ip is not null then 'ip:' || p_ip end]) q
   where q is not null
  on conflict (qui, type, heure) do update set n = public.mise_usage.n + excluded.n;
  return '';
end $$;

-- Le fournisseur était en panne : on rend ce qui vient d'être réservé.
create or replace function public.mise_rendre(p_type text, p_n int, p_compte text, p_ip text) returns void
language sql security definer set search_path = '' as $$
  update public.mise_usage set n = greatest(0, n - greatest(0, p_n))
   where type = p_type and heure = date_trunc('hour', now())
     and qui in ('total', 'c:' || p_compte, 'ip:' || p_ip);
$$;

revoke all on function public.mise_compter(text,int,text,text,int,int,int,int,int) from public, anon, authenticated;
revoke all on function public.mise_rendre(text,int,text,text) from public, anon, authenticated;
grant execute on function public.mise_compter(text,int,text,text,int,int,int,int,int) to service_role;
grant execute on function public.mise_rendre(text,int,text,text) to service_role;

-- ---------- partages ----------
create or replace function public.mise_partage(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select data::jsonb from public.shares where id::text = p_id::text;
$$;
revoke all on function public.mise_partage(uuid) from public;
grant execute on function public.mise_partage(uuid) to anon, authenticated, service_role;

do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'shares' loop
    execute format('drop policy %I on public.shares', p.policyname);
  end loop;
end $$;
alter table public.shares enable row level security;
create policy "partage: lire les siens"      on public.shares for select to authenticated using (owner_id::text = (select auth.uid())::text);
create policy "partage: créer les siens"     on public.shares for insert to authenticated with check (owner_id::text = (select auth.uid())::text);
create policy "partage: supprimer les siens" on public.shares for delete to authenticated using (owner_id::text = (select auth.uid())::text);
