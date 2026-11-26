import express from 'express'
import { MongoClient, ObjectId } from 'mongodb';
import cors from 'cors';

// Autorise le tableau de bord (une autre origine) à appeler l'API depuis le navigateur
app.use(cors({ origin: process.env.CORS_ORIGINE }));

// Création de l'application Express + MIDDLEWARES
const app = express();
app.use(express.json()); // Permet de lire le JSON envoyé dans le corps des requêtes (POST)


// Connexion à MongoDB(ATLAS) depuis Node.js
const client = new MongoClient(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000, // Abandonne après 5 secondes si Atlas ne répond pas
});

let db;

try {
  await client.connect(); // Ouvre la connexion vers Atlas
  db = client.db(process.env.MONGODB_BASE); // Sélectionne la base MongoDB "station_meteo"
  await db.command({ ping: 1 }); // Vérifie que la BDD répond bien
  console.log('Connecté à MongoDB Atlas !');
} catch (erreur) {
  console.error('Type :', erreur.name, '| Code :', erreur.code);
  console.error('Impossible de se connecter à MongoDB...');
  process.exit(1);
}

// Collection des mesures
const mesures = db.collection('mesures');
const journaux = db.collection('journaux');

// Routes de l'API
app.get('/api/sante', (req, res) => {
  res.json({ statut: 'ok' });
});

// GET /api/mesures/derniere : la mesure la plus récente
// ⚠️ Doit rester AVANT la future route /api/mesures/:id (étape 7)
app.get('/api/mesures/derniere', async (req, res, next) => {
  try {
    // On trie du plus récent au plus ancien et on garde le premier document
    const mesure = await mesures.findOne({}, { sort: { instant_mesure: -1 } });

    if (!mesure) {
      return res.status(404).json({ erreur: 'Aucune mesure enregistrée' });
    }
    res.json(mesure);
  } catch (erreur) {
    next(erreur);
  }
});

// GET /api/mesures : les mesures d'une période, les plus récentes d'abord
app.get('/api/mesures', async (req, res, next) => {
  try {
    const { debut, fin, limite } = req.query;
    const filtre = {};

    // Période : bornes incluses. Une date illisible renvoie 400, pas 500.
    if (debut !== undefined || fin !== undefined) {
      filtre.instant_mesure = {};

      if (debut !== undefined) {
        const dateDebut = new Date(debut);
        if (isNaN(dateDebut)) {
          return res.status(400).json({ erreur: 'Paramètre "debut" invalide : date ISO attendue (ex. 2026-11-25T00:00:00Z)' });
        }
        filtre.instant_mesure.$gte = dateDebut;
      }

      if (fin !== undefined) {
        const dateFin = new Date(fin);
        if (isNaN(dateFin)) {
          return res.status(400).json({ erreur: 'Paramètre "fin" invalide : date ISO attendue (ex. 2026-11-25T23:59:59Z)' });
        }
        filtre.instant_mesure.$lte = dateFin;
      }

      if (filtre.instant_mesure.$gte && filtre.instant_mesure.$lte
          && filtre.instant_mesure.$gte > filtre.instant_mesure.$lte) {
        return res.status(400).json({ erreur: 'Le paramètre "debut" doit être antérieur à "fin"' });
      }
    }

    // Limite : entier entre 1 et 1000, 100 par défaut
    let nombre = 100;
    if (limite !== undefined) {
      nombre = Number(limite);
      if (!Number.isInteger(nombre) || nombre < 1 || nombre > 1000) {
        return res.status(400).json({ erreur: 'Paramètre "limite" invalide : entier entre 1 et 1000 attendu' });
      }
    }

    const resultats = await mesures
      .find(filtre)
      .sort({ instant_mesure: -1 }) // les plus récentes d'abord
      .limit(nombre)
      .toArray();

    res.json(resultats);
  } catch (erreur) {
    next(erreur);
  }
});

// Lit les paramètres ?debut=...&fin=... et construit le filtre MongoDB.
// Renvoie { filtre } si tout va bien, ou { erreur } si un paramètre est mal formé.
function lirePeriode(query) {
  const { debut, fin } = query;
  const filtre = {};
  if (debut === undefined && fin === undefined) return { filtre };

  filtre.instant_mesure = {};
  if (debut !== undefined) {
    const dateDebut = new Date(debut);
    if (isNaN(dateDebut)) return { erreur: 'Paramètre "debut" invalide : date ISO attendue (ex. 2026-11-25T00:00:00Z)' };
    filtre.instant_mesure.$gte = dateDebut;
  }
  if (fin !== undefined) {
    const dateFin = new Date(fin);
    if (isNaN(dateFin)) return { erreur: 'Paramètre "fin" invalide : date ISO attendue (ex. 2026-11-25T23:59:59Z)' };
    filtre.instant_mesure.$lte = dateFin;
  }
  if (filtre.instant_mesure.$gte && filtre.instant_mesure.$lte && filtre.instant_mesure.$gte > filtre.instant_mesure.$lte) {
    return { erreur: 'Le paramètre "debut" doit être antérieur à "fin"' };
  }
  return { filtre };
}

