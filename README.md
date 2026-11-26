# API REST — Station météo du projet « Cité Météo »

API REST développée en **Node.js (Express)** qui lit, filtre, agrège et enregistre les mesures météo
stockées dans **MongoDB Atlas**.

Les mesures proviennent de la borne **SenseCAP S2120**. L'API est le point d'accès à ces mesures pour le
**tableau de bord** du projet Cité Météo.

## Architecture et technologies

| Élément | Choix |
|---|---|
| Runtime | Node.js **20.6 ou plus** (support natif de `--env-file` et `--watch`) |
| Framework HTTP | Express 5 (`express`) |
| Base de données | MongoDB Atlas, via le driver officiel Node.js (`mongodb`) |
| Sécurité navigateur | CORS (`cors`), restreint à l'origine du tableau de bord |
| Tests manuels | Fichier `api.http` (extension REST Client de VS Code) |

```
Client (tableau de bord, REST Client…)
   │  requête HTTP
   ▼
API Express (server.js) ── lit / écrit ──▶ MongoDB Atlas
   │                                        base station_meteo
   ▼                                        collections mesures et journaux
réponse JSON + code de statut
```

## Installation et configuration

### 1. Prérequis

- Node.js 20.6 ou supérieur ;
- un accès au cluster MongoDB Atlas contenant la base `station_meteo` (collections `mesures` et `journaux`) ;
- votre adresse IP autorisée dans Atlas (**Security → Network Access → Add Current IP Address**).

### 2. Installer les dépendances

```bash
npm install
```

### 3. Configurer les variables d'environnement

Copiez `.env.example` en `.env` à la racine du projet, puis complétez-le.
**`.env` est listé dans `.gitignore` et ne doit jamais être versionné.**

```
PORT=3000
MONGODB_URI=mongodb+srv://api:<MOT_DE_PASSE>@<CLUSTER>.mongodb.net/
MONGODB_BASE=station_meteo
CORS_ORIGINE=http://localhost:5173
```

| Variable | Rôle |
|---|---|
| `PORT` | Port d'écoute de l'API (3000 par défaut) |
| `MONGODB_URI` | Chaîne de connexion Atlas (Atlas → **Connect** → **Drivers**) |
| `MONGODB_BASE` | Nom de la base : `station_meteo` |
| `CORS_ORIGINE` | Adresse du tableau de bord autorisé à appeler l'API depuis un navigateur |

**Sécurité Atlas :** l'utilisateur `api` dispose uniquement du rôle `readWrite` sur la base `station_meteo`.

### 4. Créer l'index unique (une seule fois)

Le couple `(reference_capteur, instant_mesure)` doit être unique : c'est MongoDB qui bloque les doublons.
Dans Atlas : collection `mesures` → onglet **Indexes** → **Create Index** :

```json
{ "reference_capteur": 1, "instant_mesure": 1 }
```

en cochant **Create unique index**.

### 5. Lancer le serveur

```bash
npm run dev    # développement : redémarre à chaque sauvegarde
npm start      # production
```

Le serveur démarre par défaut sur http://localhost:3000. Au démarrage, il affiche
`Connecté à MongoDB Atlas !` puis `Serveur démarré sur http://localhost:3000`.
S'il ne peut pas joindre Atlas (IP non autorisée, réseau bloqué), il s'arrête avec un message d'erreur.

## Routes de l'API

Toutes les routes répondent en **JSON**. Les dates (`instant_mesure`, `date_evenement`) sont attendues et
renvoyées en **UTC**, au format ISO 8601 (ex. `2026-11-25T21:33:43.620Z`).

| Méthode | Route | Description | Codes |
|---|---|---|---|
| GET | `/api/sante` | Vérifie que le serveur est actif | 200 |
| GET | `/api/mesures/derniere` | La mesure la plus récente | 200, 404 |
| GET | `/api/mesures` | Les mesures d'une période (`?debut=…&fin=…&limite=…`), de la plus récente à la plus ancienne | 200, 400 |
| GET | `/api/mesures/statistiques` | Minimum, maximum et moyenne de la température, de l'humidité et du vent sur une période (`?debut=…&fin=…`) | 200, 400 |
| GET | `/api/mesures/:id` | Une mesure précise, à partir de son identifiant MongoDB (24 caractères hexadécimaux) | 200, 400, 404 |
| POST | `/api/mesures` | Valide et enregistre une nouvelle mesure | 201, 400, 409 |
| GET | `/api/journaux` | Les entrées du journal technique, des plus récentes aux plus anciennes (filtre `?type_evenement=…`) | 200, 400 |

### Paramètres de période et de limite

| Paramètre | Format | Règle |
|---|---|---|
| `debut` | date ISO (ex. `2026-11-25T00:00:00Z`) | borne **incluse** ; facultatif |
| `fin` | date ISO (ex. `2026-11-25T23:59:59Z`) | borne **incluse** ; facultatif ; doit être postérieure à `debut` |
| `limite` | entier | de 1 à 1000, **100 par défaut** (`/api/mesures` et `/api/journaux`) |

- Une période sans mesure renvoie `200` avec une liste vide `[]`
  (ou `{"nombre_mesures": 0}` pour les statistiques) : ce n'est pas une erreur.
- Un paramètre mal formé renvoie `400`, jamais `500`.

### Exemple : `GET /api/mesures/statistiques?debut=2026-11-25T00:00:00Z&fin=2026-11-25T23:59:59Z`

