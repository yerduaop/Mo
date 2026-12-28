# Mon argent — version 100 % téléphone

Application web installable (PWA) : **aucun ordinateur, aucun serveur à toi**.
Les calculs se font dans l'iPhone, les données sont stockées dans l'iPhone (IndexedDB),
et seul l'appel à l'API Powens (lecture seule) sort de l'appareil.

## Contenu

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css` | l'écran |
| `app.js` | stockage local, catégorisation, agrégats, vues, synchro Powens, sauvegarde |
| `rules.js` | règles de catégorisation par mots-clés (modifiable) |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | installation sur l'écran d'accueil et ouverture hors ligne |

Aucune dépendance, aucun build : ce sont des fichiers statiques.

## Mise en ligne (une seule fois)

Un iPhone ne peut installer une PWA que depuis une adresse **HTTPS**. Il faut donc déposer ces fichiers
sur un hébergement statique gratuit (GitHub Pages, Cloudflare Pages, Netlify…). Seul le *code* y est hébergé :
aucune donnée bancaire n'y transite, l'hébergeur ne voit jamais tes opérations.

Exemple GitHub Pages : créer un dépôt contenant ces fichiers à la racine → Settings → Pages → branche `main`.
L'adresse obtenue (`https://<compte>.github.io/<depot>/`) est celle de ton appli.

## Installation sur l'iPhone

1. Ouvre l'adresse dans **Safari** → Partager → **Sur l'écran d'accueil**.
2. Ouvre l'appli depuis l'icône. « Essayer avec des données fictives » permet de tout tester.

## Relier la Société Générale

1. Sur console.powens.com (faisable depuis le téléphone) : crée un domaine et une application cliente,
   active le connecteur Société Générale, et déclare comme **URL de retour** l'adresse exacte de ton appli.
2. Dans l'appli : ⚙︎ → saisis domaine, client ID et client secret → **Relier ma banque**.
   Le secret sert une fois à obtenir ton jeton d'accès et n'est pas conservé.
3. Choisis Société Générale et valide dans ton appli SG.
4. Reviens dans « Mon argent » → ⚙︎ → **Synchroniser**. (Sur iPhone, le retour de Powens peut s'ouvrir dans
   Safari plutôt que dans l'appli installée : c'est normal, il suffit de rouvrir l'appli.)

La DSP2 impose de re-valider l'accès environ tous les 180 jours : ⚙︎ → Gérer / re-valider mes connexions.

## À savoir

- **Sauvegarde** : supprimer l'icône de l'écran d'accueil efface les données. ⚙︎ → Exporter une sauvegarde
  (le jeton Powens n'est jamais inclus dans le fichier).
- **Code de verrouillage** : ⚙︎ → Protéger par un code. Les données stockées (opérations, budget, jeton Powens) sont alors
  chiffrées en AES-256 avec une clé dérivée du code ; il est demandé à l'ouverture et après 2 minutes en arrière-plan.
  Code oublié = données perdues, sauf sauvegarde. Attention : le fichier de sauvegarde exporté, lui, n'est pas chiffré.
- **Sécurité** : le jeton Powens (lecture seule, aucun virement possible) est stocké dans l'appli ;
  la protection est celle de ton iPhone (code / Face ID). Une politique CSP limite les appels réseau à `*.biapi.pro`.
- **Catégories** : touche une opération pour changer son thème ; « Appliquer à toutes les opérations… » crée une règle durable.
- **Mise à jour du code** : change `VERSION` dans `sw.js` à chaque nouvelle version déployée.

## Ce qui a été vérifié

- Le parcours complet (liaison, retour de la page Powens, synchro paginée, reclassement, budget, sauvegarde)
  a été testé dans un iPhone émulé avec une API Powens simulée.
- L'API Powens réelle autorise bien les appels directs depuis un navigateur (en-têtes CORS vérifiés sur `demo.biapi.pro`).
- Pas encore testé : la liaison avec un vrai compte Société Générale, faute d'identifiants Powens.
