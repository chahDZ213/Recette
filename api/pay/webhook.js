// api/pay/webhook.js — Webhook Stripe. À configurer dans le dashboard Stripe, UNE FOIS PAR MODE
// (le secret whsec_ du mode test ne vaut pas en live et inversement) :
//   Développeurs → Webhooks → Ajouter un endpoint → https://<domaine>/api/pay/webhook
//   Événements : checkout.session.completed, invoice.paid, invoice.payment_failed,
//                customer.subscription.updated, customer.subscription.deleted
// puis coller le secret (whsec_…) dans STRIPE_WEBHOOK_SECRET (Vercel).
// La signature exige le corps BRUT → bodyParser désactivé.
import { cors, getStripe, synchroniserAbonnement } from "./_lib.js";

export const config = { api: { bodyParser: false } };

// Mémoire courte des événements déjà traités (voir la note sur l'idempotence
// dans le handler). Bornée pour ne pas grossir indéfiniment.
const seen = new Set();
function remember(id) {
  seen.add(id);
  if (seen.size > 2000) { for (const k of seen) { seen.delete(k); if (seen.size <= 1000) break; } }
}

function rawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });

  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
  if (!stripe || !secret) return res.status(500).json({ error: "Webhook non configuré (STRIPE_WEBHOOK_SECRET manquante)" });

  let event;
  try {
    const buf = await rawBody(req);
    event = stripe.webhooks.constructEvent(buf, req.headers["stripe-signature"] || "", secret);
  } catch (e) {
    console.error("pay/webhook signature:", e && e.message);
    return res.status(400).json({ error: "Signature invalide" });
  }

  /* Idempotence : on n'écrit jamais qu'un ÉTAT, relu chez Stripe à l'instant.
     Rejouer un événement, ou les recevoir dans le désordre, donne donc le même
     résultat. `seen` n'évite que le travail inutile. */
  if (seen.has(event.id)) return res.status(200).json({ received: true, duplicate: true });

  try {
    const o = event.data.object;
    const id = (v) => (typeof v === "string" ? v : (v && v.id) || null);
    let sub = null, extra;
    if (event.type === "checkout.session.completed") {
      if (o.metadata && o.metadata.app === "mise") { sub = id(o.subscription); extra = { stripe_session_id: o.id }; }
    } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      // l'abonnement a changé de place dans la facture avec les versions récentes de l'API
      const parent = o.parent && o.parent.subscription_details;
      sub = id(o.subscription) || id(parent && parent.subscription);
    } else if (event.type.startsWith("customer.subscription.")) {
      if (o.metadata && o.metadata.app === "mise") sub = o.id;
    }
    if (sub) await synchroniserAbonnement(stripe, sub, extra);
  } catch (e) {
    /* 500 : Stripe renverra l'événement, pendant trois jours. Répondre « reçu »
       ici, c'était perdre l'activation de quelqu'un qui vient de payer. */
    console.error("pay/webhook traitement:", event.type, e && e.message);
    return res.status(500).json({ error: "Traitement à reprendre" });
  }
  remember(event.id);
  return res.status(200).json({ received: true });
}
