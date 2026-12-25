// api/cancel-push.js — annule un push planifié (si le minuteur est mis en pause / relancé / quitté).
import { origineRefusee, utilisateur } from "./_garde.js";

export const maxDuration = 15;

const QSTASH_URL = process.env.QSTASH_URL;
const QSTASH_TOKEN = process.env.QSTASH_TOKEN;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  if (origineRefusee(req)) return res.status(403).json({ error: "Origine non autorisée" });
  if (!(await utilisateur(req))) return res.status(401).json({ error: "Connexion requise" });
  try {
    const { id } = req.body || {};
    // Un identifiant, pas un chemin : « ../schedules/… » effacerait autre chose.
    if (typeof id !== "string" || !/^[\w-]{1,200}$/.test(id)) return res.status(400).json({ error: "id manquant" });
    await fetch(`${QSTASH_URL}/v2/messages/${id}`, {
      method: "DELETE",
      headers: { "Authorization": `Bearer ${QSTASH_TOKEN}` },
    });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(200).json({ ok: false });
  }
}