// GET /api/mesures/statistiques : min, max et moyenne sur une période
// ⚠️ Doit rester AVANT /api/mesures/:id, sinon "statistiques" serait pris pour un identifiant
app.get('/api/mesures/statistiques', async (req, res, next) => {
  try {
    const { filtre, erreur } = lirePeriode(req.query);
    if (erreur) return res.status(400).json({ erreur });

    const [resultat] = await mesures.aggregate([
      { $match: filtre },
      {
        $group: {
          _id: null,
          nombre_mesures: { $sum: 1 },
          temperature_min: { $min: '$temperature' },
          temperature_max: { $max: '$temperature' },
          temperature_moyenne: { $avg: '$temperature' },
          humidite_min: { $min: '$humidite' },
          humidite_max: { $max: '$humidite' },
          humidite_moyenne: { $avg: '$humidite' },
          vent_vitesse_min: { $min: '$vent_vitesse' },
          vent_vitesse_max: { $max: '$vent_vitesse' },
          vent_vitesse_moyenne: { $avg: '$vent_vitesse' },
        },
      },
    ]).toArray();

    // Aucune mesure sur la période : pas d'erreur, mais rien à calculer
    if (!resultat) {
      return res.json({ periode: { debut: req.query.debut ?? null, fin: req.query.fin ?? null }, nombre_mesures: 0 });
    }

    const arrondi = (valeur) => (valeur === null ? null : Math.round(valeur * 100) / 100);
    res.json({
      periode: { debut: req.query.debut ?? null, fin: req.query.fin ?? null },
      nombre_mesures: resultat.nombre_mesures,
      temperature: { min: resultat.temperature_min, max: resultat.temperature_max, moyenne: arrondi(resultat.temperature_moyenne) },
      humidite: { min: resultat.humidite_min, max: resultat.humidite_max, moyenne: arrondi(resultat.humidite_moyenne) },
      vent_vitesse: { min: resultat.vent_vitesse_min, max: resultat.vent_vitesse_max, moyenne: arrondi(resultat.vent_vitesse_moyenne) },
    });
  } catch (erreur) {
    next(erreur);
  }
});

// GET /api/mesures/:id : une mesure précise
// ⚠️ Doit rester APRÈS /api/mesures/derniere, sinon "derniere" serait pris pour un identifiant
app.get('/api/mesures/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    // Un ObjectId MongoDB = exactement 24 caractères hexadécimaux
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
      return res.status(400).json({ erreur: 'Identifiant invalide : 24 caractères hexadécimaux attendus' });
    }

    const mesure = await mesures.findOne({ _id: new ObjectId(id) });

    if (!mesure) {
      return res.status(404).json({ erreur: `Aucune mesure avec l'identifiant ${id}` });
    }
    res.json(mesure);
  } catch (erreur) {
    next(erreur);
  }
});

// ------------------------------------------------------------------ POST /api/mesures

// Le dictionnaire de données : type et plage de chaque champ
const DICTIONNAIRE = {
  temperature:            { type: 'decimal', min: -40, max: 85 },
  humidite:               { type: 'entier',  min: 0,   max: 100 },
  pression_atmospherique: { type: 'decimal', min: 300, max: 1100 },
  vent_vitesse:           { type: 'decimal', min: 0,   max: 60 },
  vent_direction:         { type: 'entier',  min: 0,   max: 359 },
  rafale_max:             { type: 'decimal', min: 0,   max: 60 },
  precipitation:          { type: 'decimal', min: 0,   max: 240 },
  luminosite:             { type: 'entier',  min: 0,   max: 200000 },
  indice_uv:              { type: 'decimal', min: 0,   max: 15 },
  pluie_cumul:            { type: 'decimal', min: 0,   max: Infinity, facultatif: true },
};

