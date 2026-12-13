# Plateforme de formation payante (PayDunya : T-Money, Flooz, cartes)

Le projet est prêt à déployer sur Render avec son disque persistant inclus (fichier `render.yaml`).

## Mise en ligne (une seule fois)
1. Crée un dépôt **privé** sur GitHub et envoie-y tout ce dossier (le `.gitignore` empêche d'envoyer tes secrets).
2. Sur render.com : **New > Blueprint**, choisis ce dépôt. Le serveur et le disque `/data` sont créés automatiquement.
3. Render te demande les valeurs secrètes :
   - `ADMIN_PASSWORD` : un mot de passe long que tu choisis.
   - `PAYDUNYA_MASTER_KEY`, `PAYDUNYA_PRIVATE_KEY`, `PAYDUNYA_TOKEN` : sur ton compte marchand PayDunya (application d'intégration).
   - `STORE_NAME` : le nom de ta marque.
   - `SITE_URL` : l'adresse que Render te donne (https://xxx.onrender.com) ou ton nom de domaine. Mets-la, puis redéploie si besoin.
4. Ouvre `/admin.html`, crée tes formations et envoie tes fichiers.
5. Fais un achat de test (mode `test`). Quand tout marche, mets `PAYDUNYA_MODE=live` avec les clés de production.

## Sur ton ordinateur (essai)
Copie `.env.example` en `.env`, remplis-le, puis `npm install` et `npm start`.

## Sauvegardes
Télécharge régulièrement le dossier `/data` (fichiers + commandes). Un disque peut tomber en panne.

## Sécurité
Les fichiers ne sortent que si PayDunya confirme le paiement. Ne partage jamais ton `.env` ni tes clés.
