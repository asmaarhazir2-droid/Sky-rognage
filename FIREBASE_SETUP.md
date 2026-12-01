# Configuration Firebase

L’application enregistre les projets dans Firestore et leurs images dans Firebase Storage. L’authentification anonyme associe les données au navigateur utilisé ; pour retrouver les mêmes projets sur plusieurs appareils, une connexion avec compte sera nécessaire.

1. Dans Firebase Console, ouvrez **Authentication** et cliquez sur **Get started** si nécessaire, puis activez **Sign-in method > Anonymous**. Sans cette étape, Firebase renvoie `auth/configuration-not-found`.
2. Créez une base **Firestore** et un bucket **Storage** pour le projet `cip-2b707`.
3. Depuis ce dossier, déployez les règles avec Firebase CLI :

   ```text
   firebase deploy --only firestore:rules,storage
   ```

4. Dans **Authentication > Settings > Authorized domains**, ajoutez le domaine qui héberge le site. `localhost` est accepté pour les essais locaux.
5. Ouvrez le site avec une adresse `http://` ou `https://`, pas directement avec une adresse `file:///`.

Le fichier `.firebaserc` sélectionne déjà le projet `cip-2b707`. Le site affiche un message explicite si l’authentification, les règles ou Storage ne sont pas encore configurés.
