# Serveur MCP pour Docmost

[English](README.md) · **Français**

Serveur MCP (Model Context Protocol) pour [Docmost](https://docmost.com/) : il permet à un agent IA de rechercher, lire, créer, modifier et organiser les pages et les espaces d'une documentation.

Ce dépôt est un fork de [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) qui corrige des défauts avec les versions récentes de Docmost. Voir [Changements de ce fork](#changements-de-ce-fork).

Il se connecte à Docmost avec une adresse e-mail et un mot de passe : il fonctionne donc aussi avec l'édition gratuite (Community), où les clés d'API et le serveur MCP intégré exigent une licence.

## Outils

### Écriture

- **`create_page`** : crée une page à partir de Markdown (point d'API natif `pages/create`) et la place éventuellement sous une page parente. Renvoie les métadonnées de la page, pas son contenu.
- **`update_page`** : modifie le titre et/ou le contenu d'une page, sur place (même identifiant et même historique). `operation` : `replace` (par défaut) remplace tout le contenu, `append` / `prepend` ajoutent du Markdown à la fin / au début de la page sans renvoyer le reste.
- **`move_page`** : déplace une page sous un autre parent ou à la racine de son espace.
- **`delete_page` / `delete_pages`** : suppriment une ou plusieurs pages (elles vont dans la corbeille de Docmost).

### Lecture

- **`search`** : recherche plein texte, éventuellement dans un seul espace.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`** : espace de travail, espaces et groupes.
- **`list_pages`** : pages d'un espace, les plus récemment modifiées d'abord.
- **`get_page`** : métadonnées et contenu d'une page en Markdown, dans la même syntaxe que `create_page` (le contenu peut être modifié et renvoyé tel quel).

### Syntaxe Markdown

Le Markdown est converti **par Docmost lui-même** (`format: "markdown"` sur `pages/create`, `pages/update` et `pages/info`, Docmost 0.97), avec le schéma complet de l'éditeur. Le connecteur ajoute seulement ce que le Markdown de Docmost ne sait pas exprimer (`src/lib/docmost-markdown.ts`) :

| Élément | Syntaxe |
|---|---|
| Callout | `:::info` (ou `success`, `warning`, `danger`) … `:::` |
| Liste de tâches | `- [ ]` / `- [x]` |
| Bloc repliable | `<details><summary>Titre</summary>…</details>` |
| Maths | `$…$`, `$$…$$` |
| Saut de ligne dans une cellule | `<br>` |
| Lien interne | `[texte](/s/<slug-espace>/p/<slug-page>)` (envoyé avec `data-internal="true"`) |
| Mention de page | `[@Titre](mention:page:<pageId>:<slugId>)` |
| Mention d'utilisateur | `[@Nom](mention:user:<userId>)` |

## Changements de ce fork

Vérifiés avec Docmost 0.97.0 (édition Community) et Node.js 22.

| Outil | Problème dans l'original | Correction |
|---|---|---|
| `search` | Échouait toujours avec `items.map is not a function` : Docmost récent renvoie `{ data: { items: [...] } }`. | Les deux formes de réponse sont acceptées. |
| `create_page` | Les pages étaient créées par l'API d'import : le titre demandé était remplacé par le premier titre du contenu, ou par le nom de fichier avec des `_`. | `pages/create` natif avec contenu Markdown : titre exact, corps intact. |
| `update_page` | Le contenu était reconstruit localement avec un schéma d'éditeur partiel et envoyé par la collaboration en temps réel (WebSocket) : tableaux, callouts et état des tâches perdus, enregistrement après environ 10 s. | `pages/update` natif avec contenu Markdown, converti par Docmost : tous les types de blocs sont conservés et la modification est lisible immédiatement. Nouvelles opérations `append` / `prepend`. |
| `get_page` | Conversion locale du JSON de l'éditeur : tableaux invalides, mentions réduites à `@Titre` sans identifiant. | Export Markdown de Docmost, plus mentions reconstruites avec leur identifiant et sauts de ligne rétablis dans les cellules de tableau. |
| (tous) | 18 dépendances d'exécution (Tiptap, Hocuspocus, Yjs, jsdom…). | 3 dépendances : SDK MCP, axios, zod. |

## Limites connues

- Exige une version de Docmost dont `pages/create`, `pages/update` et `pages/info` acceptent `format` (vérifié sur 0.97.0). Ces points d'API font partie de l'API interne de Docmost : rejouer les tests après chaque mise à jour de Docmost.
- L'import Markdown de Docmost réduit les espaces répétées dans le code en ligne, et ajoute une espace entre des maths en ligne et la ponctuation qui suit. Le contenu est stable après la première écriture.
- Les liens internes sont enregistrés avec `target="_blank"` (valeur par défaut de Docmost pour les liens).
- Les mentions sont reconstruites dans `get_page` en retrouvant leur libellé dans le Markdown, avec le texte qui les précède comme repère : un libellé répété juste à côté de la mention pourrait être reconnu au mauvais endroit.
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
npm test        # compile, puis lance les tests des ajustements Markdown
```

## Licence

MIT. Voir [LICENSE](LICENSE).
