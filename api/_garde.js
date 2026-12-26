// api/_garde.js — les contrôles communs aux fonctions qui coûtent de l'argent.
// (Le « _ » évite d'en faire une route : le plan Vercel en limite le nombre.)
//   origineRefusee  l'appel vient-il de l'appli ?
//   utilisateur     qui appelle ?              estPremium  a-t-il payé ?
//   compter         reste-t-il de la place dans ses plafonds ?
//   lireUrlSure     lire une page web sans pouvoir viser le réseau interne
import { createHmac, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export const SB_URL = process.env.SUPABASE_URL || "https://hpejfttwocclmqdtdiok.supabase.co";
export const SB_ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable_vXQvAJWpR0kKwQ-Fo9aWLw__0x3B7k5";
const svc = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";
export function svcHeaders(extra) {
  return Object.assign({ apikey: svc(), authorization: "Bearer " + svc() }, extra || {});
}

/* ---------- Origine ----------
   Origine exacte (schéma + hôte + port), jamais un début de chaîne :
   https://mise.montappli.com.exemple-pirate.fr commence bien par la nôtre.
   Sur un aperçu Vercel, l'adresse change à chaque version : on y accepte aussi
   la page servie par ce même déploiement. En production, la liste seule compte. */
export function origineRefusee(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const src = req.headers.origin || req.headers.referer || "";
  if (!allowed.length || !src) return false;
  const lire = (v) => { try { return new URL(v); } catch { return null; } };
  const recue = lire(src);
  const permises = new Set(allowed.map(lire).filter(Boolean).map((u) => u.origin));
  if (recue && permises.has(recue.origin)) return false;
  if (recue && process.env.VERCEL_ENV === "preview" && recue.protocol === "https:"
      && recue.host === (req.headers["x-forwarded-host"] || req.headers.host)) return false;
  /* Tracé, et nommément : une origine oubliée dans ALLOWED_ORIGINS casse toute
     l'application depuis ce domaine, sans que rien d'autre ne le dise. */
  console.error("origine refusee:", recue ? recue.origin : "illisible", "— autorisees:", [...permises].join(", "));
  return true;
}

/* ---------- Compte et premium ---------- */
export async function utilisateur(req) {
  const jwt = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  try {
    const u = await fetch(SB_URL + "/auth/v1/user", { headers: { apikey: SB_ANON, authorization: "Bearer " + jwt } });
    if (!u.ok) return null;
    return (await u.json()).id || null;
  } catch { return null; }
}
// premium_users lue avec la clé service_role : seule source de vérité.
// null = « je ne sais pas » (clé absente, base injoignable).
export async function estPremium(userId) {
  if (!svc() || !userId) return null;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/premium_users?user_id=eq.${encodeURIComponent(userId)}&select=active`, { headers: svcHeaders() });
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) && rows.some((x) => x.active === true);
  } catch { return null; }
}

/* ---------- Plafonds d'utilisation ----------
   Chaque appel est payé à Claude, OpenAI ou ElevenLabs. Personne, premium
   compris, ne peut dépasser ces nombres. [heure, 24 h, 30 jours].
     recette     import, création, photo lue, idées, frigo
     traduction  une recette traduite
     photo       une image générée
     voix        des caractères lus (c'est ainsi qu'ElevenLabs facture)
   `ip`    : par adresse et par 24 h, comptes gratuits seulement. Sans lui, il
             suffirait de créer dix comptes pour avoir dix fois le plafond.
   `total` : tous comptes confondus, par 24 h. C'est le disjoncteur de la facture.
   Chaque nombre se change sans toucher au code, par exemple
   MISE_PLAFOND_RECETTE_GRATUIT="3,3,10" ou MISE_PLAFOND_RECETTE_TOTAL="1000". */
export const PLAFONDS = {
  recette:    { gratuit: [3, 3, 10],             premium: [20, 40, 300],           ip: 30,    total: 1000 },
  traduction: { gratuit: [30, 40, 100],          premium: [100, 100, 400],         ip: 120,   total: 1500 },
  // imports ratés rendus à la personne : au-delà, ils comptent (sinon on pourrait en rater sans fin)
  rate:       { gratuit: [10, 10, 60],           premium: [20, 20, 150],           ip: 60,    total: 3000 },
  photo:      { gratuit: [10, 12, 50],           premium: [30, 50, 350],           ip: 36,    total: 1000 },
  voix:       { gratuit: [6000, 8000, 25000],    premium: [15000, 25000, 120000],  ip: 24000, total: 300000 },
  code:       { gratuit: [5, 10, 30],            premium: [5, 10, 30],             ip: 20,    total: 300 },
  rappel:     { gratuit: [40, 150, 2000],        premium: [40, 150, 2000],         ip: 600,   total: 5000 },
  // sans compte (autres applis hébergées ici) : seule l'adresse IP est connue
  scan:       { ip: 10, total: 150 },
  fichier:    { ip: 20, total: 150 },
  push:       { ip: 40, total: 2000 },
};
function plafondsDe(type, premium) {
  const p = PLAFONDS[type], nom = "MISE_PLAFOND_" + type.toUpperCase() + "_";
  const lire = (suffixe, defaut) => {
    const v = (process.env[nom + suffixe] || "").split(",").map((x) => parseInt(x, 10));
    return v.length === defaut.length && v.every((x) => x >= 0) ? v : defaut;
  };
  return {
    compte: p.gratuit ? (premium ? lire("PREMIUM", p.premium) : lire("GRATUIT", p.gratuit)) : null,
    ip: premium ? null : lire("IP", [p.ip])[0],
    total: lire("TOTAL", [p.total])[0],
  };
}

/* Repli si la base ne répond pas ou si 0003 n'est pas encore appliquée : un
   compte en mémoire de l'instance. Il ne remplace pas la base, il évite que
   l'appli tombe en panne en attendant. */
const memoire = new Map();
function compterEnMemoire(cle, n, [heure, jour]) {
  const t = Date.now(), l = (memoire.get(cle) || []).filter((x) => t - x.t < 86400_000);
  const somme = (ms) => l.reduce((s, x) => s + (t - x.t < ms ? x.n : 0), 0);
  if (somme(3600_000) + n > heure) return "heure";
  if (somme(86400_000) + n > jour) return "jour";
  l.push({ t, n }); memoire.set(cle, l);
  if (memoire.size > 5000) for (const k of memoire.keys()) { memoire.delete(k); if (memoire.size <= 2500) break; }
  return null;
}

/* Réserve `n` unités AVANT l'appel payant, d'un seul geste en base.
   Rend null si c'est bon, sinon le motif : heure, jour, mois, ip ou total. */
export async function compter(req, { type, userId = null, premium = false, n = 1 }) {
  const p = plafondsDe(type, premium === true), ip = empreinteIp(req);
  if (svc()) {
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/mise_compter`, {
        method: "POST",
        headers: svcHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          p_type: type, p_n: n, p_compte: userId, p_ip: ip,
          p_heure: p.compte && p.compte[0], p_jour: p.compte && p.compte[1], p_mois: p.compte && p.compte[2],
          p_max_ip: p.ip, p_max_total: p.total,
        }),
      });
      if (r.ok) {
        const motif = await r.json();
        if (motif === "total") console.error("PLAFOND GENERAL ATTEINT:", type, "—", p.total, "par 24 h");
        else if (motif) console.warn("plafond:", type, motif, premium ? "premium" : "gratuit");
        return motif || null;
      }
      console.error("plafonds: base", r.status, (await r.text()).slice(0, 160), "— supabase/0003_mise_plafonds.sql applique ?");
    } catch (e) { console.error("plafonds:", e && e.message); }
  }
  const cle = userId || ip || "inconnu";
  return compterEnMemoire(type + ":" + cle, n, p.compte || [p.ip, p.ip]);
}
/* À quelle heure la prochaine demande passera. Les limites sont glissantes :
   chaque tranche d'une heure se libère 24 h (ou 30 jours) plus tard. On rend
   l'instant où toutes les limites du compte sont de nouveau respectées, ou null
   si on ne sait pas (limite générale, base injoignable) : l'appli n'affiche alors rien. */
