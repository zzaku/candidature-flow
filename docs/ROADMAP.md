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

## Points à surveiller

- Le schéma montre 24 contrôles visibles au maximum, plus la cible. Les contrôles personnalisés, les défilements internes et les changements de mise en page peuvent décaler le repère. La relecture montre les opérations du moteur. Elle ne constitue pas une preuve de dépôt.
- Le temps gagné dépend du portail et des ressources du Mac. Aucun gain chiffré sur des sites réels n’a été mesuré.

- Le contrôle sur pages interceptées ne mesure pas les sites réels. Aucun dépôt, envoi SMTP, appel Claude ou essai de soumission sur un site de démonstration externe n’a été réalisé pendant cette recette. Le 403 SmartRecruiters historique reste à diagnostiquer sur un environnement autorisé.
- La Bonne Boîte requiert une vérification authentifiée du contrat. France Travail Recherche d’offres reste désactivée. Les exports publics sans lien direct demandent une vérification manuelle de la référence. Les portails fermés restent limités aux flux et alertes autorisés.
- Les indications de disponibilité, les libellés, les sélecteurs et les confirmations peuvent évoluer. Les interfaces qui n’exposent pas de preuve exploitable restent à vérifier. Les confirmations asynchrones et formulaires complexes demandent des tests employeur dédiés.
- Les rapprochements de métier sont locaux et partiels. L’exactitude des faits d’une lettre générée exige une relecture. Le dossier privé et ses sauvegardes doivent rester protégés. Le LaunchAgent est facultatif. Seul son fichier de configuration a été validé pendant la recette.
