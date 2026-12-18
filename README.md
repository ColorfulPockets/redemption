# Redemption of Fell Harbor

A virtual town square and grimoire for Redemption of Fell Harbor (ROFH).

## Local Development

```sh
npm install
npm run serve -- --host localhost --port 8090
```

Open <http://localhost:8090/>. The optional live-session backend runs separately on port 8001:

```sh
cd server
NODE_ENV=development node index.js
```

## Town and Role Data

`src/towns.json` contains one entry per town. The Google Sheets utility generates each town from a worksheet, using the worksheet title as its name. Town IDs use the title's initials for multiword names (`Fell Harbor` becomes `fh`) and its normalized name for a single word (`WIP` becomes `wip`). Town records contain `id`, `name`, `author`, `description`, and `roles`. Night order is not stored on towns; it is derived from each role's night instructions and worksheet row order. Tabs without named roles still produce towns, while rows missing required role data are skipped.

`src/roles.json` contains role records. The generator creates a normalized `id` from each role name and includes `name`, `town`, `type`, `ability`, `timing`, `reminders`, `firstNightInstructions`, `otherNightInstructions`, and an empty `flavor` string. `timing` and `reminders` are arrays split on commas. The `Setup` timing marks roles that affect setup. The private utility validates required headers on tabs with named roles before writing either output file.

Spreadsheet role types map to the app's existing categories as follows:

| Spreadsheet type | JSON `type` |
| --- | --- |
| Townsfolk | `townsfolk` |
| Stranger | `strangers` |
| Corrupted | `corrupted` |
| Beast | `beasts` |
| Visitor | `traveller` |
| Modifier | `fabled` |
| Legacy | `legacy` |
| Haunt | `haunt` |

`Legacy` and `Haunt` are included in generated JSON but are not currently loaded into the playable role pool. Generated town records do not include `isOfficial`, `level`, `firstNight`, or `otherNight`.

`src/counts.json` contains player-count composition rows using `townsfolk`, `drunks`, `strangers`, `corrupted`, and `beasts`. A `strangersOrDrunks` value of `1` means exactly one slot is randomly chosen as either a Stranger or a hidden Drunk. Drunk slots receive a Townsfolk role token; only the storyteller sees the `DRUNK` marker. The private counts utility is `populate_counts_json.py` in the sibling `redemption-utils` repository.

## Role `special` Metadata

Generated roles do not include a `special` property. The previous role catalog used `special` as an array of descriptors with `type`, `name`, and optional fields such as `time`, `value`, or `global`.

The site currently interprets only `{"type":"selection","name":"bag-disabled"}`. It marks that role as unavailable for assignment/distribution and shows it as a selection warning. The site does not implement any other `special` descriptors listed below; they are legacy metadata, not active ROFH behavior.

| Descriptor | Extra fields seen | Current site behavior |
| --- | --- | --- |
| `selection / bag-disabled` | none | Prevents assigning/distributing the role. |
| `selection / bag-duplicate` | none | No behavior. |
| `selection / good-duplicate` | none | No behavior. |
| `selection / evil-duplicate` | none | No behavior. |
| `reveal / replace-character` | none | No behavior. |
| `signal / grimoire` | `time: night` | No behavior. |
| `player / open-eyes` | `time: night` | No behavior. |
| `ability / pointing` | `time`, sometimes `global: corrupted` | No behavior. |
| `ability / ghost-votes` | `time: day` | No behavior. |
| `ability / distribute-roles` | `time: pregame` | No behavior. |
| `vote / hidden` | none | No behavior. |
| `vote / multiplier` | `value` | No behavior. |
| `reminder / public` | none | No behavior. |

`README_old.md` preserves the previous repository README.
