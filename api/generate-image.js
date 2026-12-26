// api/generate-image.js — Génération d'une photo IA pour une recette (OpenAI Images) + upload Supabase Storage.
// Reçoit { recipeId, title, imageQuery, ingredients }, renvoie { url } (URL publique Storage).
// Protections : méthode POST, ALLOWED_ORIGINS, plafonds par compte (_garde.js), JWT Supabase obligatoire (l'upload se fait avec le JWT
// de l'utilisateur : les policies Storage garantissent qu'il n'écrit que dans gen/{son_uid}/).
// La clé OpenAI ne vit que côté serveur. Modèle et qualité pilotés par IMAGE_MODEL / IMAGE_QUALITY.
export const maxDuration = 60;

import { SB_URL, SB_ANON as SB_KEY, origineRefusee, utilisateur, estPremium, compter, rendre, reprise, messagePlafond } from "./_garde.js";

const BUCKET = "recipe-images";

async function openaiImage(prompt, model, quality) {
  const r = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      authorization: "Bearer " + process.env.OPENAI_API_KEY,
      "content-type": "application/json",
    },
    // output_compression : recompression WebP par OpenAI (0-100). ~55 vise 150-250 Ko par image
    // (sans lui : ~1,1 Mo). Ajustable via IMAGE_COMPRESSION sans toucher au code.
    body: JSON.stringify({
      model, prompt, size: "1024x1024", quality,
      output_format: "webp",
      output_compression: Math.min(100, Math.max(0, parseInt(process.env.IMAGE_COMPRESSION || "55", 10) || 55)),
    }),
  });
  if (!r.ok) {
    const err = new Error("openai " + r.status);
    err.status = r.status;
    err.body = (await r.text()).slice(0, 500);
    throw err;
  }
  const d = await r.json();
  const b64 = d.data && d.data[0] && d.data[0].b64_json;
  if (!b64) throw new Error("openai: réponse sans image");
  return { buf: Buffer.from(b64, "base64"), usage: d.usage || null };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });

  if (origineRefusee(req)) return res.status(403).json({ error: "Origine non autorisée" });

  // compte obligatoire ; le jeton sert aussi à l'envoi dans Storage
  const jwt = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const userId = await utilisateur(req);
  if (!userId) return res.status(401).json({ error: "Session invalide ou expirée" });

  if (!process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: "Génération d'images non configurée (OPENAI_API_KEY manquante)" });
  }

  const body = req.body || {};
  const recipeId = typeof body.recipeId === "string" ? body.recipeId.slice(0, 80) : "";
  const title = typeof body.title === "string" ? body.title.slice(0, 200).trim() : "";
  const imageQuery = typeof body.imageQuery === "string" ? body.imageQuery.slice(0, 120).trim() : "";
  const ingredients = Array.isArray(body.ingredients)
    ? body.ingredients.filter((x) => typeof x === "string").slice(0, 5).map((x) => x.slice(0, 60))
    : [];
  if (!/^[a-zA-Z0-9-]{6,80}$/.test(recipeId)) return res.status(400).json({ error: "recipeId invalide" });
  if (!title) return res.status(400).json({ error: "titre manquant" });

  const premium = await estPremium(userId);
  const place = { type: "photo", userId, premium };
  const motif = await compter(req, place);
  if (motif) {
    const quand = await reprise(motif, place);
    return res.status(429).json({ code: "plafond", motif, reprise: quand, error: messagePlafond(motif, premium, body.lang === "en", quand) });
  }

  const model = process.env.IMAGE_MODEL || "gpt-image-2";
  const quality = process.env.IMAGE_QUALITY || "low";
  const prompt =
    `Professional food photography of ${title}` +
    (imageQuery ? ` (${imageQuery})` : "") +
    (ingredients.length ? `, featuring ${ingredients.join(", ")}` : "") +
    ". Natural light, appetizing plating on a beautiful dish, realistic, shallow depth of field, premium but authentic home-cooked look. No text, no hands, no people.";

  let facturee = false;
  try {
    // 1 retry sur erreur transitoire (429 / 5xx)
    let img;
    try {
      img = await openaiImage(prompt, model, quality);
    } catch (e) {
      if (e.status === 429 || (e.status >= 500 && e.status < 600)) {
        await new Promise((r2) => setTimeout(r2, 2500));
        img = await openaiImage(prompt, model, quality);
      } else throw e;
    }

    facturee = true;

    // upload Storage avec le JWT de l'utilisateur (policies : uniquement gen/{son_uid}/…)
    const path = `gen/${userId}/${recipeId}/${Date.now()}.webp`;
    const up = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${path}`, {
      method: "POST",
      headers: { apikey: SB_KEY, authorization: "Bearer " + jwt, "content-type": "image/webp" },
      body: img.buf,
    });
    if (!up.ok) {
      console.error("photo: Storage", up.status, (await up.text()).slice(0, 300));
      return res.status(502).json({ error: "Échec de la sauvegarde de l'image" });
    }
    return res.status(200).json({
      url: `${SB_URL}/storage/v1/object/public/${BUCKET}/${path}`,
    });
  } catch (e) {
    console.error("photo:", e.status || "", String(e.body || e.message || e).slice(0, 300));   // au journal, pas au client
    if (!facturee) await rendre(req, place);
    // 422 : refusée par le modèle, inutile de redemander la même
    if (e.status === 400) return res.status(422).json({ error: "Cette photo ne peut pas être générée" });
    return res.status(503).json({ error: "La génération d'image a échoué, réessaie dans un instant" });
  }
}
