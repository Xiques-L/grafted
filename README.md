# GRAFTED

[![Latest Release](https://img.shields.io/github/v/release/Xiques-L/grafted?style=flat-square&color=8b0000)](https://github.com/Xiques-L/grafted/releases/latest)
[![Foundry VTT](https://img.shields.io/badge/Foundry%20VTT-v14-orange?style=flat-square)](https://foundryvtt.com/)
[![System: dnd5e](https://img.shields.io/badge/System-dnd5e-red?style=flat-square)](https://github.com/foundryvtt/dnd5e)
[![Release Workflow](https://img.shields.io/github/actions/workflow/status/Xiques-L/grafted/release.yml?style=flat-square&label=release)](https://github.com/Xiques-L/grafted/actions/workflows/release.yml)

> **A Foundry VTT v14 module for the GRAFTED World Setting** — introducing native **Bone Graft** items, Constitution-driven graft capacity, rejection Max HP strain, automatic spell pool unlocking, and GM-enforced surgical controls for **D&D 5e (`dnd5e`)**.

---

## Table of Contents

- [Features](#features)
  - [Native Bone Graft Item Type](#native-bone-graft-item-type)
  - [CON-Based Safe Graft Capacity](#con-based-safe-graft-capacity)
  - [Rejection Strain (Max HP Penalty)](#rejection-strain-max-hp-penalty)
  - [Bone Graft Spell Pools](#bone-graft-spell-pools)
  - [GM-Enforced Graft Permissions](#gm-enforced-graft-permissions)
- [Requirements](#requirements)
- [Installation & Updates](#installation--updates)
- [World Settings](#world-settings)
- [Usage Guide](#usage-guide)
- [Technical Reference](#technical-reference)
- [Release Workflow & Contributing](#release-workflow--contributing)

---

## Features

### Native Bone Graft Item Type

GRAFTED registers a first-class `dnd5e` item subtype (`grafted.boneGraft`) extending `EquipmentData` with full `ItemSheet5e` support:

- **Dedicated Inventory Section:** Bone Grafts appear in their own **Bone Grafts** section on character sheets with Price, Weight, and Controls columns, marked with a bone icon (`fa-bone`).
- **Compendium Browser & Properties Support:** Inherits all standard `dnd5e` equipment properties (such as *Magical* and *Focus*) and supports property filtering in the Compendium Browser.
- **Single-Unit Physicality:** Quantity is locked to `1` and the quantity input and limited-uses block are streamlined out of the item sheet.
- **Attunement-Bound Equipment State:** A Bone Graft is considered equipped **if and only if** it is attuned. Separate *Equip / Unequip* buttons and context menu actions are removed so grafted status stays unambiguous.

### CON-Based Safe Graft Capacity

For player characters (`character` actors), GRAFTED replaces the flat 3-slot `dnd5e` attunement limit with a dynamic Constitution-based safe capacity:

```text
Safe Graft Slots = max(1, Base Graft Slots + CON Modifier) + Active Effect Bonuses
```

- **Minimum Floor:** Characters always have at least **1** safe slot, even with a negative Constitution modifier.
- **Active Effect Compatible:** Any Active Effect or feature bonuses that raise `attributes.attunement.max` above the default 3-slot baseline are preserved and stacked on top of the calculated safe limit.
- **Live Recalculation:** Changing world settings or creating a new character refreshes character capacity automatically.

### Rejection Strain (Max HP Penalty)

Characters can push beyond their safe graft capacity at the cost of physical rejection:

```text
Excess Grafts         = max(0, Attuned Items - Safe Graft Slots)
Max HP Penalty        = Excess Grafts × Rejection Max HP Penalty
```

- The penalty is applied directly to `system.attributes.hp.tempmax` during character derived data preparation.
- By default, each excess attuned item reduces Maximum HP by **5** (configurable in World Settings, or set to `0` to disable rejection penalties).

#### Capacity & Rejection Examples *(Default Settings: Base `1`, Penalty `5`)*

| Character CON Mod | Safe Graft Slots | Attuned Items | Excess Grafts | Max HP Penalty |
| :---: | :---: | :---: | :---: | :---: |
| `-1` | `1` *(floor)* | `1` | `0` | `0` |
| `+0` | `1` | `2` | `1` | `-5` |
| `+2` | `3` | `3` | `0` | `0` |
| `+2` | `3` | `5` | `2` | `-10` |
| `+4` | `5` | `6` | `1` | `-5` |

### Bone Graft Spell Pools

Every Bone Graft item sheet includes a **Bone Graft Spell Pool** panel inside its **Details** tab:

- **Drag & Drop Setup:** Drag any `spell` Item (from Compendiums or the World Items directory) into the Bone Graft Spell Pool to bind it to the graft. Remove spells at any time via the trash icon.
- **Automatic Unlock on Attunement:** When a Bone Graft is attuned to an actor, all spells in its pool are automatically added to the bearer's Spellbook and linked back to the graft, with an in-app notification confirming how many spells were unlocked.
- **Automatic Sealing on Removal:** Unattuning or deleting the Bone Graft — or clearing its attunement requirement / removing its *Magical* property while attuned — automatically removes every spell granted by that graft from the actor's Spellbook.

### GM-Enforced Graft Permissions

Because implanting or excising a bone graft is a surgical, narrative event, management actions are restricted to **Assistant Gamemaster** and **Gamemaster** roles (`role >= ASSISTANT`):

| Action on a Bone Graft | Player / Trusted Player | Assistant GM / GM |
| :--- | :---: | :---: |
| View item & inspect Spell Pool | Allowed | Allowed |
| Attune / Unattune / Change Attunement | Blocked *(UI disabled + guarded)* | Allowed |
| Toggle Equipped state | Hidden & Blocked | Synced automatically with Attuned |
| Remove *Magical* property while attuned | Blocked | Allowed *(auto-unattunes & seals spells)* |
| Delete Bone Graft from Actor | Hidden & Blocked | Allowed *(auto-seals granted spells)* |
| Create pre-attuned Bone Graft | Forced unattuned | Allowed |

---

## Requirements

| Dependency | Version |
| :--- | :--- |
| **Foundry Virtual Tabletop** | `v14` (minimum & verified) |
| **Game System** | `dnd5e` |

---

## Installation & Updates

### Install via Manifest URL *(Recommended)*

1. Open Foundry VTT and go to **Add-on Modules**.
2. Click **Install Module**.
3. Paste the following URL into the **Manifest URL** field at the bottom:
   ```text
   https://github.com/Xiques-L/grafted/releases/latest/download/module.json
   ```
4. Click **Install**.
5. Launch your `dnd5e` world, open **Manage Modules**, enable **GRAFTED**, and save.

### Automatic Updates

Once installed via the Manifest URL above, Foundry VTT v14 automatically checks GitHub Releases for new versions whenever you click **Check for Updates**. See [CHANGELOG.md](CHANGELOG.md) for full release history.

---

## World Settings

Configure GRAFTED under **Game Settings → Configure Settings → GRAFTED** (GM-only, world scope):

| Setting | Key | Default | Description |
| :--- | :--- | :---: | :--- |
| **Base Graft Slots (Before CON Mod)** | `grafted.baseSlots` | `1` | Base number of safe graft slots added to each character's Constitution modifier (`minimum 1`). |
| **Rejection Max HP Penalty per Excess Graft** | `grafted.rejectionHpPenalty` | `5` | Maximum HP subtracted via `hp.tempmax` for every attuned item exceeding the character's safe graft limit. Set to `0` to disable. |

---

## Usage Guide

1. **Create a Bone Graft:**
   In the **Items** sidebar, click **Create Item** and choose **Bone Graft** as the type. Configure its name, artwork, description, rarity, weight, price, and attunement requirement (*Attunement Required* / *Attunement Optional*).
2. **Attach a Spell Pool *(Optional)*:**
   Open the Bone Graft's **Details** tab, scroll to **Bone Graft Spell Pool**, and drag-and-drop any `dnd5e` Spell items into the drop zone.
3. **Implant on a Character:**
   Drag the Bone Graft onto a character sheet — it appears under the **Bone Grafts** inventory section. As a **GM** or **Assistant GM**, attune the Bone Graft to complete the grafting:
   - The item is automatically marked equipped.
   - All spells in its Spell Pool are unlocked in the character's Spellbook.
   - Safe capacity and any Rejection Max HP penalty update immediately.
4. **Remove or Excise a Graft:**
   As a **GM** or **Assistant GM**, unattune or delete the Bone Graft. All granted spells are automatically sealed and removed, and any excess rejection penalty is lifted.

---

## Technical Reference

### Document Type & Localization Keys

- **Item Subtype:** `grafted.boneGraft`
- **Localization:** [`lang/en.json`](lang/en.json)

### Flags

| Target Document | Flag Key | Type | Description |
| :--- | :--- | :--- | :--- |
| `Item` (`grafted.boneGraft`) | `flags.grafted.spellPool` | `string[]` | Array of Spell Document UUIDs granted while the Bone Graft is attuned. |
| `Item` (`spell`) | `flags.grafted.grantedBy` | `string` | Embedded Item ID of the Bone Graft that granted this spell on the owning Actor. |

### Repository Structure

```text
grafted/
├── .github/
│   └── workflows/
│       └── release.yml             # Automated Release Please + Foundry asset packaging
├── lang/
│   └── en.json                     # English localization strings
├── main.js                         # Bone Graft DataModel, capacity/rejection math, spell pools, permissions
├── module.json                     # Foundry VTT v14 module manifest
├── release-please-config.json      # Changelog & version sync config
├── .release-please-manifest.json   # Release Please version state
├── release.ps1                     # Local release script using GitHub CLI (gh)
├── CHANGELOG.md                    # Auto-generated release changelog
└── README.md                       # Documentation
```

---

## Release Workflow & Contributing

This repository uses **Release Please** and [Conventional Commits](https://www.conventionalcommits.org/) to automate semantic versioning, `CHANGELOG.md` updates, `module.json` syncing, and Foundry VTT `.zip` packaging:

- `fix: ...` — Patch release (**Bug Fixes**)
- `perf: ...` — Patch release (**Performance Improvements**)
- `feat: ...` — Minor release (**Features**)
- `feat!: ...` — Major release (**Breaking Changes**)

### Local Releases with GitHub CLI (`gh`)

You can also cut and publish a full Foundry VTT release directly from Windows using [`release.ps1`](release.ps1) (requires [GitHub CLI](https://cli.github.com/) logged in via `gh auth login`):

```powershell
# Preview next version, CHANGELOG.md entry, and module.zip contents
.\release.ps1 -DryRun

# Auto-detect version from Conventional Commits, update CHANGELOG.md & module.json, tag, and publish
.\release.ps1

# Force a specific bump or explicit version
.\release.ps1 -Bump patch
.\release.ps1 -Version 1.2.0
```

Found a bug or have a feature idea? Open an issue on [GitHub Issues](https://github.com/Xiques-L/grafted/issues).
