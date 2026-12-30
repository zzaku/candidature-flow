# Sources et limites de la recherche

Les trois portails initiaux sont activés. Une ligne du registre associe un type de connecteur et l’identifiant public de l’employeur. Le registre ne prend aucune URL libre. Le contrôle de santé correspond à la dernière collecte. Un échec conserve la progression et les données précédentes, sans déclarer des offres closes. La prochaine recherche reprend le curseur. L’instantané est stable 24 h.

- [SmartRecruiters](https://developers.smartrecruiters.com/docs/endpoints) utilise limit, offset et totalFound. Le catalogue initial demande les postes en France.
- [Lever](https://github.com/lever/postings-api) utilise skip et limit. La première page courte termine la collecte.
- [Greenhouse](https://developers.greenhouse.io/job-board.html) publie la liste du tableau en un appel avec content.
- Les hôtes sont interrogés en série par fournisseur. Chaque passage sur un tableau est limité à 20 pages et 20 secondes, avec 9 secondes par requête. Une valeur Retry-After est respectée dans la limite de 24 h. Les détails prioritaires sont repris en arrière-plan.

## Données ouvertes

Attribution sous Licence Ouverte 2.0. Les liens suivants permettent de vérifier les publications et leurs conditions. Relevé du 29 décembre 2026.

| Producteur | Fréquence annoncée | Usage |
|---|---|---|
| [Région Île-de-France](https://www.data.gouv.fr/datasets/offres-demploi-de-la-region-ile-de-france) | Quotidienne | Recherche de la référence sur le portail régional |
| [Groupe BPCE](https://www.data.gouv.fr/datasets/groupe-bpce-offres-emploi-publiques) | Quatre fois par jour | URL de candidature HTTPS lorsqu’elle existe |
| [Choisir le service public](https://www.data.gouv.fr/datasets/les-offres-diffusees-sur-choisir-le-service-public) | Hebdomadaire | Dernière ressource disponible, contrôle des dates et du statut, recherche par référence sur le portail |

Le CSV est lu en flux. Les dates de fin, les références et l’URL disponible dépendent du producteur. Les exports Région et service public examinés n’ont pas de colonne de lien individuel. Le dernier fichier du service public observé date du 23 novembre 2026. Une archive ou une référence de portail ne garantit pas la disponibilité actuelle. Le parcours assisté reconnaît les liens BPCE directs vers RecruitmentPlatform et Oracle. La référence, l’adresse, le poste et l’entreprise doivent être présents dans un export complet, récent et non archivé. Sur RecruitmentPlatform, [le dépôt après validation du lot](SESSIONS.md#dépôt-bpce) exige un formulaire reconnu et des notices identiques à celles du lot. Sur Oracle, le candidat s’identifie et termine le parcours dans Chrome. Les autres sources publiques et les imports se consultent manuellement. Les alertes EML sont lues localement sans chargement HTML externe. Vérifie chaque lien avant de l’ouvrir.

[France Travail, API Recherche d’offres](https://www.data.gouv.fr/dataservices/api-recherche-doffres-demploi) indique que les particuliers ne peuvent pas accéder aux données. Le connecteur optionnel requiert un accès habilité avec `FRANCE_TRAVAIL_CLIENT_ID` et `FRANCE_TRAVAIL_CLIENT_SECRET`. La limite locale est de 3 150 offres et la recherche indique les réponses partielles. Sans habilitation, utiliser le lien de recherche externe. [La Bonne Boîte](https://www.data.gouv.fr/dataservices/api-la-bonne-boite) sert à repérer des employeurs. Pour un accès habilité, renseigner LBB_TOKEN et le modèle d’URL GET fourni par l’abonnement dans LBB_SEARCH_URL avec les repères {rome} et {commune}. Seul api.francetravail.io est accepté. Le contrat de réponse et l’accès authentifié restent à vérifier avec l’abonnement. Aucune adresse de candidature n’est déduite.

## Portails externes, trajet et messagerie

Les liens de recherche préremplis ouvrent Indeed, Welcome to the Jungle, HelloWork, Apec, LinkedIn ou France Travail. Vérifie les filtres à l’arrivée sur le site. Les offres de ces pages ne sont pas collectées automatiquement. [Indeed](https://docs.indeed.com/indeed-plus/publisher-js-plugin) réserve son intégration éditeur aux accès configurés. [Welcome to the Jungle](https://help.welcometothejungle.com/comment-optimiser-sa-recherche-demploi-en-activant-les-alertes) propose des alertes.

L’extension Chrome permet de garder le lien et le titre de l’onglet actif, de renseigner la ville et l’entreprise puis d’exporter les offres en CSV. Recharge l’extension après sa mise à jour. Importe le CSV, un fichier EML ou plusieurs liens depuis Recherche. Les liens ne sont pas suivis pendant l’import. Certains liens de redirection peuvent masquer un doublon. Le rapprochement reconnaît les références de portails et les paramètres Indeed et LinkedIn courants. L’historique conserve les offres synchronisées même après suppression du suivi.

Le trajet en transports est calculé sur demande depuis les deux lieux visibles, avec une clé `IDFM_API_KEY` pour [PRIM Île-de-France Mobilités](https://prim.iledefrance-mobilites.fr/content/files/2024/04/-FR--Documentation-fonctionnelle-PRIM---Prise-en-main-des-API-Navitia.pdf). La première correspondance géographique peut être imprécise. Le lien Google Maps fonctionne également sans cette clé.

La lecture des 30 derniers en-têtes de réception requiert un jeton OAuth temporaire dans `GMAIL_READ_TOKEN` ([Gmail](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list), gmail.metadata) ou `OUTLOOK_READ_TOKEN` ([Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/mailfolder-list-messages?view=graph-rest-1.0), Mail.ReadBasic délégué). Renouvelle le jeton expiré auprès du fournisseur. Les accès restent facultatifs. L’import d’une réponse EML de 2 Mio au maximum utilise le serveur local. Les suggestions nécessitent une date postérieure à l’envoi et une correspondance unique par adresse ou par entreprise et poste. Le classement d’après l’objet est approximatif. Aucun message n’est conservé ou marqué comme lu.

## Spontanées

Contrôle des invitations publiques et de leur périmètre le 29 décembre 2026. Les deux pages AP-HP ont été vérifiées via leur contenu indexé. Toujours relire la consigne au moment de valider.

- [Avicenne](https://hopital-avicenne.aphp.fr/rejoignez-ghu-93) pour les personnels techniques et administratifs, CV et lettre.
- [Lariboisière](https://hopital-lariboisiere.aphp.fr/recrutement) avec CV et service souhaité.
- [Quatre Villes](https://www.ch4v.fr/espace-professionnel/candidatures-spontanees/) pour administration, technique et psychologie, CV et lettre.
- [Cnam](https://presentation.cnam.fr/le-cnam-recrute/offres-d-emplois-1160964.kjsp) en région parisienne, poste ou domaine dans l’objet, CV et lettre.
- [Fondation OPEJ](https://www.fondation-opej.org/fr/nous-rejoindre) avec CV et lettre.
- [Ville de Louveciennes](https://www.louveciennes.fr/Candidature-spontan%C3%A9e/747/) et [Ville de Deuil-la-Barre](https://www.mairie-deuillabarre.fr/viecitoyenne/la-mairie-recrute_/je-depose-ma-candidature-formulaire/) pour les services municipaux, CV et lettre.
- [Ville de Méry-sur-Oise](https://www.merysuroise.fr/emploi/candidature-spontanee-pas-de-recrutement-en-alternance-prevus) avec CV et lettre. Vérifier les restrictions concernant l’alternance.
- [Hôpital privé d’Antony](https://hopital-prive-antony.ramsaysante.fr/votre-carri%C3%A8re) pour les métiers de l’établissement.
- [Gelin](https://gelin.fr/rejoignez-nous/) accepte aussi l’envoi direct par courriel.

Le rayon est calculé à vol d’oiseau uniquement avec deux paires de coordonnées. Les données absentes sont signalées. Les poids sont des points, pas des probabilités. Les références différentes de même titre sont signalées pour comparaison. La référence du portail prime pour empêcher un doublon entre canaux. Un rapprochement par titre seul ne prouve pas une identité.

## Vérification en lecture seule sur les fichiers complets

Comptage du 29 décembre 2026 dans une base de recette distincte. Ces totaux décrivent les exports consultés et varient avec les publications.

| Export | Lignes normalisées | Fiches conservées après filtrage des échéances et déduplication |
|---|---:|---:|
| Région | 131 | 131 identifiants de poste pour 130 références affichées |
| BPCE | 1 773 | 1 485 couples référence et lien, dont 60 avec plusieurs lieux |
| Choisir le service public | 330 820 | 22 860 fiches toutes signalées comme archives |

Un numéro de référence BPCE peut couvrir plusieurs liens de candidature. Le registre conserve ces destinations distinctes et réunit les communes d’une même destination. La lecture CSV est bornée en octets, en durée et en taille d’enregistrement. Une ligne conservée ne prouve pas qu’un portail accepte encore des candidatures. Les archives restent hors des règles d’envoi. L’aperçu permet de choisir le nombre de brouillons à importer et vérifie que le navigateur peut les enregistrer.
