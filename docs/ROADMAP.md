# Recette et suivi

La référence de départ 75b1172 passe ses 14 tests. Les cinq nouvelles régressions ont échoué sur cette version avant correction. Les mesures suivantes utilisent des fixtures locales identiques.

| Cas | Avant | Après |
|---|---:|---:|
| SmartRecruiters après coupure en deuxième page | 100/235 | 235/235 |
| Références distinctes conservées après ajout d’une copie | 1/2 | 2/2 |
| Variante « agent de saisie » pour « opérateur de saisie » | 0/1 | 1/1 |
| Refus explicite correctement appliqué | 0/1 | 1/1 |
| Parcours Lever avec nom répété et seconde forme | 0/1 | 1/1 |

La recette utilise Node 24, Chrome, SQLite temporaire, une horloge contrôlée et des transports factices. Elle couvre notamment une campagne mixte de 20 dossiers, le report du sixième courriel avec un plafond de cinq, les refus et incertitudes, les baux expirés, les modifications de contact ou de CV et la restauration. Le test Chrome de bout en bout ferme l’interface et attend la preuve persistée par le serveur. Le contrôle mobile en 375 pixels importe un CSV et révoque une règle simulée.

## Formulaires simultanés

La recette vérifie deux parcours Chrome interceptés au même moment, le changement d’étape, les positions des champs, le masquage des valeurs, la reconnexion et la relecture sans nouvelle tentative. La démo est contrôlée sur ordinateur et à 375 pixels. Les tests de la file couvrent trois réservations simultanées, le blocage à quatre fenêtres, la reprise, la pause, le changement de CV en cours de lot et la conservation des campagnes v4 après migration.

## Extension et profil Chrome habituel

La recette `npm run test:extension` charge l’extension MV3 dans un profil temporaire avec des requêtes interceptées. Elle vérifie la connexion de l’interface, le choix explicite du navigateur, un refus 403 suivi d’un formulaire fictif en deux étapes avec CV et réception confirmée, un consentement laissé vide et un CAPTCHA. La recette serveur couvre les adresses, la révocation, l’ordre des actions, le CV et la perte de connexion après le clic. Le test du relais vérifie une panne avant saisie, le refus sans nouvelle tentative, la récupération du code postal et le maintien du dernier clic manuel sans autorisation. La compatibilité avec chaque formulaire reste dépendante des champs, des questions de l’employeur et des contrôles du portail.

Les tests OneClick reproduisent le menu de ville différé, le téléphone reformaté, le CV remplacé par sa pièce jointe et une deuxième étape avec réponses enregistrées. Ils vérifient un clic unique, la reprise après décision explicite et l’absence de sélection des options SMS et vivier. Les cas négatifs couvrent les homonymes, un fichier concurrent, une question inconnue, un clic synthétique, un changement de notice et un bouton sans effet. Les destinations et les réponses HTTP sont interceptées. La recette ne confirme pas la réception d’un dossier par un recruteur réel.

## Recherche et suivi

La recette Chrome vérifie sept lettres BPCE prêtes, les autorisations exactes, l’annulation sans lancement et la révocation. Elle vérifie aussi la sélection sur deux pages à 375 pixels, le compteur après ajout, le zoom, le panier CSV de l’extension et la reprise de saisie après une étape manuelle. Les tests de suivi utilisent des messages fictifs et une horloge contrôlée pour vérifier le blocage des relances après réponse. Le contrôle de format des liens BPCE ne constitue pas un essai du formulaire de chaque employeur.

La consultation publique en lecture seule a montré la redirection vers le formulaire BPCE, les deux notices et l’étape d’identification Oracle. Les tests de dépôt s’exécutent dans Chrome avec des pages interceptées et des données fictives. Ils couvrent deux dépôts confirmés dans un lot, une notice différente à l’ouverture ou après le CV, une erreur du serveur malgré un message de succès, un contrôle de sécurité et le blocage d’une seconde tentative. La conservation du champ fichier après téléversement et le format du reçu restent à vérifier lors d’un dépôt par le candidat.

## Points à surveiller

- Le schéma montre 24 contrôles visibles au maximum, plus la cible. Les contrôles personnalisés, les défilements internes et les changements de mise en page peuvent décaler le repère. La relecture montre les opérations du moteur. Elle ne constitue pas une preuve de dépôt.
- Le temps gagné dépend du portail et des ressources du Mac. Aucun gain chiffré sur des sites réels n’a été mesuré.

- Le contrôle sur pages interceptées ne mesure pas les sites réels. Aucun dépôt, envoi SMTP, appel Claude ou essai de soumission sur un site de démonstration externe n’a été réalisé pendant cette recette. Une annonce publique SmartRecruiters a présenté trois liens identiques et son formulaire a répondu HTTP 403 avant toute saisie. Les tests Chrome interceptés vérifient le clic unique, la poursuite du lot après un refus, la mise en attente des liens divergents, le déblocage explicite et le reçu sur formulaire fictif. La soumission réelle reste à vérifier par le candidat.
- La Bonne Boîte requiert une vérification authentifiée du contrat. France Travail Recherche d’offres et PRIM sont facultatifs et testés sur réponses fictives. Les accès aux boîtes Gmail et Outlook ne sont pas testés sur compte réel. Les exports publics sans lien direct demandent une vérification manuelle de la référence. Les portails fermés restent limités aux flux et alertes autorisés.
- Les indications de disponibilité, les libellés, les sélecteurs et les confirmations peuvent évoluer. Les interfaces qui n’exposent pas de preuve exploitable restent à vérifier. Les confirmations asynchrones et formulaires complexes demandent des tests employeur dédiés.
- Les rapprochements de métier sont locaux et partiels. L’exactitude des faits d’une lettre générée exige une relecture. Le dossier privé et ses sauvegardes doivent rester protégés. Le LaunchAgent est facultatif. Seul son fichier de configuration a été validé pendant la recette.
