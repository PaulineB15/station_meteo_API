import express from 'express'
import { MongoClient } from 'mongodb';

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

// Collection des mesures (le nom doit être celui affiché dans Atlas)
const mesures = db.collection('mesures');

// Routes de l'API
app.get('/api/sante', (req, res) => {
  res.json({ statut: 'ok' });
});

// GET /api/mesures/derniere : la mesure la plus récente
// ⚠️ Doit rester AVANT la future route /api/mesures/:id
app.get('/api/mesures/derniere', async (req, res, next) => {
  try {
    // On trie du plus récent au plus ancien et on garde le premier document
    const mesure = await mesures.findOne({}, { sort: { instant_mesure: -1 } });

    if (!mesure) {
      return res.status(404).json({ erreur: 'Aucune mesure enregistrée' });
    }
    res.json(mesure);
  } catch (erreur) {
    next(erreur); // Sera géré par le gestionnaire d'erreurs commun
  }
});

// Démarrage du serveur
const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Serveur démarré sur http://localhost:${port}`);
});