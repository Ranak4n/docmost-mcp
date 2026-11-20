# Serveur MCP pour Docmost

[English](README.md) · **Français**

Serveur MCP (Model Context Protocol) pour [Docmost](https://docmost.com/) : il permet à un agent IA de rechercher, lire, créer, modifier et organiser les pages et les espaces d'une documentation.

Ce dépôt est un fork de [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) qui corrige des défauts avec les versions récentes de Docmost. Voir [Changements de ce fork](#changements-de-ce-fork).

Il se connecte à Docmost avec une adresse e-mail et un mot de passe : il fonctionne donc aussi avec l'édition gratuite (Community), où les clés d'API et le serveur MCP intégré exigent une licence.

## Outils

### Écriture

- **`create_page`** : crée une page à partir de Markdown (par l'API d'import de Docmost) et la place éventuellement sous une page parente.
- **`update_page`** : remplace le contenu et/ou le titre d'une page, sur place (même identifiant et même historique), par la collaboration en temps réel (WebSocket).
- **`move_page`** : déplace une page sous un autre parent ou à la racine de son espace.
- **`delete_page` / `delete_pages`** : suppriment une ou plusieurs pages (elles vont dans la corbeille de Docmost).

### Lecture

- **`search`** : recherche plein texte, éventuellement dans un seul espace.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`** : espace de travail, espaces et groupes.
- **`list_pages`** : pages d'un espace, les plus récemment modifiées d'abord.
- **`get_page`** : métadonnées et contenu d'une page, converti en Markdown.

## Changements de ce fork

Vérifiés avec Docmost 0.97.0 (édition Community) et Node.js 22.

| Outil | Problème dans l'original | Correction |
|---|---|---|
| `search` | Échouait toujours avec `items.map is not a function` : Docmost récent renvoie `{ data: { items: [...] } }`. | Les deux formes de réponse sont acceptées. |
| `create_page` | Le titre demandé était remplacé par le premier titre du contenu (retiré du corps), ou par le nom de fichier avec des `_` à la place des espaces. | La page reçoit exactement le titre demandé et le corps reste intact. |
| `get_page` | Les tableaux étaient renvoyés sans la ligne de séparation `\| --- \|` (ce n'est pas un tableau Markdown valide). | Une ligne de séparation est écrite ; les cellules restent sur une seule ligne. |
| `update_page` | Les tableaux étaient supprimés sans erreur (aucun nœud de tableau dans le schéma). | Les tableaux sont conservés (`@tiptap/extension-table`, figé en 3.18.0). |
| `update_page` | Les callouts étaient écrits en texte brut `:::info` et l'état coché des tâches était perdu. | Les nœuds Docmost `callout`, `taskList` et `taskItem` sont dans le schéma et l'analyseur Markdown (`src/lib/markdown-to-html.ts`) les produit. |
| `update_page` | Chaque aller-retour lecture / mise à jour ajoutait une ligne vide à la fin de chaque bloc de code. | Le saut de ligne en trop est supprimé. |

## Limites connues

- Les callouts (`:::info`, `:::success`, `:::warning`, `:::danger`) et les listes de tâches (`- [ ]` / `- [x]`) sont conservés par `update_page` (nœuds Docmost `callout`, `taskList`, `taskItem`). Les mentions et liens internes peuvent être **lus** (mentions sous la forme `@Titre`) mais ne sont pas reconstruits par `update_page` ; les mentions perdent l'identifiant de la page cible à la lecture. Testé sur Docmost 0.97.0 : création, mise à jour, aller-retour de relecture stable.
- `update_page` n'est enregistré qu'après le délai de Docmost (environ 10 s) : un `get_page` juste après l'appel peut encore renvoyer l'ancien contenu. Le serveur garde la connexion WebSocket ouverte 15 s après sa réponse : son processus doit donc rester actif.
- `update_page` remplace tout le contenu de la page. La mise en forme propre à Docmost qui n'a pas d'équivalent Markdown est perdue.
- L'authentification se fait une seule fois, au démarrage, avec le mot de passe du compte. Le jeton n'est pas renouvelé : redémarrer le serveur à son expiration.
- Les outils ne peuvent pas être restreints. **Le rôle du compte Docmost est le seul garde-fou** : utiliser un compte dédié, au rôle *membre*, avec l'écriture sur les seuls espaces nécessaires. Dans Docmost, le groupe par défaut *Everyone* est *rédacteur* sur l'espace par défaut : le changer si le compte ne doit pas y écrire.
- Testé à la main sur une instance de test ; il n'y a pas de tests automatisés.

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
```

## Licence

MIT. Voir [LICENSE](LICENSE).
