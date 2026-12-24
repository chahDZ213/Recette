# PROJECT_CONTEXT.md — mise.

> **Document de référence pour les assistants IA** (Claude Code = ingénieur développeur principal, ChatGPT = architecture / produit / design / audits).
> À maintenir à jour à chaque grosse modification du projet.
> Dernière mise à jour : 2026-07-25.

---

## 1. Objectif de l'application

**mise.** est une PWA (Progressive Web App) qui transforme **n'importe quelle source de recette** — vidéo YouTube/Shorts, Instagram, TikTok, Facebook, site web (Marmiton, 750g, blogs), lien Google, photo/capture d'écran, ou texte collé — en **recette structurée et interactive** : ingrédients avec quantités ajustables par nombre de personnes, et mode cuisson étape par étape mains-libres.

Positionnement : « La recette, sans le bouton pause. »

## 2. Technologies

| Couche | Techno |
|---|---|
| Frontend | **HTML/CSS/JS vanilla, un seul fichier `index.html`** (~2500 lignes), aucune dépendance ni build |
| PWA | `manifest.json`, `sw.js` (service worker network-first + web push), installable |
| Backend | **Fonctions serverless Vercel** (Node, dossier `api/`) |
| IA | **API Anthropic Claude** (`claude-sonnet-4-6`) : extraction texte, vision (photos/captures), idées, traduction |
| Base de données | **Supabase** (auth email/mot de passe + table `recipes`, données JSON) |
| Transcription vidéo | **Supadata** (transcripts YouTube/TikTok/Insta/Facebook) |
| Métadonnées vidéo | YouTube Data API (optionnel, description) |
| Photos de plats | **Pexels API** (fallback si pas d'og:image) |
| Notifications push | **web-push** (VAPID) + **QStash** (Upstash) pour la planification différée |
| Déploiement | **Vercel**, connecté au dépôt GitHub `chahDZ213/Recette`, auto-deploy sur push `main` |

## 3. Architecture

```
Utilisateur (PWA index.html)
   │  colle un lien / photo / texte
   ▼
POST /api/extract  ──────────────┐
   │                             │
   ├─ URL vidéo → Supadata (transcript) + YouTube API (description)
   ├─ URL site  → fetch de la page (schema.org Recipe + texte + og:image)
   ├─ Image     → Claude Vision
   ├─ Texte     → direct
   │                             │
   ▼                             │
Claude (claude-sonnet-4-6) → JSON structuré {title, baseServings, ingredients[], steps[]}
   │                             │
   ├─ Pexels (photo si absente)  │
   ▼                             ▼
Frontend : affichage recette → Supabase (historique + recettes sauvées, par utilisateur)
   │
   └─ Mode cuisson : minuteurs, voix (ElevenLabs via /api/tts), mains-libres (SpeechRecognition),
      push différés (QStash → /api/send-push → web-push)
```

**Format recette (contrat central entre toutes les couches) :**
```json
{
  "title": "...", "baseServings": 4, "image": "https://…",
  "ingredients": [{"name": "farine", "amount": 250, "unit": "g", "category": "Épicerie"}],
  "steps": [{"title": "...", "content": "...", "timerSeconds": 600, "temp": 180, "mode": "four"}],
  "_lang": "fr"
}
```
- `category` ∈ {Frais, Viandes & poissons, Crémerie, Épicerie, Épices, Autre} — **clés internes toujours en français**, traduites à l'affichage.
- `_lang` : langue actuelle du contenu (sert à la traduction automatique).
- Les quantités ne sont **jamais répétées dans les étapes** (pour que l'ajustement des portions reste cohérent).

## 4. Structure des fichiers

```
Recette/
├── index.html          ← TOUTE l'app frontend (HTML + CSS + JS, i18n FR/EN inclus)
├── sw.js               ← service worker (cache network-first + réception push)
├── manifest.json       ← manifeste PWA
├── icon-192.png / icon-512.png
├── package.json        ← seule dépendance : web-push
├── pay-retour.html     ← page de retour Stripe pour les apps sans site (Metria)
├── print/              ← app sœur « Empreinte » (impression 3D à la demande) — voir print/README.md
├── budget/             ← app sœur « échéance. » (rappel des prélèvements) — voir budget/README.md
│   ├── index.html      ← toute l'app (vanilla, sans build)
│   ├── sw.js           ← service worker de portée /budget/ (cache + push)
│   └── manifest.json + icon-192/512/maskable.png
├── api/
│   ├── extract.js      ← endpoint principal : extraction, vision, idées, frigo, traduction, codes premium
│   ├── schedule-push.js ← planifie un push différé via QStash
│   ├── send-push.js    ← appelé par QStash, envoie le push (protégé par SEND_SECRET)
│   ├── cancel-push.js  ← annule un push planifié
│   ├── _budget-core.js   ← moteur de récurrence des échéances (dupliqué à l'identique dans budget/index.html)
│   ├── _budget-notify.js ← rédaction du texte de la notification quotidienne
│   ├── budget.js       ← endpoint unique d'échéance. : set/clear (planif. QStash), test, push, scan (Vision)
│   └── pay/            ← backend Stripe Checkout MODE TEST, PARTAGÉ entre mise., Metria et LTVTC Topo
│       ├── _lib.js     ← catalogue produits par app, CORS, JWT, upsert premium_users
│       ├── checkout.js ← crée une session Checkout (mise. exige le JWT Supabase)
│       ├── status.js   ← vérifie le paiement (+ active le premium mise. si payé)
│       └── webhook.js  ← webhook Stripe (checkout.session.completed / subscription.deleted)
├── icons/ing/          ← pack d'icônes d'ingrédients (WebP 96px, ~3,5 Ko/icône)
│                          générées par ChatGPT (planches 3×3), découpées par icones-brutes/decoupe.py
│                          (dossier hors dépôt, dans Projet/) ; affichées via ingEmoji() avec repli emoji
├── PROJECT_CONTEXT.md  ← ce fichier
└── README.md
```

**Variables d'environnement Vercel :** `ANTHROPIC_API_KEY`, `SUPADATA_API_KEY`, `OPENAI_API_KEY` (photos IA), `IMAGE_MODEL` (défaut `gpt-image-2`), `IMAGE_QUALITY` (défaut `low`), `IMAGE_COMPRESSION` (défaut 55), `YOUTUBE_API_KEY` (opt.), `PREMIUM_CODES`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SEND_SECRET`, `QSTASH_URL`, `QSTASH_TOKEN`, `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS` (opt., protection API). `PEXELS_API_KEY` est obsolète (photos désormais générées par IA).
**Paiements Stripe (MODE TEST)** : `STRIPE_SECRET_KEY` (sk_test_…), `SUPABASE_SERVICE_ROLE_KEY` (activation premium côté serveur), `STRIPE_WEBHOOK_SECRET` (whsec_…, optionnel — `status.js` sert de filet de sécurité sans webhook).

## 5. Fonctionnalités terminées

- ✅ Extraction de recettes : YouTube/Shorts, Instagram, TikTok, Facebook, sites web (Marmiton, blogs…), liens Google (`google.com/url?q=…` dépliés), URLs sans `https://`, photo/capture (vision), texte collé, création par IA
- ✅ Portions ajustables (quantités recalculées, fractions ½ ¼ ¾)
- ✅ Mode « Sans balance » (conversions cuillères/verres, bouton coloré quand actif)
- ✅ Mode cuisson : étapes plein écran, minuteurs intégrés, températures, navigation vocale mains-libres (« suivant »), lecture vocale des étapes, wake lock
- ✅ Notifications push de fin de minuteur (même app fermée, via QStash)
- ✅ Comptes utilisateurs (Supabase auth) + historique + recettes sauvées + collections + favoris
- ✅ Liste de courses par catégories (fusion des quantités) + menu de la semaine
- ✅ Idées recettes depuis le frigo (photo ou liste d'ingrédients)
- ✅ Partage de recettes (lien public en lecture seule)
- ✅ i18n FR/EN complet + **traduction automatique de toutes les recettes** (enregistrées, favoris ET historique) au changement de langue de l'app — marqueur `_lang` pour éviter les re-traductions, liste mise à jour en direct, toast de progression
- ✅ Visuels d'ingrédients : **pack complet de 126 icônes personnalisées** (14 planches générées avec ChatGPT, style cohérent — légumes, fruits, viandes, poissons, crémerie, féculents, épicerie, condiments, légumineuses, boissons) couvrant la quasi-totalité des ingrédients détectés, repli emoji pour le reste, détection par mot entier avec règles de priorité (« semoule » ≠ « moule », « caramel au beurre salé » ≠ beurre…)
- ✅ Thème clair/sombre, notes personnelles, photos personnalisées, gating premium par codes
- ✅ Sécurité : contrôle d'origine API (opt-in `ALLOWED_ORIGINS`), limites de taille des entrées, filtrage des URLs `javascript:`, timeout réseau 75 s
- ✅ **Photos IA (2026-07-11)** : chaque recette reçoit une photo générée par `gpt-image-2` (endpoint `api/generate-image.js` — JWT Supabase obligatoire + contrôle d'origine, prompt construit sur titre + `imageQuery` + ingrédients, recompression WebP ~140 Ko via `output_compression`, upload Supabase Storage bucket public `recipe-images` chemin `gen/{user_id}/{recipeId}/{timestamp}.webp` avec le JWT utilisateur — policies : chacun n'écrit que dans son dossier). Déclenchement auto après les 5 flux d'import (asynchrone, badge « Photo en cours de génération… »), marqueur `imageSource` `user`/`ai`/`legacy` — **une photo perso n'est jamais écrasée**, régénération uniquement manuelle (menu ⋯). Backfill dans Réglages : confirmation obligatoire (nombre + coût), lots de 30, annulable, relançable. Les anciennes sources og:image/miniature YouTube/Pexels sont supprimées de `extract.js` (`imageQuery` conservé). Coût ≈ 0,006 $/image en `low`.
- ✅ **Galerie visuelle (2026-07-11)** : cartes photo 4:3 (photo en haut, titre 2 lignes dessous, ♥/🔖 en overlay, cuisson/partage/suppression discrets) via `recipeCard()` — page Recettes, collections, recherche, Récentes accueil. 1 colonne <560px, 2 colonnes ≥560px, 3 colonnes ≥1024px. Placeholder dégradé + couverts sans photo, badge de génération sur la carte, cartes accessibles clavier (Entrée/Espace, `alt` = titre).
- ✅ **Thème sombre personnalisable (2026-07-11)** : la personnalisation des couleurs de fond marche aussi en mode sombre. `LIGHT_BACKGROUNDS` (crème/blanc/pierre/sauge/ciel/poudre) + `DARK_BACKGROUNDS` (brun défaut/noir doux/forêt/nuit/prune), stockés séparément par thème (`mise_bg_light` / `mise_bg_dark`, migration douce de l'ancien `mise_bg`→light). `refreshBgVars()` applique le preset du thème courant, `renderBgRow()` redessine au changement de thème. Accent (`mise_accent`) partagé entre les deux thèmes. Bouton « Réinitialiser le thème ». Garde-fou contraste : seule la famille fond (paper/surface/cream/line/rowhover) est éditable, le texte reste géré par le thème (mesuré ≥4,5:1 sur tous les presets). Réglages → Apparence.
- ✅ **Accueil épuré (2026-07-11)** : raccourci « Planifier ma semaine » retiré de l'accueil (redondant avec l'onglet Planning `navWeek`, conservé) ; « Trouver une idée » — ampoule agrandie, sous-titre retiré.

## 6. Fonctionnalités en cours / récemment livrées

- 🔄 Traduction automatique globale au changement de langue — **livrée, à tester en production** (séquentielle, toast de progression `n/total`, persistée dans Supabase)
- 🔄 Animations de chargement rééquilibrées — livrées (messages 2,6 s, rattrapage accéléré quand le serveur a fini)
- ✅ Refonte UX — **fusionnée en production le 2026-07-11** : navigation persistante (tabbar mobile <1024px / barre supérieure ≥1024px — Accueil · Recettes · ＋Ajouter · Planning · Courses ; « ＋ » = action pure, jamais une destination), sheet « Ajouter une recette » regroupant les 4 méthodes (dialog accessible : focus piégé, Échap, overlay), accueil simplifié (hero court + recherche déléguée + CTA unique + Récentes), page Recettes dédiée (`#recipes`, onglets Enregistrées/Récentes, confirmation de suppression avec focus sur Annuler), libellés clarifiés FR/EN (« Importer la recette », « Scanner une recette », « Ajouter à une collection »…), bouton contextuel Enregistrer/Collection (fin de l'enregistrement implicite d'assignCollection), menu « ⋯ » sur la recette, mode cuisson amélioré (contenu remonté, « Étape X sur Y », minuteur actif proéminent, confirmation de sortie si minuteur), responsive desktop (accueil 720px, recettes 840px + 2 colonnes ≥768px, détail 720px ; courses/planning/cuisson inchangés), accessibilité (focus-visible, rôles status/alert, aria-labels FR/EN, contrastes mesurés et corrigés ≥4,5:1 dans les deux thèmes)

- ✅ **Stripe Checkout démo (2026-07-17)** : abonnement premium 3,99 €/mois en **MODE TEST** (carte 4242 4242 4242 4242). Backend `api/pay/` **partagé avec Metria et LTVTC Topo** (catalogue par app, prix inline `price_data` — rien à créer dans le dashboard). Bouton « Passer premium » dans Réglages (JWT obligatoire), retour `?pay=success&session_id=…` vérifié côté serveur avant activation, table Supabase `premium_users` (RLS : lecture de sa propre ligne, écriture service_role uniquement), synchro à la connexion (`syncPremiumFromCloud`), webhook `checkout.session.completed` / `customer.subscription.deleted`. Le code d'accès historique reste fonctionnel. Nécessite les env vars Stripe (section 4) — voir `../STRIPE-DEMO.md`.

- ✅ **échéance. (2026-07-25)** — nouvelle app sœur sous `/budget/`, indépendante de mise. :
  rappel quotidien des prélèvements et des paiements à faire. Écrans Aujourd'hui (montant du jour,
  séparation « à payer toi-même » / « prélevé auto » / « reçu », case « payé », 7 prochains jours),
  courbe de solde projeté sur 30 jours avec alerte de point bas, calendrier mensuel, liste triée par
  prochaine occurrence avec coût mensuel moyen, réglages (heure du rappel, solde, devise, décalage
  week-end, export/import JSON). Fréquences mensuelle/hebdo/trimestrielle/semestrielle/annuelle/ponctuelle,
  bornes début-fin, pause, rappel anticipé J-1→J-7. **Notification quotidienne** : `api/budget.js`
  (action `set`) pose une planification cron QStash (heure locale convertie en UTC, réalignée à
  l'ouverture de l'app) qui transporte les échéances ; QStash rappelle chaque jour le même endpoint
  (action `push`, protégée par `SEND_SECRET`) qui recalcule le jour et envoie le push. **Aucune nouvelle
  variable d'environnement** (réutilise VAPID/QStash/SEND_SECRET de mise.). **Pas de base de données** :
  les données restent dans le `localStorage` du téléphone. Le moteur de récurrence est volontairement
  dupliqué (`api/_budget-core.js` ↔ `budget/index.html`) faute de build côté front — parité vérifiée
  sur ~520 000 combinaisons date × fréquence.

- ✅ **échéance. — Le Bouclier (premium) (2026-07-26)** : couche payante orientée « faire économiser ».
  (1) **Alerte de découvert** : `projectBalance`/`findOverdraft` (dans `api/_budget-core.js`, dupliqués
  dans le front) rejouent le solde jour par jour et repèrent le premier passage sous le seuil ;
  carte d'alerte en tête d'« Aujourd'hui » avec le manque chiffré et quoi décaler, + notification
  urgente J-N (rédigée dans `api/_budget-notify.js`, réservée au premium). (2) **Scan par photo** :
  action `scan` de `api/budget.js` → Claude Vision lit l'écran Abonnements iOS ou un relevé, écran
  de validation avant ajout. (3) **Écran Économies** : détection doublons/cumuls/petits montants
  chiffrée en €/an, et **simulateur** « et si j'arrête ? » (décoche → économie annuelle + effet sur
  le solde à 60 j, via `projectBalance({ignore})`). (4) **Paiement** : catalogue `echeance` (2,99 €/mois,
  24,90 €/an) dans le Stripe mutualisé, statut revérifié au retour via `pay/status.js`.
  **Statut premium en localStorage** (`S.premium`) — contournable, à migrer vers compte + serveur
  avant monétisation sérieuse (même limite que le premium mise.). Corrige au passage deux bugs
  signalés : boutons ghost/danger illisibles en thème sombre (conflit de spécificité → jeton
  `--on-accent`) et champ date pré-rempli sous un solde vide.

## 7. Problèmes et points faibles connus

1. **Premium contournable (atténué 2026-07-17)** : le gating reste côté client (`localStorage.mise_premium`), mais le statut payé existe désormais côté serveur (`premium_users`). Reste à faire : vérifier ce statut dans `/api/extract` pour les fonctions premium avant toute monétisation réelle.
2. ~~RLS Supabase~~ ✅ vérifié (2026-07-11) : RLS actif sur `recipes` (4 policies `auth.uid() = user_id` : SELECT/INSERT/UPDATE/DELETE) et `shares` (lecture publique, création/suppression propriétaire).
3. ~~`ALLOWED_ORIGINS`~~ ✅ activé (2026-07-11) : `ALLOWED_ORIGINS=https://recette-xi.vercel.app` dans Vercel (Production). Testé : origine étrangère → 403, origine légitime → 200. Note : les requêtes sans header `Origin` (curl/scripts) passent — protection contre les sites tiers, pas contre les scripts directs (voir premium côté serveur).
4. **`index.html` monolithique (~2500 lignes)** : voulu (zéro build), mais la maintenabilité baisse à mesure que l'app grossit. Si le fichier dépasse ~4000 lignes, envisager un découpage.
5. **Traduction en masse séquentielle** : ~5-10 s par recette ; un utilisateur avec 50 recettes attendra plusieurs minutes (toast de progression, mais pas d'annulation).
6. **YouTube depuis datacenter** : certains transcripts échouent (blocage IP) → fallback « coller la description » proposé à l'utilisateur.
7. **Pas de tests automatisés** ni de CI.
8. **échéance. — moteur dupliqué** : `api/_budget-core.js` et la section « moteur de récurrence » de
   `budget/index.html` doivent rester identiques (le front n'a pas de build et ne peut pas importer le
   module). Toute correction se reporte des deux côtés, sinon la notification et l'écran du jour
   divergent. À revoir si le front adopte un jour un bundler.
9. **échéance. — pas de synchronisation** : données locales au téléphone, un seul appareil, sauvegarde
   par export JSON manuel. Migration possible vers Supabase (comme mise.) si le besoin apparaît.
10. **Plafond des fonctions serverless atteint (2026-07-25)** : le plan Vercel **Hobby** limite un
    déploiement à **12 fonctions**, et le dépôt en compte désormais exactement 12. Une 13e fait
    échouer tout le déploiement (`exceeded_serverless_functions_per_deployment`, erreur à l'étape
    `patchBuild` — le build réussit, c'est le déploiement qui casse). C'est pour cette raison
    qu'échéance. tient dans un seul `api/budget.js` multi-actions. Avant d'ajouter un endpoint :
    regrouper `schedule-push.js` + `send-push.js` + `cancel-push.js` en un seul fichier d'actions
    (gain de 2), ou passer sur un plan Pro. Rappel : les fichiers préfixés par `_` ne comptent pas.

## 8. Prochaines améliorations recommandées

1. Premium côté serveur (Supabase + vérification API).
2. Import/export des recettes (JSON, PDF).
3. Mode hors-ligne complet (recettes sauvées consultables sans réseau — le SW cache déjà les GET, mais les données viennent de Supabase).
4. Onboarding 3 écrans à la première ouverture.
5. Recherche par ingrédient dans ses recettes + filtre par temps de cuisson.
6. Tests E2E basiques (Playwright) sur les parcours critiques : extraction, portions, mode cuisson.

---

## Conventions pour les assistants IA

- **Langue du code et des commentaires : français.** Interface bilingue FR/EN via le dictionnaire `STR` dans `index.html` (toute nouvelle chaîne visible doit exister en FR **et** EN, et être branchée dans `applyLang()`).
- **Aucun framework, aucun build** : tout changement frontend se fait dans `index.html` en vanilla JS. Échapper toute donnée utilisateur avec `esc()` avant `innerHTML`.
- **Ne jamais casser le format recette** (section 3) : c'est le contrat entre extraction, affichage, portions, courses et traduction.
- **Déploiement** : commit + push sur `main` → Vercel déploie automatiquement.
- **Claude Code** (ingénieur principal) : implémente, corrige, déploie, audite le code.
- **ChatGPT** (architecte/produit) : lit ce fichier pour comprendre le contexte ; propose des améliorations UX/produit/design et des critiques d'architecture ; ne modifie pas le code directement — ses recommandations sont implémentées par Claude Code.
- **Après chaque grosse modification** : mettre à jour les sections 5, 6, 7 et la date en haut de ce fichier.
