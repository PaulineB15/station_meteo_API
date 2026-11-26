import express from 'express'
import { MongoClient } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';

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

// Démarrage du serveur
const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Serveur démarré sur http://localhost:${port}`);
});