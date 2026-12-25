-- mise. — import d'essai sans compte (/essai) : un par appareil
--
-- La limite posée dans le navigateur s'efface avec ses données. Celle-ci tient
-- côté serveur, avec trois plafonds :
--   - un import réussi par appareil (identifiant aléatoire créé par le navigateur) ;
--   - quelques imports par adresse IP et par jour : l'identifiant se change, l'IP moins.
--     Plusieurs, parce qu'un opérateur mobile partage une IP entre beaucoup de clients ;
--   - un total par jour, qui borne la facture quoi qu'il arrive.
--
-- L'IP n'est jamais écrite en clair : le serveur envoie une empreinte (HMAC),
-- effacée au bout de 48 h.
--
-- À appliquer dans Supabase → SQL Editor du projet mise. Rejouable sans dommage.
-- Tant qu'il ne l'est pas, /api/extract refuse les imports d'essai (la recette
-- d'exemple, elle, marche toujours).

create table if not exists public.mise_essais (
  id       bigint generated always as identity primary key,
  appareil text        not null,
  ip       text,
  etat     text        not null default 'cours' check (etat in ('cours','ok','rate')),
  cree_le  timestamptz not null default now()
);
create index if not exists mise_essais_appareil on public.mise_essais (appareil);
create index if not exists mise_essais_date     on public.mise_essais (cree_le);

comment on table public.mise_essais is
  'Imports d''essai sans compte. Écrit uniquement par /api/extract (service_role).';

-- RLS active et aucune politique : la clé publique n'y voit et n'y écrit rien.
alter table public.mise_essais enable row level security;

-- Vérifie les plafonds et réserve la place d'un seul geste : deux demandes
-- simultanées ne peuvent pas passer toutes les deux.
-- Rend {"ok":true,"id":…} ou {"ok":false,"motif":"appareil"|"ip"|"jour"}.
create or replace function public.mise_reserver_essai(
  p_appareil text, p_ip text, p_max_ip int, p_max_jour int
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('mise_essais'));
  update public.mise_essais set ip = null
   where ip is not null and cree_le < now() - interval '48 hours';

  -- Un essai raté se retente (deux fois) ; un essai resté « en cours » plus de
  -- deux minutes est une fonction coupée en route, donc raté.
  if exists (select 1 from public.mise_essais where appareil = p_appareil
             and (etat = 'ok' or (etat = 'cours' and cree_le > now() - interval '2 minutes')))
     or (select count(*) from public.mise_essais where appareil = p_appareil) >= 3 then
    return jsonb_build_object('ok', false, 'motif', 'appareil');
  end if;
  if (select count(*) from public.mise_essais
       where ip = p_ip and cree_le > now() - interval '24 hours') >= p_max_ip then
    return jsonb_build_object('ok', false, 'motif', 'ip');
  end if;
  if (select count(*) from public.mise_essais
       where cree_le > now() - interval '24 hours') >= p_max_jour then
    return jsonb_build_object('ok', false, 'motif', 'jour');
  end if;

  insert into public.mise_essais (appareil, ip) values (p_appareil, p_ip) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.mise_reserver_essai(text,text,int,int) from public, anon, authenticated;
grant execute on function public.mise_reserver_essai(text,text,int,int) to service_role;
