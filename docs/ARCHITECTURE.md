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

Le schéma v5 ajoute campaigns.parallelism, de 1 à 3, avec la valeur 1 pour les campagnes existantes et pour les appels sans réglage. La réservation compte les propriétaires dans la même transaction que l’attribution des baux. Un lot web à la fois utilise plusieurs contextes Chrome indépendants. SMTP et les simulations partagent une place séparée, en série. Les fenêtres laissées au candidat réduisent la capacité disponible sur les quatre places Chrome. La file continue de vérifier les baux et les échéances pendant cette attente.

GET /api/live diffuse des instantanés locaux par Server-Sent Events. Le navigateur mesure les contrôles au moment des actions. Le serveur valide les rectangles normalisés et transmet des catégories de champs connues, des étapes, les identifiants numériques et les états. Il exclut les libellés de page, les valeurs, les captures et les URL. Les noms d’entreprise viennent de la file existante. Les repères ne reçoivent ni clic ni focus. Les vues lentes se resynchronisent sur le dernier état. Les 24 dernières actions de chaque parcours et jusqu’à trois parcours terminés restent en mémoire, avec expiration après deux minutes pour les parcours terminés. Le redémarrage vide ces vues. L’historique SQLite reste indépendant.

## Navigateur et extension

Le serveur Playwright ouvre un contexte neuf. Le parcours vérifie l’origine et la référence, l’autorisation des URL et la présence des pièces. Une confirmation automatique nécessite une nouvelle réponse POST réussie sur la référence autorisée et un signal visible du portail. L’extension MV3 partage `extension/fields.js` avec le moteur isolé. Le préremplissage ponctuel par le bouton de l’extension reste manuel.

Un aller-retour HTTP vérifie la connexion du script local et du service worker. Chaque tâche nécessite aussi un accusé de démarrage avant de créer un onglet. Pour le relais automatique, la file exige une destination déjà autorisée, une panne technique avant toute saisie et une tâche sans exposition ni envoi engagé. Elle conserve le même propriétaire, le même CV et la même référence pendant le changement de navigateur. Les refus HTTP, limitations, contrôles et redirections non autorisées ne déclenchent aucun relais.

Les deux moteurs réutilisent les réponses enregistrées. Pour certains libellés inconnus, Claude peut classer au plus deux libellés par moteur et par dossier parmi des champs de contact prédéfinis. Une liste fermée de mots filtre les libellés avant l’appel. Le profil, les réponses et le contenu du CV restent exclus de cette demande. Les valeurs sont toujours extraites du dossier validé. Un résultat incohérent, une limite de budget ou une panne laisse le champ à vérifier.

Pour un lot SmartRecruiters, le script isolé de l’application locale ouvre un flux SSE sur `/api/chrome/events`. La sélection explicite lie l’onglet local et les destinations vérifiées au lot. Le serveur recoupe de nouveau la publication avec l’API avant de lancer chaque dossier. Le service worker crée un onglet par formulaire, limite les injections au document de la publication et vérifie l’adresse avant chaque action. La permission webRequest sert à observer les statuts HTTP sur jobs.smartrecruiters.com. L’extension ne modifie pas les requêtes et ne lit ni leur corps ni les cookies.

Le serveur vérifie l’origine, la connexion, le ticket éphémère, l’ordre des opérations et l’adresse exacte sur `/api/chrome/step`. Chaque opération sensible repasse par les contrôles de la file, notamment la révision du dossier, le profil et l’empreinte du CV. La pièce demandée passe en mémoire jusqu’au document cible. Les gestes de suivi excluent le texte et les valeurs. Le dernier clic exige une autorisation distincte et les pièces vérifiées. Après le début de l’envoi, une déconnexion ou une preuve incomplète produit un état incertain. Aucun repli automatique sur un autre navigateur en cas de refus. Les demandes de consentement et contrôles de sécurité restent manuels.

## Schéma v8 et contrôles

Les migrations v6 à v8 ajoutent les permissions par URL exacte et échéance, des tableaux facultatifs désactivés et les archives PDF identifiées par leur empreinte. La migration conserve les lignes existantes. La réconciliation archive les états précédents dans les versions privées de documents. Le rétablissement des données d’un autre onglet exige une action explicite.

Le contrôle préalable examine les dossiers de la révision synchronisée. Les propositions d’autorisation expirent après dix minutes, ou trente minutes pour lire les notices de RecruitmentPlatform. Le serveur limite les destinations dérivées aux références et hôtes compatibles. La vérification BPCE rapproche la référence et le lien du dernier catalogue complet. La mise en file revalide les critères et les contrôles de campagne restent actifs à chaque étape. Un doute après exposition impose une vérification.

Sur BPCE RecruitmentPlatform, la deuxième URL autorisable est celle du formulaire BPCE avec les mêmes paramètres et le même identifiant de poste. POST /api/bpce/notices ouvre une session Chrome vierge en lecture seule. La prévisualisation lie un identifiant à usage unique à la révision, aux dossiers sélectionnés et à l’empreinte des deux questions et de leurs textes pendant trente minutes. Les réponses explicites sont conservées dans les tâches du lot. Elles ne deviennent pas des préférences du profil. Le navigateur vérifie les notices avant de remplir puis avant de reporter les réponses. Les contrôles des adresses exactes, de la référence et du CV sont renouvelés avant le clic final. Le statut confirmé exige une réponse POST réussie sur la même destination et un nouvel accusé visible reconnu.

Les relances référencent la tâche SMTP acceptée et ont une identité distincte par envoi initial. Elles conservent le même dossier, le destinataire, le profil validé et les contrôles de quota. L’instantané est vérifié à nouveau juste avant transmission. Le rapprochement de messagerie traite les en-têtes en mémoire sur demande. La confirmation d’une suggestion modifie le dossier et invalide toute relance en attente lors de la prochaine vérification.