// Contrôle le corps reçu. Renvoie { mesure } si tout est valide,
// ou { champ, message } pour le PREMIER champ en cause.
function validerMesure(corps) {
  if (corps === null || typeof corps !== 'object' || Array.isArray(corps)) {
    return { champ: 'corps', message: 'Le corps doit être un objet JSON' };
  }

  // reference_capteur : texte de 16 caractères
  if (typeof corps.reference_capteur !== 'string' || corps.reference_capteur.length !== 16) {
    return { champ: 'reference_capteur', message: 'reference_capteur est obligatoire : texte de 16 caractères' };
  }

  // instant_mesure : date ISO valide, stockée en Date (UTC)
  const instant = typeof corps.instant_mesure === 'string' ? new Date(corps.instant_mesure) : null;
  if (!instant || isNaN(instant)) {
    return { champ: 'instant_mesure', message: 'instant_mesure est obligatoire : date ISO attendue (ex. 2026-11-25T21:00:00Z)' };
  }

  // On ne garde QUE les champs du dictionnaire (un champ inconnu est ignoré)
  const mesure = { reference_capteur: corps.reference_capteur, instant_mesure: instant };

  for (const [champ, regle] of Object.entries(DICTIONNAIRE)) {
    const valeur = corps[champ];

    if (valeur === undefined || valeur === null) {
      if (regle.facultatif) continue;
      return { champ, message: `${champ} est obligatoire` };
    }
    if (typeof valeur !== 'number' || !Number.isFinite(valeur)) {
      return { champ, message: `${champ} doit être un nombre` };
    }
    if (regle.type === 'entier' && !Number.isInteger(valeur)) {
      return { champ, message: `${champ} doit être un nombre entier` };
    }
    if (valeur < regle.min || valeur > regle.max) {
      const plage = regle.max === Infinity ? `${regle.min} ou plus` : `entre ${regle.min} et ${regle.max}`;
      return { champ, message: `${champ} hors plage : ${plage} attendu, ${valeur} reçu` };
    }
    mesure[champ] = valeur;
  }

  return { mesure };
}

app.post('/api/mesures', async (req, res, next) => {
  try {
    const { mesure, champ, message } = validerMesure(req.body);

    // 400 : mesure invalide → rien n'est inséré, mais le rejet est tracé dans journaux
    if (!mesure) {
      await journaux.insertOne({
        type: 'rejet_mesure',
        instant: new Date(),
        champ,
        message,
        donnees_recues: req.body,
      });
      return res.status(400).json({ erreur: message, champ });
    }

    try {
      const resultat = await mesures.insertOne(mesure);
      res.status(201)
        .location(`/api/mesures/${resultat.insertedId}`)
        .json({ _id: resultat.insertedId, ...mesure });
    } catch (erreur) {
      // 11000 = violation de l'index unique (reference_capteur + instant_mesure) : doublon
      if (erreur.code === 11000) {
        await journaux.insertOne({
          type: 'doublon',
          instant: new Date(),
          message: 'Mesure déjà enregistrée',
          reference_capteur: mesure.reference_capteur,
          instant_mesure: mesure.instant_mesure,
        });
        return res.status(409).json({ erreur: 'Cette mesure existe déjà (même capteur, même instant)' });
      }
      throw erreur;
    }
  } catch (erreur) {
    next(erreur);
  }
});

// GET /api/journaux : les événements tracés, les plus récents d'abord
// Filtre facultatif : ?type=rejet_mesure  ou  ?type=doublon
app.get('/api/journaux', async (req, res, next) => {
  try {
    const { type, limite } = req.query;
    const filtre = {};

    // Filtre sur le type d'événement : un seul texte non vide
    if (type !== undefined) {
      if (typeof type !== 'string' || type.trim() === '') {
        return res.status(400).json({ erreur: 'Paramètre "type" invalide : un type d\'événement attendu (ex. rejet_mesure, doublon)' });
      }
      filtre.type = type.trim();
    }

    // Limite : entier entre 1 et 1000, 100 par défaut
    let nombre = 100;
    if (limite !== undefined) {
      nombre = Number(limite);
      if (!Number.isInteger(nombre) || nombre < 1 || nombre > 1000) {
        return res.status(400).json({ erreur: 'Paramètre "limite" invalide : entier entre 1 et 1000 attendu' });
      }
    }

    const evenements = await journaux
      .find(filtre)
      .sort({ instant: -1 }) // les plus récents d'abord
      .limit(nombre)
      .toArray();

    res.json(evenements);
  } catch (erreur) {
    next(erreur);
  }
});

// ------------------------------------------------------------------ gestion des erreurs

// Route inconnue : 404 en JSON (au lieu de la page HTML d'Express)
app.use((req, res) => {
  res.status(404).json({ erreur: `Route inconnue : ${req.method} ${req.path}` });
});

// Gestionnaire d'erreurs commun : reçoit tout ce qui passe par next(erreur)
app.use((erreur, req, res, next) => {
  // JSON mal formé dans le corps (virgule en trop, guillemet manquant…) : faute du client
  if (erreur.type === 'entity.parse.failed') {
    return res.status(400).json({ erreur: 'Corps de requête invalide : JSON mal formé' });
  }

  // Tout le reste : on garde le détail dans le terminal, le client ne voit qu'un message générique
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} :`, erreur);
  res.status(500).json({ erreur: 'Erreur interne du serveur' });
});

// Démarrage du serveur
const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Serveur démarré sur http://localhost:${port}`);
});