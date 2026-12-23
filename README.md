# Redemption of Fell Harbor

A virtual town square and logbook for Redemption of Fell Harbor (ROFH).

## Local Development

Redemption artwork is not included in the public website repository. The
private companion `redemption-utils` repository tracks the source artwork.
If you have access, clone it alongside this repository:

```text
Redemption/
  redemption/
  redemption-utils/
    assets/
      Parchment.jpg
      role-icons/
        Setup.png
        Drunk.png
        ... one image per role and Fate ...
```

The utilities checkout supplies the artwork. If you do not have access to it,
you will need the utilities and appropriately licensed artwork separately.
In `redemption-utils/assets/role-icons/`, artwork is named for each role and
Fate in the workbook. Names are matched case-insensitively after removing
punctuation and spaces. Required artwork includes `Setup.png`, `Evil Wakes.png`,
`Beasts Get Bluffs.png`, `Fate.png`, and generic reminder icons named
`Muddled`, `Drunk`, `Ability Used`, `Marked`, `Died`, and `Resurrected`.
PNG, JPEG, WebP, and SVG are supported; transparent PNGs are recommended.
The Fate-card generator requires raster images for Fate artwork.

Generate the site's artwork and supporting data before building. This also
requires access to the configured workbook and **overwrites** the site's
generated JSON and artwork; use `--dry-run` first if you have local changes:

```sh
cd ../redemption-utils
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python setup_website.py --dry-run
.venv/bin/python setup_website.py
cd ../redemption
```

The generated icon SVGs and parchment copy under
`src/assets/generated-redemption/` are ignored by Git. The JSON files there
contain configuration rather than artwork and must remain available to the
build. To refresh only the artwork and configuration from the supplied local
assets without replacing town and role data, run
`.venv/bin/python -m website_setup.copy_assets` from the
`redemption-utils` directory instead. See that repository's README for
printing requirements and offline workbook options. Generic site placeholders
and sound effects remain in this repository.

```sh
npm install
npm run serve -- --host localhost --port 8090
```

Open <http://localhost:8090/>. The optional live-session backend runs separately on port 8001:

```sh
cd server
NODE_ENV=development node index.js
```

## Logbook and Fates

The Keeper's token-circle view is called the Logbook. Existing saved view
preferences are migrated automatically.

Choose three available Fates (or all of them if a town has fewer than three)
through **Choose Fates**, either manually or with **Choose randomly**. Game
creation and role assignment provide access to this selection.
Available Fate icons appear below player counts. Click any Fate to open a
readable, dynamically styled version of its printed tarot card, or use **Show All**
to view all chosen available Fates together, including those already assigned.
The Keeper can
assign it to a player from that card, or return an assigned Fate to the pool.
Players can hold multiple Fates, and assignments are visible to everyone.

The `fatesUsed` value in `src/counts.json` limits total assignments, not Fates
per player. The private utility imports it from the counts workbook, defaulting
to three when missing. Once the limit is reached, remaining available Fates
show **Locked**. The rest of the town's Fates appear in **Fate Deck**, collapsed
by default; they can be inspected but not assigned. Choosing another town
clears availability and assignments. Fate state is saved locally, included in
game-state export/import, and synchronized to players joining a live session.

## Town and Role Data

`src/towns.json` contains one entry per town. The Google Sheets utility generates each town from a worksheet, using the worksheet title as its name. Town IDs use the title's initials for multiword names (`Fell Harbor` becomes `fh`) and its normalized name for a single word (`WIP` becomes `wip`). Town records contain `id`, `name`, `author`, `description`, and `roles`. The generated `src/night_order_reference.json` contains the grouped printed night order and Fates; `src/night_order_markers.json` supplies token markers. Tabs without named roles still produce towns, while rows missing required role data are skipped.

`src/roles.json` contains role records. The generator creates a normalized `id` from each role name and includes `name`, `town`, `type`, `ability`, `timing`, `reminders`, `firstNightInstructions`, `otherNightInstructions`, and an empty `flavor` string. `timing` and `reminders` are arrays split on commas. The `Setup` timing marks roles that affect setup. The private utility validates required headers on tabs with named roles before writing either output file.

Spreadsheet role types map to the app's existing categories as follows:

| Spreadsheet type | JSON `type` |
| --- | --- |
| Townsfolk | `townsfolk` |
| Stranger | `strangers` |
| Corrupted | `corrupted` |
| Beast | `beasts` |
| Visitor | `traveller` |
| Modifier | `modifier` |
| Legacy | `legacy` |
| Haunt | `haunt` |

`Legacy` and `Haunt` are included in generated JSON but are not currently loaded into the playable role pool. Generated town records do not include `isOfficial`, `level`, `firstNight`, or `otherNight`.

`src/counts.json` contains player-count composition rows using `townsfolk`, `drunks`, `strangers`, `corrupted`, and `beasts`. A Drunk may be a Townsfolk or Stranger. The randomizer assigns a Drunk slot to a Stranger with a 25% chance when available; the Keeper can adjust the selection and mark the player with a Drunk reminder. Paired `0 or 1` spreadsheet counts become one Drunk and zero Strangers by default. The private counts utility is `website_setup/populate_counts_json.py` in the sibling `redemption-utils` repository.

Run `setup_website.py` in the sibling `redemption-utils` repository to update
the website's generated data and role artwork. Review local changes first:
the setup replaces generated JSON and artwork. `--dry-run` validates without
writing files.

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
| `signal / logbook` | `time: night` | No behavior. |
| `player / open-eyes` | `time: night` | No behavior. |
| `ability / pointing` | `time`, sometimes `global: corrupted` | No behavior. |
| `ability / ghost-votes` | `time: day` | No behavior. |
| `ability / distribute-roles` | `time: pregame` | No behavior. |
| `vote / hidden` | none | No behavior. |
| `vote / multiplier` | `value` | No behavior. |
| `reminder / public` | none | No behavior. |

`README_old.md` preserves the previous repository README.
