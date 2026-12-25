# mise. 🍳

> **La recette, sans le bouton pause.**

**mise.** est une Progressive Web App (PWA) qui transforme n'importe quelle source de recette — vidéo YouTube/Shorts, Instagram, TikTok, Facebook, site web (Marmiton, 750g, blogs…), photo ou texte libre — en une **fiche recette structurée et interactive**, utilisable les mains dans le pâton.

---

## ✨ Fonctionnalités

| Fonctionnalité | Description |
|---|---|
| 🔗 **Extraction universelle** | Colle un lien YouTube, Instagram, TikTok, un lien Marmiton, une photo ou du texte brut — l'IA s'occupe du reste |
| ⚖️ **Portions ajustables** | Toutes les quantités se recalculent automatiquement (fractions ½ ¼ ¾ incluses) |
| 🍽️ **Mode « Sans balance »** | Conversions automatiques en cuillères/verres, activable d'un bouton |
| 👐 **Mode cuisson mains-libres** | Étapes plein écran, minuteurs intégrés, commandes vocales (*« suivant »*, *« précédent »*, *« démarrer »*, *« pause »*), lecture des étapes à voix haute, wake lock |
| 🔔 **Notifications push différées** | Alerte de fin de minuteur même application fermée (via QStash) |
| 📦 **Historique & collections** | Recettes sauvegardées par compte utilisateur (Supabase), favoris, listes de courses par catégorie et menu de la semaine |
| 🌍 **Bilingue FR / EN** | Interface et traduction des recettes à la volée |
| 🥦 **Idées depuis le frigo** | Photo ou liste d'ingrédients → Claude suggère des recettes |
| 📤 **Partage** | Lien public en lecture seule par recette |
| 📲 **Installable** | Fonctionne comme une application native (PWA installable sur iOS, Android, desktop) |

---

## 🏗️ Architecture

```
Utilisateur (PWA — index.html)
   │  colle un lien / photo / texte
   ▼
POST /api/extract ──────────────────────────────┐
   │                                             │
   ├─ URL vidéo  → Supadata (transcript)         │
   │              + YouTube Data API (description)│
   ├─ URL site   → fetch (schema.org + og:image) │
   ├─ Image      → Claude Vision                 │
   └─ Texte      → direct                        │
                                                 ▼
                              Claude (claude-sonnet-4-6)
                              → JSON { title, baseServings,
                                       ingredients[], steps[] }
                                                 │
   ┌─────────────────────────────────────────────┘
   ▼
Frontend : affichage recette → Supabase (historique + sauvegarde)
   │                              └─ miroir localStorage (lecture hors ligne)
   │
   └─ Mode cuisson : minuteurs, voix, wake lock,
                     push différé (QStash → /api/send-push)
```

### Où vivent les données

| Donnée | Où | Suit le compte ? |
|---|---|---|
| Recettes, favoris, collections, photos | table `recipes` (Supabase), **plus** un miroir local | oui |
| Statut premium | table `premium_users`, source de vérité unique ; `mise_premium` n'est qu'un cache d'affichage, revérifié côté serveur à chaque appel payant | oui |
| Partages | table `shares` | oui |
| Liste de courses, « ma liste », menu de la semaine | table `mise_prefs`, **plus** le `localStorage` | oui |
| Thème, couleur d'accent, fonds, langue | table `mise_prefs`, **plus** le `localStorage` | oui |
| Dernière vue, bannière d'installation fermée | `localStorage` | non (états sans valeur) |

Le miroir des recettes (`mise_recipes_<identifiant du compte>`) est une copie de
la dernière réponse du serveur. Il existe pour une raison précise : sans lui,
une lecture qui n'aboutit pas affichait une bibliothèque vide, et une
bibliothèque vide ne se distingue pas d'une perte de données. Trois règles le
tiennent honnête — il n'est écrit qu'**après** une lecture réussie, donc un
échec réseau ne peut pas l'effacer ; il est rangé sous l'identifiant du compte,
donc deux comptes sur le même navigateur ne se mélangent pas ; les photos
personnelles en sont retirées, parce que le quota du navigateur se compte en
mégaoctets et que ces photos sont déjà dans le compte.

`mise_prefs` porte une ligne par compte et un seul document JSON, où **chaque
clé a sa propre date de modification** :

```json
{ "mise_shopping": { "v": "[…]", "maj": 1763000000000 },
  "mise_week":     { "v": "{…}", "maj": 1763000000000 } }
```

