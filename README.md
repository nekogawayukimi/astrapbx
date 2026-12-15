# AstraPBX

Console d'administration web pour Asterisk 24 LTS, en React et Express.js. Elle gère les postes internes et mobiles, les trunks et numéros, les routes et horaires, les menus vocaux (SVI), les files et groupes d'appel, la messagerie vocale, les musiques d'attente et sonneries de retour, les transferts et le parking, l'historique des appels, et fournit l'API utilisée par l'application Android AsterPhone.

Elle s'installe à côté de ce qui existe déjà sur le serveur, sans rien écraser.

## Installer sur un serveur

Deux modes, tous deux dans `/opt/astrapbx` et sans rien écraser :

- **Docker** (par défaut) : tout tourne en conteneurs, nginx compris.
- **Natif** (`--mode native`) : sans Docker, pour un serveur qui a déjà son nginx et éventuellement MySQL/MariaDB. AstraPBX n'installe, ne configure et ne redémarre ni nginx ni MySQL/MariaDB ; il fournit un vhost nginx prêt à l'emploi que vous activez vous-même.

Prérequis communs : Linux 64 bits (Debian 12/13, Ubuntu 22.04/24.04, RHEL/Alma/Rocky 9), 2 processeurs, 2 Go de RAM, 10 Go libres. Mode Docker : Docker avec le plugin Compose (ou l'option `--install-docker`). Mode natif : rien de plus, les paquets nécessaires sont installés (voir plus bas).

```bash
git clone https://github.com/nekogawayukimi/astrapbx.git && cd astrapbx

# 1. Diagnostic seul : ne modifie rien, signale les conflits et propose des solutions
sudo ./deploy/install.sh --diagnostic                    # ajoutez --mode native pour le mode natif

# 2a. Installation Docker
sudo ./deploy/install.sh --public-host pbx.mon-entreprise.fr

# 2b. ou installation native, derrière votre nginx
sudo ./deploy/install.sh --mode native --public-host pbx.mon-entreprise.fr
sudo ln -s /opt/astrapbx/nginx/astrapbx.conf /etc/nginx/sites-enabled/astrapbx.conf   # conf.d/ sur RHEL
sudo nginx -t && sudo systemctl reload nginx
```

Ouvrez ensuite `https://pbx.mon-entreprise.fr` : l'assistant crée le compte super-administrateur, puis demande d'activer la double authentification.

### Ce que fait l'installation (et ce qu'elle ne fait pas)

| | |
|---|---|
| Écrit dans | `/opt/astrapbx` uniquement (option `--dir`), plus le lien `/usr/local/bin/astrapbx` et, si le pare-feu est activé, l'unité `astrapbx-firewall` |
| Conteneurs | projet Docker `astrapbx` : `astrapbx-postgres`, `astrapbx-asterisk`, `astrapbx-api`, `astrapbx-web`, sur un réseau dédié `astrapbx` (pont `astrapbx0`) |
| Ports | détectés : si 80/443/5060/5061 sont pris, d'autres sont proposés (8080, 8443, 5160, 5161…). Un port demandé explicitement et occupé arrête l'installation |
| Asterisk existant | laissé en place par défaut (cohabitation sur d'autres ports). `--existing-asterisk=stop` l'arrête et le désactive ; `uninstall.sh` le réactive |
| Pare-feu | les règles existantes ne sont jamais modifiées. Une chaîne `ASTRAPBX` est ajoutée en tête de `INPUT` et `DOCKER-USER` pour bloquer les IP bannies (échecs SIP répétés). `--open-ports` y ajoute l'ouverture des ports d'AstraPBX |
| Secrets | générés dans `/opt/astrapbx/.env` (lisible par root seulement, et par l'utilisateur `astrapbx` en mode natif), conservés lors des mises à jour |
| Certificat | auto-signé par défaut, ou `--cert` et `--key` pour le vôtre |
| Rapport | `/opt/astrapbx/install-report.json`, affiché dans la console (Système → Installation) ; journal `/opt/astrapbx/logs/install.log` |

Toutes les options : `./deploy/install.sh --help`.

### Mode natif (sans Docker)

| | |
|---|---|
| nginx | jamais installé, modifié ni rechargé. Le vhost `/opt/astrapbx/nginx/astrapbx.conf` (HTTP → HTTPS, TLS, WebSocket `/live/`, imports de 60 Mo) est adapté à la version de nginx détectée ; il est régénéré à chaque mise à jour |
| MySQL/MariaDB | jamais utilisé ni modifié. AstraPBX a son propre cluster PostgreSQL dans `/opt/astrapbx/data/postgres`, sur `127.0.0.1:5433`. Le cluster PostgreSQL système n'est pas créé ni touché |
| Garde-fous | l'installation des paquets est d'abord simulée et s'arrête si un paquet nginx, MySQL ou MariaDB devait être installé ou retiré. L'empreinte de `/etc/nginx` et `/etc/mysql` est comparée avant et après : le résultat figure dans le rapport |
| Paquets ajoutés | `ffmpeg`, `espeak-ng`, `msmtp`, `postgresql` s'il n'est pas déjà là, et les outils de compilation d'Asterisk. Node.js 22 : celui du système s'il convient, sinon la distribution officielle dans `/opt/astrapbx/node` |
| Asterisk | Asterisk 24 compilé dans `/opt/astrapbx/asterisk/opt` (10 à 30 minutes), lancé comme instance indépendante avec sa configuration dans `/opt/astrapbx/asterisk/etc` ; `/etc/asterisk` n'est pas lu. Options : `--asterisk-tarball` pour une archive déjà téléchargée, `--asterisk-bin` pour un Asterisk installé (22.2 ou plus) |
| Services | utilisateur système `astrapbx` ; unités `astrapbx-postgres`, `astrapbx-asterisk`, `astrapbx-api` regroupées dans `astrapbx.target`. La console n'écoute que sur `127.0.0.1:3000` (`--api-port`) |
| Désinstallation | arrête et retire les unités, l'utilisateur (avec `--purge`) et la chaîne de pare-feu ; elle vous rappelle de retirer le lien du vhost, puisque nginx reste à vous |

### Exploitation

```bash
astrapbx status            # état des services, Asterisk, enregistrements des trunks
astrapbx logs api          # journaux (api, asterisk, web, postgres)
astrapbx restart asterisk  # aussi start et stop, sans argument pour tous les services
astrapbx cli               # console Asterisk
astrapbx backup            # sauvegarde base + sons + messagerie + configuration générée
astrapbx restore FICHIER
astrapbx diag              # relance le diagnostic
sudo /opt/astrapbx/src/deploy/uninstall.sh   # désinstallation (sauvegarde puis arrêt ; --purge pour tout effacer)
```

Mise à jour : récupérez la nouvelle version du dépôt et relancez `sudo ./deploy/install.sh`. Les données et secrets sont conservés, la base est migrée au démarrage.

Notifications push AsterPhone : déposez le compte de service Firebase dans `/opt/astrapbx/secrets/firebase.json`, puis `astrapbx restart api`.

## Fonctionnement

- **Application en deux temps.** Chaque modification est un brouillon. Le bouton « Appliquer N changements » montre la liste, génère les fichiers Asterisk dans un dossier temporaire, les contrôle, les met en place d'un coup, écrit les tables PJSIP temps réel puis recharge seulement les modules concernés, sans couper les appels. Si Asterisk refuse, l'état précédent est restauré. Chaque application crée une version, avec retour arrière en un clic.
- **Immédiat, sans « Appliquer » :** renvois, ne pas déranger, connexion aux files, bascule ouvert/fermé d'un calendrier, ajout et révocation d'un mobile.
- **Fichiers générés** dans `/etc/asterisk/astrapbx/` du conteneur, ou `/opt/astrapbx/asterisk/etc/astrapbx/` en mode natif (inclus par les fichiers principaux). Les postes, mobiles et trunks sont dans les tables PJSIP temps réel de PostgreSQL.
- **Temps réel** : AMI pour l'état des appels, des postes, des files et des trunks, poussé au navigateur par Socket.IO. ARI pour la passerelle push des mobiles.
- **Sécurité** : mots de passe Argon2id (12 caractères minimum), double authentification obligatoire pour les super-administrateurs, sessions en base avec expiration d'inactivité, protection CSRF, rôles et périmètres par service, journal d'audit, secrets chiffrés (AES-256-GCM), bannissement des IP après échecs SIP.

## Développement

Node 22 et pnpm 10, PostgreSQL 16 ou plus.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env      # DATABASE_URL, ASTERISK_MODE=mock
pnpm db:push && pnpm --filter @astrapbx/api db:seed -- --demo
pnpm dev                                    # API sur :3000, interface sur :5173
```

`ASTERISK_MODE=mock` simule un Asterisk avec des appels de démonstration (compte `admin@exemple.fr`, mot de passe `AstraPBX-demo-2026`). `ami` se connecte à un vrai Asterisk, `off` n'en utilise aucun (tests).

```bash
pnpm test        # générateur, schémas partagés, API (base astrapbx_test)
pnpm typecheck
```

| Dossier | Contenu |
|---|---|
| `packages/shared` | schémas zod partagés, destinations, codes étoile, jours fériés, rôles et permissions |
| `packages/asterisk-gen` | génération du dialplan et des fichiers Asterisk, lignes PJSIP temps réel, validation, simulateur de routes |
| `apps/api` | API Express 5, Prisma, AMI/ARI, sessions, API mobile (`/api/v1/openapi.json`) |
| `apps/web` | interface React 19, Vite, Tailwind, TanStack Query |
| `deploy` | Docker Compose, image Asterisk 24, nginx, `install.sh`, `uninstall.sh`, pare-feu, commande `astrapbx` ; `deploy/native` : mode sans Docker (unités systemd, `run.sh`, modèle de vhost nginx) |
| `docs` | [décisions prises](docs/DECISIONS.md), [contrat avec l'app mobile](docs/contrat-mobile.md) |
