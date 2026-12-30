# Architecture locale

Express écoute sur la boucle locale et conserve les contrôles Host, Origin et Sec-Fetch-Site. Ne pas exposer les ports sur Internet. Tout processus du compte local peut potentiellement accéder aux documents. Vite exclut les secrets, le dossier privé et les fichiers SQLite. Conserver FLOW_DATA hors de la racine publique.

## Données

Le navigateur garde les clés localStorage v1 et les sauvegardes JSON. Le profil de secours privé peut compléter les champs vides. Les corrections restent prioritaires. Le serveur conserve une copie du profil et des dossiers dans SQLite. La révision précédente prévient l’écrasement silencieux par un autre onglet. Le CV PDF est contrôlé avec pdf-lib et son empreinte est comparée aux campagnes.

Les migrations versionnées de server/store.ts utilisent BEGIN IMMEDIATE après une copie privée par VACUUM INTO. Le schéma distingue les annonces, dossiers, versions de lettres et profils, campagnes, tâches, tentatives et transitions. Les tables v1 restent conservées. Les anciens verrous web sont repris comme incertains. Le [guide de reprise](SESSIONS.md) décrit le retour arrière, les limites de confidentialité et la neutralisation hors ligne.

## Collecte et classement

server/collect.ts sérialise par fournisseur, enregistre le curseur et détecte les réponses répétées. Les affectations employeur ne permettent pas de définir une URL de requête libre. server/public.ts vérifie licence et hôte, lit les CSV en flux et traite les alertes EML sans rendre le HTML. server/details.ts complète progressivement les descriptions. server/discovery.ts calcule les scores après collecte et enregistre un instantané. Les pages suivantes réutilisent l’ordre enregistré.

Les communes de la région 11 proviennent de l’[API Découpage administratif](https://geo.api.gouv.fr/communes?codeRegion=11&fields=nom,codeDepartement) du 6 décembre 2026 sous Licence Ouverte. Les homonymes sans département certain restent régionaux. Les [autres sources](SOURCES.md) ont des règles d’accès distinctes.

## Exécution

server/schedule.ts sélectionne une règle échue avec un bail. Il prépare les dossiers avec la version de profil approuvée. La génération tourne en série, avec 2 000 tâches en attente au maximum. Le cache Claude dépend du modèle et du corps de requête, profil, consignes et offre compris. Les lettres terminées sont publiées par curseur. L’interface applique les lettres aux brouillons correspondants sans remplacer les textes existants. Un appel IA interrompu peut avoir été facturé avant mise en cache.

POST /api/queue valide chaque élément, affecte des groupes de 50 et renvoie la campagne. Les anciens appels de simulation sans identifiant de requête reçoivent uniquement le nombre. Les tâches SMTP et web ont une identité partagée par référence pour cet espace mono-candidat. Les spontanées ont une identité par employeur normalisé avec délai minimum. Les réservations, le quota glissant et le journal utilisent des transactions SQLite. Le serveur conserve l’intention avant saisie, pièce, navigation, clic final et SMTP. L’expiration du bail autorise la reprise uniquement sans exposition possible. Les refus SMTP documentés, la phase de connexion et les réponses temporaires sont distingués des pertes de réponse après transmission.

GET /api/events?after= renvoie jusqu’à 200 transitions et les dossiers concernés. Le suivi React est détachable. Le diagnostic JSON contient les phases, codes, temps relatifs et identifiants de corrélation. Les documents et les textes des pages ne sont pas journalisés.

## Navigateur et extension

Le serveur Playwright ouvre un contexte neuf. Le parcours vérifie l’origine et la référence, l’autorisation des URL et la présence des pièces. Une confirmation automatique nécessite une nouvelle réponse POST réussie sur la référence autorisée et un signal visible du portail. L’extension MV3 conserve activeTab, scripting et storage. Elle partage extension/fields.js et reste manuelle. Aucune protection de site ni demande de consentement n’est contournée.
