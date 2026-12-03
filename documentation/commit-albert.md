# Notice — génération économe des commits

`commit_with_llm_albert.py` prépare le staging, produit un message puis effectue un commit suivi d'un push par défaut. `--no-push` crée le commit sans pousser.

## Un seul appel Albert

Le moteur effectue au maximum un appel Albert par exécution, quel que soit le nombre de fichiers. Les binaires sont comptés localement par extension et statut, sans que le LLM lise leur contenu.

## Budgets

Les diffs texte partagent `--max-diff-chars`, budget total positif de 45000 caractères par défaut ; les diffs trop gros sont tronqués avec indication. Le contexte et l'inventaire ont aussi des plafonds. Le nombre de caractères ne garantit pas un quota en tokens.

## Réponses et erreurs

Une réponse trop courte déclenche un message générique local, sans nouvel appel. Un HTTP 429 arrête le script sans retry automatique, sans commit ni push ; le quota déjà épuisé reste à renouveler.

## Modes utiles

- Aperçu : `python3 commit_with_llm_albert.py --dry-run` — un appel Albert, aucun commit/push, index restauré.
- Staging sans appel : `python3 commit_with_llm_albert.py --dry-run --skip-llm`.
- Volume réduit : `python3 commit_with_llm_albert.py --dry-run --max-diff-chars 12000 --log-count 0`.

Le script est local et ignoré par Git dans ce dépôt. Les tests associés sont ignorés si le script est absent.
