This is a human created file.  Do not edit it.  You can create a working document to track your progress in design_docs/llm, if needed.  Ask me questions as needed for anything that is unclear.  If something cannot be done as specified here, stop and ask me about it instead of coming up with your own solution.

I created a new empty repository for some private utilities for things that I don't want to end up in the public repo.  See /Users/andrew/Documents/Redemption/redemption-utils.

Please create a python script there that replaces the towns.json and roles.json automatically by populating them from this Google Sheet: https://docs.google.com/spreadsheets/d/1GQXdWLkTQ_Gc0SZsWHs7elZc3Zgme_8L03Y8GAmLHro/edit?usp=sharing

That sheet has multiple sheets within it, each of which represents a town.  The sheet's name is the name of the town.  Each sheet has these columns: Type	Name	Timing	Ability     Reminders   First Night Instructions      Other Night Instructions

## Roles.json
The Name column gives the role's name.

First Night Instructions and Other Night Instructions give the "firstNightReminder" and "otherNightReminder" fields of the json.  Rename those fields to say "Instructions" instead of "Reminder".

The Type column corresponds to what is currently called "team" in roles.json.  Please rename it to "type".  And the possible types are: Townsfolk, Stranger, Corrupted, Beast, Legacy,  Haunt, Visitor, Modifier.

Some of these correspond to definitions currently used on the site: "Townsfolk" is "townsfolk", "Stranger" is "outsider",  "Corrupted" is "minion", "Beast" is "demon", "Visitor" is "traveller", and "Modifier" is "fabled".  We should remove "loric" entirely.  "Legacy" and "Haunt" are new, and I'll be telling how to handle them later; for now, just include them in the json, but don't use them anywhere on the site yet.

The Reminders column gives the list of reminders for the role, separated by commas.

The Ability column gives the ability in the json.

The Timing column is new and contains a comma-separated list of timings.  Include these as a list in the json like reminders.  There is currently a "setup" field in the json -- we are replacing this with the timing field.  Anywhere on teh site that checks  if "setup" is true should instead check if "Setup" is included in the Timing list.

Leave "flavor" as an empty string for all roles for now.

Before doing anything that removes the current roles.json, please create a new README.md for the repo and move the old README.md to README_old.md.  Document what all of the "special" options are for roles, and what they do on the site, in the new README.  We will not currently include any special options in our generated json, yet.

## Towns.json
For towns.json, we don't need firstNight and otherNight; those can be derived from roles, since each role defines for itself when it acts, based on if its First Night Instructions and/or Other Night Instructions is populated.  Please update the site to not use these from the towns.json itself, but rather derive them from the roles.

For the utility script populating towns.json from my google sheet, put the author of each town as "Curious Coterie".  For now, leave the description as a placeholder.

Remove "isOfficial" and anything on the site that references it.  Also remove "level" and anything that references it.