Sans cet horodatage par clé, modifier les courses sur le téléphone et le menu
sur l'ordinateur aurait fait disparaître l'un des deux : le dernier qui écrit
aurait emporté tout le document. Clé par clé, le plus récent gagne, et les deux
appareils gardent leur apport. La fusion a lieu à la connexion ; ensuite une
modification part vers le compte après 1,5 s de calme, pour que cocher dix
articles d'affilée ne fasse qu'un seul envoi.

**Le compte fait foi, et une écriture n'est acquise que confirmée.** Toute
modification de recette passe par `marquer()` : elle est notée dans une file
d'envoi (`mise_attente_<identifiant du compte>`), et n'en sort que lorsque
Supabase a confirmé. `supabase-js` *rend* ses erreurs au lieu de les lever : ne
jamais appeler `sb.from("recipes")` en écriture ailleurs que dans `envoyer()`.
Un échec est annoncé, puis retenté tout seul (délai croissant, retour du
réseau, retour dans l'app).

Pour `mise_prefs`, une seule opération, `synchroniserPrefs()` : lire, fusionner,
écrire. On n'écrit jamais sans avoir lu, et afficher un écran n'horodate rien.

La bibliothèque est lue par petits lots (les photos personnelles sont dans les
recettes) ; si la lecture échoue, l'écran le dit au lieu de paraître vide.

Conséquence pratique : **plus rien ne se perd en changeant de téléphone**. Il
suffit de se reconnecter avec la même adresse e-mail.

---

## 📁 Structure des fichiers

```
mise/
├─ index.html           ← TOUTE l'app frontend (HTML + CSS + JS vanilla, i18n FR/EN)
├─ sw.js                ← Service worker (cache network-first + réception push)
├─ manifest.json        ← Manifeste PWA
├─ icon-192.png / icon-512.png
├─ package.json         ← Seule dépendance : web-push
├─ api/
│  ├─ extract.js        ← Endpoint principal : extraction, vision, idées, traduction
│  ├─ schedule-push.js  ← Planifie un push différé via QStash
│  ├─ send-push.js      ← Appelé par QStash, envoie le push (protégé par SEND_SECRET)
│  └─ cancel-push.js    ← Annule un push planifié
├─ supabase/
│  ├─ 0001_mise_prefs.sql  ← Table des contenus rattachés au compte (RLS incluse)
│  ├─ 0002_mise_essais.sql ← Compteur des essais sans compte (/essai)
│  └─ 0003_mise_plafonds.sql ← Plafonds d'utilisation, partages lisibles par leur lien seulement
├─ PROJECT_CONTEXT.md   ← Documentation de référence (architecture détaillée)
└─ README.md            ← ce fichier
```

---

## 🚀 Déploiement (Vercel — recommandé)

> **Migration à appliquer une fois** : coller `supabase/0001_mise_prefs.sql`
> dans Supabase → SQL Editor du projet mise. Sans elle, l'application marche,
> mais courses et menu de la semaine restent sur l'appareil. Le script est
> rejouable sans dommage.

1. **Fork / clone** ce dépôt sur GitHub.
2. Sur [Vercel](https://vercel.com) : **New Project** → importe le dépôt.  
   Aucun framework à configurer : Vercel sert `index.html` en statique et détecte `api/*.js` comme fonctions serverless automatiquement.
3. Dans **Settings → Environment Variables**, ajoute :

| Variable | Obligatoire | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | ✅ | Clé API [console.anthropic.com](https://console.anthropic.com) |
| `SUPABASE_URL` | ✅ | URL de ton projet Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Clé service role Supabase |
| `VAPID_PUBLIC_KEY` | ✅ | Clé VAPID publique (notifications push) |
| `VAPID_PRIVATE_KEY` | ✅ | Clé VAPID privée |
| `SEND_SECRET` | ✅ | Secret partagé pour sécuriser `/api/send-push` |
| `QSTASH_URL` | ✅ | URL QStash (Upstash) pour les pushs différés |
| `QSTASH_TOKEN` | ✅ | Token QStash |
| `PUBLIC_BASE_URL` | ✅ | URL de production (ex. `https://mise.vercel.app`) |
| `YOUTUBE_API_KEY` | ⚙️ optionnel | YouTube Data API v3 (enrichit la description) |
| `PEXELS_API_KEY` | ⚙️ optionnel | Photo de plat de secours si aucune og:image |
| `ALLOWED_ORIGINS` | ⚙️ optionnel | Restreindre les origines autorisées à appeler l'API |
| `MISE_PLAFOND_<TYPE>_GRATUIT` / `_PREMIUM` | ⚙️ optionnel | Plafonds « heure,24 h,30 jours » par compte, ex. `MISE_PLAFOND_RECETTE_GRATUIT=8,10,40`. Types et valeurs par défaut : `api/_garde.js` |
| `MISE_PLAFOND_<TYPE>_TOTAL` / `_IP` | ⚙️ optionnel | Plafond par 24 h, tous comptes confondus / par adresse (comptes gratuits) |
| `PREMIUM_CODES` | ⚙️ optionnel | Codes d'accès premium (séparés par des virgules) |

4. **Deploy** — les pushs sur `main` déclenchent un redéploiement automatique.

---

## 🛠️ Développement local

```bash
# 1. Installer les dépendances
npm install

# 2. Installer la CLI Vercel (si ce n'est pas déjà fait)
npm i -g vercel

# 3. Lier au projet Vercel (récupère les variables d'environnement)
vercel link

# 4. Lancer en local (frontend statique + fonctions serverless)
vercel dev
```

> ⚠️ Ouvrir `index.html` directement via `file://` ne fonctionnera pas (les appels à `/api/extract` échoueront). Utilise impérativement `vercel dev`.

---

## 🤝 Contribuer

Les contributions sont les bienvenues !

1. **Fork** le dépôt et crée une branche : `git checkout -b feature/ma-fonctionnalite`
2. Respecte les conventions du projet (voir `PROJECT_CONTEXT.md`) :
   - Code et commentaires en **français**
   - **Aucun framework, aucun build** — tout le frontend reste dans `index.html` en vanilla JS
   - Toute chaîne visible doit exister en FR **et** EN dans le dictionnaire `STR`
   - Ne jamais casser le format JSON des recettes (contrat central entre toutes les couches)
3. **Commit** avec un message clair : `git commit -m "feat: description courte"`
4. Ouvre une **Pull Request** vers `main` avec une description des changements.

---

## ⚠️ Limites connues

- **Transcripts YouTube depuis datacenter** : YouTube peut bloquer les IPs Vercel. Fallback proposé : coller la description manuellement, ou utiliser Supadata.
- **Vidéos sans sous-titres** : rien à extraire automatiquement — le mode texte libre prend le relais.
- **Instagram / TikTok / Facebook** : couverture via Supadata ; les vidéos sans légende ni sous-titres restent difficiles.
- **Traduction en masse** : ~5–10 s par recette ; avec 50 recettes, compter plusieurs minutes (toast de progression affiché).
- **Deux appareils ouverts en même temps** : courses, menu et réglages se resynchronisent au retour dans l'app ; les recettes ajoutées ailleurs n'apparaissent qu'au rechargement.
- **`guide/`** : captures du guide d'installation iPhone, nettoyées (ni contacts ni applications). Les zones entourées sont données en pixels dans `scenesDuCas()` : changer une image oblige à revoir sa zone.
- **Page `/essai`** (liens TikTok, Instagram, YouTube) : même `index.html`, servi par un `rewrite` de `vercel.json`. Recette d'exemple intégrée, puis un import offert par appareil. La limite est tenue côté serveur par `supabase/0002_mise_essais.sql`, **à appliquer avant la mise en ligne** : sans elle, l'import offert est refusé (l'exemple marche quand même). Plafonds réglables dans Vercel : `MISE_ESSAIS_IP` (5 par adresse et par 24 h) et `MISE_ESSAIS_JOUR` (150 par 24 h, tous visiteurs confondus).
- **Plafonds** : tout appel payant passe d'abord par `compter()` (`api/_garde.js`), qui réserve en base (`mise_usage`). Sans la migration 0003, repli sur un compteur en mémoire, moins sûr : le journal le signale.
- **Texte venu d'ailleurs** : toujours `esc()` avant un `innerHTML`, attributs compris ; une recette partagée passe par `recettePartagee()`.
- **Tant que `supabase/0001_mise_prefs.sql` n'est pas appliqué**, courses et menu restent sur l'appareil : l'application le détecte (code `42P01`), le note une fois en console et continue sans erreur visible.

---

## 📄 Licence

Ce projet est sous licence **MIT**. Voir le fichier [LICENSE](LICENSE) pour plus de détails.

---

*Propulsé par [Claude (Anthropic)](https://anthropic.com) · [Supabase](https://supabase.com) · [Vercel](https://vercel.com) · [Supadata](https://supadata.ai)*
