# Serveur MCP pour Docmost

[English](README.md) · **Français**

Serveur MCP (Model Context Protocol) pour [Docmost](https://docmost.com/) : il permet à un agent IA de rechercher, lire, créer, modifier et organiser les pages et les espaces d'une documentation.

Ce dépôt est un fork de [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) qui corrige des défauts avec les versions récentes de Docmost. Voir [Changements de ce fork](#changements-de-ce-fork).

Il se connecte à Docmost avec une adresse e-mail et un mot de passe : il fonctionne donc aussi avec l'édition gratuite (Community), où les clés d'API et le serveur MCP intégré exigent une licence.

## Outils

### Écriture

- **`create_page`** : crée une page à partir de Markdown (point d'API natif `pages/create`) et la place éventuellement sous une page parente. Renvoie les métadonnées de la page, pas son contenu.
- **`update_page`** : modifie le titre et/ou le contenu d'une page, sur place (même identifiant et même historique). `operation` : `replace` (par défaut) remplace tout le contenu, `append` / `prepend` ajoutent du Markdown à la fin / au début de la page sans renvoyer le reste.
- **`upload_file`** : téléverse un fichier local (image, PDF, document…) sur une page et renvoie le `content` qui l'affiche (une image, ou un bloc pièce jointe pour les autres fichiers), à placer dans la page avec `update_page` (par exemple `append`). La variable facultative `DOCMOST_UPLOAD_ROOTS` limite les dossiers lisibles.
- **`move_page`** : déplace une page sous un autre parent ou à la racine de son espace.
- **`delete_page` / `delete_pages`** : suppriment une ou plusieurs pages (elles vont dans la corbeille de Docmost).

### Lecture

- **`search`** : recherche plein texte, éventuellement dans un seul espace.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`** : espace de travail, espaces et groupes.
- **`list_pages`** : pages d'un espace, les plus récemment modifiées d'abord.
- **`get_page`** : métadonnées et contenu d'une page en Markdown, dans la même syntaxe que `create_page` (le contenu peut être modifié et renvoyé tel quel). Une liste `warnings` signale ce qui n'a pas pu être exprimé fidèlement.
- **`list_attachments`** : fichiers téléversés sur une page, avec le `content` qui affiche chacun d'eux.

### Syntaxe Markdown

Le Markdown est converti **par Docmost lui-même** (`format: "markdown"` sur `pages/create`, `pages/update` et `pages/info`, Docmost 0.97), avec le schéma complet de l'éditeur. Le connecteur ajoute seulement ce que le Markdown de Docmost ne sait pas exprimer (`src/lib/`) :

| Élément | Syntaxe |
|---|---|
| Callout | `:::info` (ou `success`, `warning`, `danger`) … `:::` |
| Liste de tâches | `- [ ]` / `- [x]` |
| Bloc repliable | `<details><summary>Titre</summary>…</details>` |
| Maths | `$…$`, `$$…$$`, LaTeX tel quel (le connecteur gère les échappements de Docmost) |
| Note de bas de page | `texte[^1]` … `[^1]: note` |
| Saut de ligne dans une cellule | `<br>` |
| Lien interne | `[texte](/s/<slug-espace>/p/<slug-page>)` (envoyé avec `data-internal="true"`) |
| Mention de page | `[@Titre](mention:page:<pageId>:<slugId>)` |
| Mention d'utilisateur | `[@Nom](mention:user:<userId>)` |
| Image | `![alt](src)`, ou `<img src="/api/files/<id>/<nom>" … data-attachment-id="<id>">` tel que renvoyé par `upload_file` / `get_page` (garde largeur, alignement et lien vers le fichier) |
| Bloc pièce jointe | `<div data-type="attachment" data-attachment-url="…" data-attachment-name="…" …></div>` tel que renvoyé par `upload_file` / `get_page` |
| Onglets | voir ci-dessous |

Les onglets s'écrivent en HTML autour de Markdown (les lignes vides autour du contenu de chaque onglet sont obligatoires) :

```html
<div data-type="tabs">
<div data-type="tab"><div data-type="tabLabel">Premier onglet</div><div data-type="tabPanel">

Contenu Markdown du premier onglet

</div></div>
<div data-type="tab"><div data-type="tabLabel">Second onglet</div><div data-type="tabPanel">

Contenu Markdown du second onglet

</div></div>
</div>
```

## Changements de ce fork

Vérifiés avec Docmost 0.97.0 (édition Community) et Node.js 22.

| Outil | Problème dans l'original | Correction |
|---|---|---|
| `search` | Échouait toujours avec `items.map is not a function` : Docmost récent renvoie `{ data: { items: [...] } }`. | Les deux formes de réponse sont acceptées. |
| `create_page` | Les pages étaient créées par l'API d'import : le titre demandé était remplacé par le premier titre du contenu, ou par le nom de fichier avec des `_`. | `pages/create` natif avec contenu Markdown : titre exact, corps intact. |
| `update_page` | Le contenu était reconstruit localement avec un schéma d'éditeur partiel et envoyé par la collaboration en temps réel (WebSocket) : tableaux, callouts et état des tâches perdus, enregistrement après environ 10 s. | `pages/update` natif avec contenu Markdown, converti par Docmost : tous les types de blocs sont conservés et la modification est lisible immédiatement. Nouvelles opérations `append` / `prepend`. |
| `get_page` | Conversion locale du JSON de l'éditeur : tableaux invalides, mentions réduites à `@Titre` sans identifiant. | Export Markdown de Docmost, plus mentions reconstruites avec leur identifiant et sauts de ligne rétablis dans les cellules de tableau. |
| (tous) | 18 dépendances d'exécution (Tiptap, Hocuspocus, Yjs, jsdom…). | 3 dépendances : SDK MCP, axios, zod. |
| `upload_file`, `list_attachments` | Aucun moyen d'ajouter des images ou des fichiers. | Nouveaux outils sur les points d'API `files/upload` et `pages/attachments` de Docmost. |
| `get_page` | L'export de Docmost perd la largeur, l'alignement et le lien vers le fichier d'une image, change les blocs pièce jointe en liens et les onglets en titres, et double les barres obliques inverses des formules : une page relue puis réécrite était abîmée. | Images, blocs pièce jointe et onglets reconstruits depuis le document stocké ; formules reprises du document stocké. |
| `create_page`, `update_page` | Docmost applique les échappements Markdown aux formules (`\,` devenait `,`) et stocke `&`, `<`, `>` d'une formule en entités HTML. | Formules échappées avant l'envoi ; celles qui contiennent `&`, `<` ou `>` sont remises au texte écrit par le format JSON juste après l'écriture. |

## Limites connues

- Exige une version de Docmost dont `pages/create`, `pages/update` et `pages/info` acceptent `format` (vérifié sur 0.97.0). Ces points d'API font partie de l'API interne de Docmost : rejouer les tests après chaque mise à jour de Docmost.
- L'import Markdown de Docmost réduit les espaces répétées dans le code en ligne, et ajoute une espace entre des maths en ligne et la ponctuation qui suit. Le contenu est stable après la première écriture.
- Les liens internes sont enregistrés avec `target="_blank"` (valeur par défaut de Docmost pour les liens).
- Les mentions sont reconstruites dans `get_page` en retrouvant leur libellé dans le Markdown, avec le texte qui les précède comme repère (vérifié : un libellé répété juste à côté de la mention est bien placé).
- Une formule qui contient `&`, `<` ou `>` demande une seconde écriture (format JSON), faite seulement une fois la première enregistrée (le `updatedAt` de la page a changé, au plus 3 s d'attente) ; sinon un avertissement est renvoyé. Une personne qui modifie la même page à cet instant précis pourrait perdre ses dernières frappes.
- La fin d'un groupe d'onglets est trouvée à partir du bloc qui le suit. En cas d'ambiguïté, les onglets restent en titres `####` et `get_page` renvoie un avertissement : ne pas réécrire une telle page telle quelle.
- Seuls les images et les blocs pièce jointe sont reconstruits : visionneuses PDF intégrées, vidéos, audio, schémas (draw.io, Excalidraw) et contenus intégrés restent exportés par Docmost en simples liens (non testé).
- Un membre de l'espace ne peut pas supprimer un fichier téléversé : Docmost le réserve aux administrateurs de l'espace. Supprimer une page ne supprime pas ses fichiers.
- Docmost limite les connexions (HTTP 429 « Too many requests » après plusieurs connexions en une minute) : éviter de relancer le serveur en boucle.
- L'authentification se fait une seule fois, au démarrage, avec le mot de passe du compte. Le jeton n'est pas renouvelé : redémarrer le serveur à son expiration.
- Les outils ne peuvent pas être restreints. **Le rôle du compte Docmost est le seul garde-fou** : utiliser un compte dédié, au rôle *membre*, avec l'écriture sur les seuls espaces nécessaires. Dans Docmost, le groupe par défaut *Everyone* est *rédacteur* sur l'espace par défaut : le changer si le compte ne doit pas y écrire.
- `npm test` couvre seulement les ajustements Markdown ; les outils eux-mêmes ont été testés à la main sur une instance de test.

## Installation

Testé avec Node.js 22 (aucune version minimale n'a été vérifiée).

```bash
npm ci --ignore-scripts
npm run build
```

`--ignore-scripts` est recommandé : aucune dépendance n'a besoin d'un script d'installation.

## Configuration

Variables d'environnement :

- `DOCMOST_API_URL` : URL de l'API Docmost, par exemple `https://docs.example.com/api`.
- `DOCMOST_EMAIL` : adresse e-mail du compte.
- `DOCMOST_PASSWORD` : mot de passe du compte.
- `DOCMOST_UPLOAD_ROOTS` (facultatif) : dossiers, séparés par `:`, où `upload_file` a le droit de lire. Sans elle, tout fichier lisible par l'utilisateur du serveur peut être téléversé.

Pour ne pas mettre le mot de passe dans la configuration MCP, [`examples/launcher.sh`](examples/launcher.sh) le lit dans un fichier (droits 600) indiqué par `DOCMOST_PASSWORD_FILE`.

### Claude Code / Claude Desktop / autre client MCP

```json
{
  "mcpServers": {
    "docmost": {
      "command": "node",
      "args": ["/chemin/vers/docmost-mcp/build/index.js"],
      "env": {
        "DOCMOST_API_URL": "https://docs.example.com/api",
        "DOCMOST_EMAIL": "mcp-service@example.com",
        "DOCMOST_PASSWORD": "a-changer"
      }
    }
  }
}
```

Avec une autorité de certification privée, définir `NODE_EXTRA_CA_CERTS` avec le fichier du certificat de l'autorité.

## Développement

```bash
npm run watch   # recompile à chaque modification
npm run build
npm test        # compile, puis lance les tests des ajustements Markdown (test/*.test.mjs)
```

## Licence

MIT. Voir [LICENSE](LICENSE).