```json
{
  "periode": { "debut": "2026-11-25T00:00:00Z", "fin": "2026-11-25T23:59:59Z" },
  "nombre_mesures": 24,
  "temperature": { "min": 4.2, "max": 9.8, "moyenne": 6.71 },
  "humidite": { "min": 78, "max": 98, "moyenne": 90.04 },
  "vent_vitesse": { "min": 0.3, "max": 3.9, "moyenne": 1.62 }
}
```

Les moyennes sont arrondies à 2 décimales. Le calcul utilise un pipeline `aggregate` (`$match` puis
`$group`) : on obtient les mêmes chiffres dans Atlas (onglet **Aggregations**) avec le même pipeline.

## Règles métier et validation (`POST /api/mesures`)

Conformément au dictionnaire de données du projet.

### Champs obligatoires

| Champ | Règle |
|---|---|
| `reference_capteur` | 16 caractères hexadécimaux (DevEUI) |
| `instant_mesure` | date et heure ISO 8601 **avec fuseau** (`Z` ou `+01:00`), enregistrée en UTC |
| `payload_brut` | chaîne hexadécimale, 500 caractères maximum |

Si l'un d'eux est absent ou invalide :

- la mesure **n'est pas enregistrée** ;
- l'API répond **400** en indiquant le champ en cause ;
- l'incident est tracé dans la collection `journaux` avec `type_evenement: "PAYLOAD_REJETE"`.

### Grandeurs facultatives

| Grandeur | Type | Plage |
|---|---|---|
| `temperature` | décimal | -40 à 85 °C |
| `humidite` | entier | 0 à 100 % |
| `pression_atmospherique` | décimal | 300 à 1100 hPa |
| `vent_vitesse` | décimal | 0 à 60 m/s |
| `vent_direction` | entier | 0 à 359 ° |
| `rafale_max` | décimal | 0 à 60 m/s |
| `precipitation` | décimal | 0 à 240 mm/h |
| `pluie_cumul` | décimal | 0 ou plus (mm) |
| `luminosite` | entier | 0 à 200 000 lux |
| `indice_uv` | décimal | 0 à 15 |
| `niveau_batterie` | entier | 0 à 100 % |
| `qualite_signal` | entier | -150 à 0 dBm |

Une grandeur **d'un mauvais type ou hors plage est retirée** du document, mais la mesure reste enregistrée.
La réponse `201` liste les grandeurs retirées dans `grandeurs_ignorees`.
Un champ qui n'est pas dans le dictionnaire est ignoré.

### Doublons

Le couple `(reference_capteur, instant_mesure)` est unique (index unique MongoDB). Toute tentative
d'insertion en double renvoie **409 Conflict**, sans créer de second document.

### Exemple de réponse 201

En-tête `Location: /api/mesures/6b075437fe5969ad17620f20`

```json
{
  "reference_capteur": "9B85D927590B5B28",
  "instant_mesure": "2026-11-26T11:00:00.000Z",
  "payload_brut": "01010A5B0001C86160000902007E00000000278C",
  "temperature": 8.4,
  "_id": "6b075437fe5969ad17620f20",
  "grandeurs_ignorees": ["humidite", "pression_atmospherique"]
}
```

## Journal technique (`journaux`)

Chaque rejet de mesure crée un document :

```json
{
  "type_evenement": "PAYLOAD_REJETE",
  "date_evenement": "2026-11-26T11:09:07.380Z",
  "champ": "payload_brut",
  "message": "payload_brut est obligatoire : chaîne hexadécimale de 500 caractères maximum",
  "donnees_recues": { "...": "le corps reçu, tel quel" }
}
```

`GET /api/journaux?type_evenement=PAYLOAD_REJETE` renvoie uniquement les rejets.

## Codes de statut et format des erreurs

L'API renvoie toujours un objet JSON clair, **sans pile d'appels ni information sensible**.

| Code | Signification | Exemples |
|---|---|---|
| 200 | OK | Lecture réussie |
| 201 | Created | Mesure créée (avec en-tête `Location`) |
| 400 | Bad Request | Identifiant mal formé, date ou limite invalide, champ obligatoire manquant, JSON mal formé |
| 404 | Not Found | Mesure introuvable, aucune mesure en base, route inexistante |
| 409 | Conflict | Mesure déjà enregistrée (doublon) |
| 500 | Internal Server Error | Erreur serveur imprévue : message générique uniquement, le détail est écrit dans le terminal du serveur |

Paramètre de requête invalide :

```json
{
  "erreur": "Paramètre \"limite\" invalide : entier entre 1 et 1000 attendu",
  "champ": "limite"
}
```

Mesure rejetée (`POST /api/mesures`) :

```json
{
  "erreur": "Mesure rejetée",
  "champ": "payload_brut",
  "message": "payload_brut est obligatoire : chaîne hexadécimale de 500 caractères maximum"
}
```

Erreur serveur :

```json
{ "erreur": "Erreur interne du serveur" }
```

## Tester l'API avec `api.http`

Le fichier `api.http` à la racine recense une requête pour **chaque route** et **chaque cas d'erreur**
(400, 404, 409).

1. Installer l'extension **REST Client** dans VS Code.
2. Lancer le serveur avec `npm run dev`.
3. Ouvrir `api.http` et cliquer sur **Send Request** au-dessus de la requête souhaitée.

Pour la requête `GET /api/mesures/:id` (200), remplacer l'identifiant par celui d'une mesure existante,
renvoyé par `/api/mesures/derniere`.