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

Le CSV est lu en flux. Les dates de fin, les références et l’URL disponible dépendent du producteur. Les exports Région et service public examinés n’ont pas de colonne de lien individuel. Le dernier fichier du service public observé date du 23 novembre 2026. Une archive ou une référence de portail ne garantit pas la disponibilité actuelle. Ces trois sources et les imports sont réservés au suivi manuel. Les alertes EML sont lues localement sans chargement HTML externe. Vérifie chaque lien avant de l’ouvrir.

[France Travail, API Recherche d’offres](https://www.data.gouv.fr/dataservices/api-recherche-doffres-demploi) indique que les particuliers ne peuvent pas accéder aux données. Le connecteur est désactivé. [La Bonne Boîte](https://www.data.gouv.fr/dataservices/api-la-bonne-boite) sert à repérer des employeurs. Pour un accès habilité, renseigner LBB_TOKEN et le modèle d’URL GET fourni par l’abonnement dans LBB_SEARCH_URL avec les repères {rome} et {commune}. Seul api.francetravail.io est accepté. Le contrat de réponse et l’accès authentifié restent à vérifier avec l’abonnement. Aucune adresse de candidature n’est déduite.

## Spontanées

Contrôle des invitations publiques et de leur périmètre le 29 décembre 2026. Les deux pages AP-HP ont été vérifiées via leur contenu indexé. Toujours relire la consigne au moment de valider.

- [Avicenne](https://hopital-avicenne.aphp.fr/rejoignez-ghu-93) pour les personnels techniques et administratifs, CV et lettre.
- [Lariboisière](https://hopital-lariboisiere.aphp.fr/recrutement) avec CV et service souhaité.
- [Quatre Villes](https://www.ch4v.fr/espace-professionnel/candidatures-spontanees/) pour administration, technique et psychologie, CV et lettre.
- [Cnam](https://presentation.cnam.fr/le-cnam-recrute/offres-d-emplois-1160964.kjsp) en région parisienne, poste ou domaine dans l’objet, CV et lettre.
- [Fondation OPEJ](https://www.fondation-opej.org/fr/nous-rejoindre) avec CV et lettre.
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