export async function reprise(motif, { type, userId, premium = false }) {
  const p = plafondsDe(type, premium === true).compte;
  if (!svc() || !userId || !p || !["heure", "jour", "mois"].includes(motif)) return null;
  const H = 3600_000, t = Date.now(), J30 = 30 * 24 * H;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/mise_usage?qui=eq.${encodeURIComponent("c:" + userId)}&type=eq.${type}`
      + `&n=gt.0&heure=gt.${encodeURIComponent(new Date(t - J30).toISOString())}&select=heure,n&order=heure.asc`, { headers: svcHeaders() });
    if (!r.ok) return null;
    const l = (await r.json()).map((x) => ({ t: Date.parse(x.heure), n: x.n }));
    let fin = 0;
    for (const [duree, max] of [[H, p[0]], [24 * H, p[1]], [J30, p[2]]]) {
      if (max < 1) return null;
      const dedans = l.filter((x) => x.t > t - duree);
      let somme = dedans.reduce((s, x) => s + x.n, 0);
      for (const x of dedans) { if (somme + 1 <= max) break; somme -= x.n; fin = Math.max(fin, x.t + duree); }
    }
    return fin > t ? new Date(fin).toISOString() : null;
  } catch { return null; }
}
// Rend les unités quand le fournisseur est en panne : rien n'a été facturé.
export async function rendre(req, { type, userId = null, premium = false, n = 1 }) {
  if (!svc()) return;
  try {
    await fetch(`${SB_URL}/rest/v1/rpc/mise_rendre`, {
      method: "POST",
      headers: svcHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ p_type: type, p_n: n, p_compte: userId, p_ip: premium === true ? null : empreinteIp(req) }),
    });
  } catch {}
}
// `quand` : l'heure de reprise est connue, l'appli l'affiche ; inutile de dire « demain ».
export function messagePlafond(motif, premium, en, quand) {
  if (quand && motif === "heure") return en ? "That's a lot in a row!" : "Ça fait beaucoup d'affilée !";
  if (quand && motif === "mois" && premium) return en ? "You've reached this month's limit." : "Tu as atteint la limite du mois.";
  if (quand && motif === "jour") {
    if (premium) return en ? "You've reached today's limit." : "Tu as atteint la limite du jour.";
    return en ? "You've reached today's free limit. It's much higher with mise. premium." : "Tu as atteint la limite gratuite du jour. Avec mise. premium, elle est bien plus haute.";
  }
  if (motif === "heure") return en ? "That's a lot in a row! Try again in an hour." : "Ça fait beaucoup d'affilée ! Réessaie dans une heure.";
  if (motif === "total") return en ? "mise. is very busy today. Try again a bit later." : "Il y a beaucoup de monde sur mise. aujourd'hui. Réessaie un peu plus tard.";
  if (motif === "mois") {
    if (premium) return en ? "You've reached this month's limit. It frees up day by day." : "Tu as atteint la limite du mois. Elle se libère petit à petit, jour après jour.";
    return en ? "You've reached this month's free limit. It's much higher with mise. premium." : "Tu as atteint la limite gratuite du mois. Avec mise. premium, elle est bien plus haute.";
  }
  if (premium) return en ? "You've reached today's limit. Come back tomorrow!" : "Tu as atteint la limite du jour. Reviens demain !";
  return en ? "You've reached today's free limit. Come back tomorrow, or go premium for more." : "Tu as atteint la limite gratuite du jour. Reviens demain, ou passe à mise. premium pour en avoir plus.";
}

/* L'IP n'est jamais écrite en clair : une empreinte (HMAC), effacée sous 48 h. */
export function empreinteIp(req) {
  // posés par Vercel ; x-forwarded-for seul pourrait venir du client
  let ip = String(req.headers["x-real-ip"] || req.headers["x-vercel-forwarded-for"] || "").split(",")[0].trim();
  if (!ip) return null;
  // Un abonné IPv6 dispose de tout un /64 : on compte le bloc, pas l'adresse.
  if (ip.includes(":") && !ip.includes(".")) {
    const [g, d] = ip.split("::");
    const debut = g ? g.split(":") : [], fin = d ? d.split(":") : [];
    const plein = ip.includes("::") ? [...debut, ...Array(Math.max(0, 8 - debut.length - fin.length)).fill("0"), ...fin] : debut;
    ip = plein.slice(0, 4).map((x) => parseInt(x || "0", 16).toString(16)).join(":");
  }
  return createHmac("sha256", svc()).update(ip).digest("hex").slice(0, 32);
}

// Comparaison d'un secret à temps constant. Un secret non configuré ne vaut jamais.
export function secretOk(recu, attendu) {
  if (typeof recu !== "string" || !attendu) return false;
  const h = (x) => createHmac("sha256", "mise").update(x).digest();
  return timingSafeEqual(h(recu), h(attendu));
}

/* Un abonnement push est une adresse que NOTRE serveur appellera : on n'accepte
   que les services de notification des navigateurs. */
export function abonnementPushSur(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === "https:" && !u.port && !u.username && u.href.length < 1000
      && /^(fcm\.googleapis\.com|android\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/i.test(u.hostname);
  } catch { return false; }
}

/* ---------- Lire une page web donnée par un inconnu ----------
   Sans contrôle, on pourrait faire lire à ce serveur des adresses internes
   (métadonnées de l'hébergeur, services privés). On vérifie l'adresse IP réelle
   à chaque redirection, et on borne le temps et la taille. */
const INTERDITES = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]]) INTERDITES.addSubnet(a, n, "ipv4");
export function ipPublique(ip) {
  const f = isIP(ip);
  if (f === 4) return !INTERDITES.check(ip, "ipv4");
  // IPv6 : seul 2000::/3 est public ; 2002:: (6to4) peut cacher une IPv4 privée.
  return f === 6 && /^[23]/i.test(ip) && ip.split(":")[0].length === 4 && !/^2002:/i.test(ip);
}
export const reseau = { resoudre: (hote) => lookup(hote, { all: true }) };   // remplaçable dans les tests
async function adressePermise(u) {
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return false;
  const hote = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hote)) return ipPublique(hote);
  try {
    const l = await reseau.resoudre(hote);
    return l.length > 0 && l.every((x) => ipPublique(x.address));
  } catch { return false; }
}
// Rend { url, texte } ou null.
export async function lireUrlSure(depart, { ua, delai = 9000, max = 1_500_000, corps = true } = {}) {
  const ctrl = new AbortController(), to = setTimeout(() => ctrl.abort(), delai);
  try {
    let u = new URL(depart);
    for (let saut = 0; saut < 6; saut++) {
      if (!(await adressePermise(u))) return null;
      const r = await fetch(u, {
        redirect: "manual", signal: ctrl.signal,
        headers: {
          "user-agent": ua || "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
          "accept": "text/html,application/xhtml+xml",
          "accept-language": "fr-FR,fr;q=0.9,en;q=0.6",
        },
      });
      const vers = r.status >= 300 && r.status < 400 && r.headers.get("location");
      if (vers) { try { await r.body?.cancel(); } catch {} u = new URL(vers, u); continue; }
      if (!corps) { try { await r.body?.cancel(); } catch {} return { url: u.href, texte: "" }; }
      if (!r.ok || !r.body) return null;
      const morceaux = []; let lu = 0;
      for await (const c of r.body) { morceaux.push(c); lu += c.length; if (lu >= max) break; }
      const jeu = (/charset=["']?([\w-]+)/i.exec(r.headers.get("content-type") || "") || [])[1] || "utf-8";
      let dec; try { dec = new TextDecoder(jeu); } catch { dec = new TextDecoder(); }
      return { url: u.href, texte: dec.decode(Buffer.concat(morceaux)) };
    }
    return null;
  } catch { return null; }
  finally { clearTimeout(to); }
}
