const MODULE_ID = "grafted";
const BONE_TYPE = `${MODULE_ID}.boneGraft`;
console.log(`[${MODULE_ID}] main.js loaded (v1.1.0)`);

function canManageBoneGraft(user = game.user) {
  return Boolean(user && user.role >= CONST.USER_ROLES.ASSISTANT);
}

function getPropertySet(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  return null;
}

/* -------------------------------------------- */
/* 1. Register Custom Item Subtype & Settings   */
/* -------------------------------------------- */
Hooks.once("init", () => {
  // Register World Settings
  game.settings.register(MODULE_ID, "baseSlots", {
    name: "Base Graft Slots (Before CON Mod)",
    hint: "Added to the character's Constitution modifier to set safe graft capacity (default: 1).",
    scope: "world",
    config: true,
    type: Number,
    default: 1,
    onChange: () => refreshAllCharacters()
  });

  game.settings.register(MODULE_ID, "rejectionHpPenalty", {
    name: "Rejection Max HP Penalty per Excess Graft",
    hint: "Max HP lost for each attuned item past the character's safe graft limit (set to 0 to disable).",
    scope: "world",
    config: true,
    type: Number,
    default: 5,
    onChange: () => refreshAllCharacters()
  });

  // 1. Copy Equipment properties (Magical, Focus, etc.) to Bone Grafts
  if (CONFIG.DND5E?.validProperties?.equipment) {
    CONFIG.DND5E.validProperties[BONE_TYPE] = new Set(CONFIG.DND5E.validProperties.equipment);
  }

  // 2. Register "grafted.boneGraft" DataModel extending dnd5e's EquipmentData
  const EquipmentData = dnd5e?.dataModels?.item?.EquipmentData ?? CONFIG.Item.dataModels?.equipment;

  if (EquipmentData) {
    class BoneGraftData extends EquipmentData {
      static get compendiumBrowserFilters() {
        const filters = super.compendiumBrowserFilters;
        filters.set("properties", this.compendiumBrowserPropertiesFilter(BONE_TYPE));
        return filters;
      }

      static get inventorySection() {
        return {
          id: "boneGrafts",
          order: 50,
          label: `TYPES.Item.${BONE_TYPE}Pl`,
          groups: { type: BONE_TYPE },
          columns: ["price", "weight", "controls"]
        };
      }

      prepareBaseData() {
        super.prepareBaseData();
        this.quantity = 1;
        this.equipped = Boolean(this.attuned);
      }

      prepareDerivedData() {
        super.prepareDerivedData();
        this.type.label = CONFIG.DND5E.equipmentTypes[this.type.value]
          ?? game.i18n.localize(CONFIG.Item.typeLabels?.[this.parent.type] ?? `TYPES.Item.${BONE_TYPE}`);
      }

      async getSheetData(context) {
        await super.getSheetData(context);
        context.parts = context.parts.filter(p => p !== "dnd5e.field-uses");
      }

      async _preCreate(data, options, user) {
        if ((await super._preCreate(data, options, user)) === false) return false;
        const attuned = canManageBoneGraft(user) ? Boolean(this.attuned) : false;
        this.updateSource({ quantity: 1, attuned, equipped: attuned });
      }

      async _preUpdate(changed, options, user) {
        if ((await super._preUpdate(changed, options, user)) === false) return false;

        if (foundry.utils.hasProperty(changed, "system.quantity")) {
          foundry.utils.setProperty(changed, "system.quantity", 1);
        }

        const hasAttunedChange = foundry.utils.hasProperty(changed, "system.attuned");
        const hasAttunementChange = foundry.utils.hasProperty(changed, "system.attunement");
        const hasEquippedChange = foundry.utils.hasProperty(changed, "system.equipped");
        const hasPropsChange = foundry.utils.hasProperty(changed, "system.properties");

        const nextAttuned = hasAttunedChange
          ? Boolean(foundry.utils.getProperty(changed, "system.attuned"))
          : Boolean(this.attuned);
        const nextAttunement = hasAttunementChange
          ? (foundry.utils.getProperty(changed, "system.attunement") ?? "")
          : (this.attunement ?? "");
        const nextProps = hasPropsChange
          ? foundry.utils.getProperty(changed, "system.properties")
          : null;
        const propSet = getPropertySet(nextProps);
        const removesMagic = Boolean(
          this.properties?.has("mgc") && (
            (propSet && !propSet.has("mgc")) ||
            (nextProps && !propSet && typeof nextProps === "object" && nextProps.mgc === false)
          )
        );

        if (!canManageBoneGraft(user)) {
          const attunedChanged = hasAttunedChange && (nextAttuned !== Boolean(this.attuned));
          const attunementChanged = hasAttunementChange && (nextAttunement !== (this.attunement ?? ""));
          const equippedChanged = hasEquippedChange
            && (Boolean(foundry.utils.getProperty(changed, "system.equipped")) !== Boolean(this.equipped));
          const removesMagicWhileAttuned = removesMagic && Boolean(this.attuned);

          if (attunedChanged || attunementChanged || equippedChanged || removesMagicWhileAttuned) {
            if (user?.id === game.user?.id) {
              ui.notifications.warn(game.i18n.localize("GRAFTED.AttuneRestrictedWarn"));
            }
            return false;
          }
          return;
        }

        // Assistant GM+: if attunement type is cleared or Magical is removed while attuned,
        // explicitly unattune so updateItem seals granted spells too.
        let effectiveAttuned = nextAttuned;
        if (removesMagic) {
          foundry.utils.setProperty(changed, "system.attunement", "");
          if (effectiveAttuned) {
            effectiveAttuned = false;
            foundry.utils.setProperty(changed, "system.attuned", false);
          }
        } else if (hasAttunementChange && !nextAttunement && effectiveAttuned) {
          effectiveAttuned = false;
          foundry.utils.setProperty(changed, "system.attuned", false);
        }

        if (hasAttunedChange || hasEquippedChange || (effectiveAttuned !== Boolean(this.equipped))) {
          foundry.utils.setProperty(changed, "system.equipped", effectiveAttuned);
        }
      }

      async _preDelete(options, user) {
        if (!canManageBoneGraft(user)) {
          if (user?.id === game.user?.id) {
            ui.notifications.warn(game.i18n.localize("GRAFTED.DeleteRestrictedWarn"));
          }
          return false;
        }
        return super._preDelete(options, user);
      }
    }

    CONFIG.Item.dataModels[BONE_TYPE] = BoneGraftData;
    console.log(`[${MODULE_ID}] Registered DataModel for ${BONE_TYPE}`);
  } else {
    console.error(`[${MODULE_ID}] Could not find dnd5e EquipmentData during init!`);
  }

  // 3. Register dnd5e's default ItemSheet5e for Bone Grafts
  const ItemSheet5e = dnd5e?.applications?.item?.ItemSheet5e;
  if (ItemSheet5e) {
    foundry.applications.apps.DocumentSheetConfig.registerSheet(Item, MODULE_ID, ItemSheet5e, {
      types: [BONE_TYPE],
      makeDefault: true,
      label: "Bone Graft Sheet"
    });
  } else if (CONFIG.Item.sheetClasses?.equipment) {
    CONFIG.Item.sheetClasses[BONE_TYPE] = foundry.utils.deepClone(CONFIG.Item.sheetClasses.equipment);
  }

  if (CONFIG.Item.typeIcons) {
    CONFIG.Item.typeIcons[BONE_TYPE] = "fa-solid fa-bone";
  }
});

/* -------------------------------------------- */
/* 2. CON-Based Safe Grafts & Rejection Strain  */
/* -------------------------------------------- */
function wrapSystemPrototypeFromActor(actor) {
  if (!actor || actor.type !== "character" || !actor.system) return false;
  const proto = Object.getPrototypeOf(actor.system);
  if (!proto || typeof proto.prepareDerivedData !== "function") return false;
  if (proto._graftedWrapped) return true;

  const origPrepareDerivedData = proto.prepareDerivedData;
  proto.prepareDerivedData = function (...args) {
    const res = origPrepareDerivedData.apply(this, args);
    applyGraftCapacityAndRejection(this.parent, this);
    return res;
  };
  proto._graftedWrapped = true;
  console.log(`[${MODULE_ID}] Wrapped CharacterData.prototype.prepareDerivedData`);
  return true;
}

function applyGraftCapacityAndRejection(actor, systemData) {
  const sys = systemData ?? actor?.system;
  if (!actor || actor.type !== "character") return;
  if (!sys?.attributes?.attunement) return;

  const baseSlots = Number(game.settings.get(MODULE_ID, "baseSlots") ?? 1);
  const hpPenalty = Number(game.settings.get(MODULE_ID, "rejectionHpPenalty") ?? 5);

  const conMod = Number(sys.abilities?.con?.mod ?? 0);
  const targetMax = Math.max(1, baseSlots + conMod);

  const currentMax = Number(sys.attributes.attunement.max ?? 3);
  const aeBonus = Math.max(0, currentMax - 3);

  sys.attributes.attunement.max = Math.max(1, targetMax + aeBonus);

  if (hpPenalty > 0 && actor.items) {
    const attunedCount = Array.from(actor.items.values()).filter(i => Boolean(i.system?.attuned)).length;
    const excessGrafts = Math.max(0, attunedCount - sys.attributes.attunement.max);

    if (excessGrafts > 0) {
      sys.attributes.hp.tempmax =
        Number(sys.attributes.hp.tempmax ?? 0) - (excessGrafts * hpPenalty);
    }
  }
}

function refreshAllCharacters() {
  for (const actor of Array.from(game.actors?.values() ?? [])) {
    if (actor?.type === "character") {
      wrapSystemPrototypeFromActor(actor);
      actor.reset();
      if (actor.sheet?.rendered) actor.sheet.render(false);
    }
  }
}

Hooks.once("ready", () => {
  wrapBoneGraftPermissions();
  refreshAllCharacters();
  startItemSheetObserver();
});

Hooks.on("createActor", (actor) => {
  if (actor?.type === "character") {
    wrapSystemPrototypeFromActor(actor);
    actor.reset();
    if (actor.sheet?.rendered) actor.sheet.render(false);
  }
});

/* -------------------------------------------- */
/* 3. Grant / Remove Spell Pools on Attunement  */
/* -------------------------------------------- */
Hooks.on("updateItem", async (item, changes, options, userId) => {
  if (game.user.id !== userId) return;
  if (!item?.parent || item.parent.documentName !== "Actor") return;
  if (!foundry.utils.hasProperty(changes, "system.attuned")) return;

  const actor = item.parent;
  const isAttuned = Boolean(item.system.attuned);
  const spellUuids = item.getFlag(MODULE_ID, "spellPool") || [];
  if (!spellUuids.length) return;

  if (isAttuned) {
    const existingGranted = Array.from(actor.items.values()).filter(
      i => i.type === "spell" && i.getFlag(MODULE_ID, "grantedBy") === item.id
    );
    if (existingGranted.length > 0) return;

    const spellsToAdd = [];
    for (const uuid of spellUuids) {
      const spellDoc = await fromUuid(uuid);
      if (!spellDoc) continue;
      const spellData = spellDoc.toObject();
      foundry.utils.setProperty(spellData, `flags.${MODULE_ID}.grantedBy`, item.id);
      spellsToAdd.push(spellData);
    }

    if (spellsToAdd.length) {
      await actor.createEmbeddedDocuments("Item", spellsToAdd);
      ui.notifications.info(`Grafted ${item.name}: unlocked ${spellsToAdd.length} spell(s).`);
    }
  } else {
    const grantedSpells = Array.from(actor.items.values()).filter(
      i => i.type === "spell" && i.getFlag(MODULE_ID, "grantedBy") === item.id
    );
    if (grantedSpells.length) {
      await actor.deleteEmbeddedDocuments("Item", grantedSpells.map(s => s.id));
      ui.notifications.info(`Removed ${item.name}: sealed ${grantedSpells.length} spell(s).`);
    }
  }
});

Hooks.on("deleteItem", async (item, options, userId) => {
  if (game.user.id !== userId) return;
  if (item?.type !== BONE_TYPE) return;
  if (!item?.parent || item.parent.documentName !== "Actor") return;

  const actor = item.parent;
  const grantedSpells = Array.from(actor.items.values()).filter(
    i => i.type === "spell" && i.getFlag(MODULE_ID, "grantedBy") === item.id
  );
  if (grantedSpells.length) {
    await actor.deleteEmbeddedDocuments("Item", grantedSpells.map(s => s.id));
    ui.notifications.info(`Removed ${item.name}: sealed ${grantedSpells.length} spell(s).`);
  }
});

/* -------------------------------------------- */
/* 4. Bone Graft Permissions & Sheet Controls   */
/* -------------------------------------------- */
function wrapBoneGraftPermissions() {
  // Hide Delete button & context menu Delete option for players below Assistant GM
  const Item5e = dnd5e?.documents?.Item5e ?? CONFIG.Item?.documentClass;
  if (Item5e?.prototype && !Item5e.prototype._graftedCanDeleteWrapped) {
    const desc = Object.getOwnPropertyDescriptor(Item5e.prototype, "canDelete");
    if (desc?.get) {
      Object.defineProperty(Item5e.prototype, "canDelete", {
        configurable: true,
        get() {
          if (this.type === BONE_TYPE && !canManageBoneGraft(game.user)) return false;
          return desc.get.call(this);
        }
      });
      Item5e.prototype._graftedCanDeleteWrapped = true;
    }
  }

  // Hide Equip/Unequip button & disable Attune button for players on all dnd5e actor sheets
  const CharacterSheet = dnd5e?.applications?.actor?.CharacterActorSheet;
  let baseProto = CharacterSheet?.prototype ? Object.getPrototypeOf(CharacterSheet.prototype) : null;
  while (baseProto && !Object.prototype.hasOwnProperty.call(baseProto, "_prepareItemPhysical")) {
    baseProto = Object.getPrototypeOf(baseProto);
  }
  baseProto ??= dnd5e?.applications?.actor?.BaseActorSheet?.prototype;

  if (baseProto && typeof baseProto._prepareItemPhysical === "function" && !baseProto._graftedItemControlsWrapped) {
    const origPrepareItemPhysical = baseProto._prepareItemPhysical;
    baseProto._prepareItemPhysical = async function (item, ctx) {
      const res = await origPrepareItemPhysical.call(this, item, ctx);
      if (item?.type === BONE_TYPE) {
        ctx.equip = { applicable: false };
        if (ctx.attunement?.applicable && !canManageBoneGraft(game.user)) {
          ctx.attunement.disabled = true;
          ctx.attunement.title = "GRAFTED.AttuneRestrictedTooltip";
        }
      }
      return res;
    };
    baseProto._graftedItemControlsWrapped = true;
  }
}

Hooks.on("dnd5e.getItemContextOptions", (item, options) => {
  if (item?.type !== BONE_TYPE) return;

  const isAllowed = canManageBoneGraft(game.user);
  for (let i = options.length - 1; i >= 0; i--) {
    const label = options[i]?.label;
    const isEquipOption = label === "DND5E.ContextMenuActionEquip" || label === "DND5E.ContextMenuActionUnequip";
    const isAttuneOption = label === "DND5E.ContextMenuActionAttune" || label === "DND5E.ContextMenuActionUnattune";
    if (isEquipOption || (!isAllowed && isAttuneOption)) {
      options.splice(i, 1);
    }
  }
});

function applyBoneGraftSheetRestrictions(sheetEl, item) {
  sheetEl.querySelector(".sheet-header .common-fields .quantity")?.remove();

  if (!canManageBoneGraft(game.user)) {
    const tooltip = game.i18n.localize("GRAFTED.AttuneRestrictedTooltip");
    for (const selector of ['[name="system.attuned"]', '[name="system.attunement"]']) {
      for (const el of sheetEl.querySelectorAll(selector)) {
        el.disabled = true;
        el.setAttribute("disabled", "");
        el.dataset.tooltip = tooltip;
      }
    }
    if (item.system?.attuned) {
      for (const el of sheetEl.querySelectorAll('[name="system.properties.mgc"], [name="system.properties"][value="mgc"]')) {
        el.disabled = true;
        el.setAttribute("disabled", "");
        el.dataset.tooltip = tooltip;
      }
    }
  }
}

/* -------------------------------------------- */
/* 5. Spell Pool UI on Bone Graft Item Sheets   */
/* -------------------------------------------- */
Hooks.on("renderItemSheet5e", (app, element) => {
  if (app.document?.type !== BONE_TYPE) return;
  applyBoneGraftSheetRestrictions(element, app.document);
});

function injectBoneGraftSpellPool() {
  const allActors = Array.from(game.actors?.values() ?? []);
  const allActorItems = [];
  for (const a of allActors) {
    for (const it of Array.from(a.items?.values() ?? [])) {
      allActorItems.push(it);
    }
  }
  const allWorldItems = Array.from(game.items?.values() ?? []);
  const candidateItems = allActorItems.concat(allWorldItems);

  const sheetEls = Array.from(document.querySelectorAll(".application.sheet.item, .window-app.sheet.item, .sheet.item"));
  for (const sheetEl of sheetEls) {
    const uuid = sheetEl.dataset?.uuid;
    const item =
      (uuid && typeof fromUuidSync === "function" ? fromUuidSync(uuid) : null) ??
      candidateItems.find(i => sheetEl.id?.includes(i.id));

    // Only modify native Bone Graft items
    if (!item || item.type !== BONE_TYPE) continue;

    applyBoneGraftSheetRestrictions(sheetEl, item);

    const detailsTab =
      sheetEl.querySelector('.tab[data-tab="details"]') ??
      sheetEl.querySelector('[data-application-part="details"]') ??
      sheetEl.querySelector(".sheet-body");
    if (!detailsTab || detailsTab.querySelector(".grafted-settings-box")) continue;

    const spellUuids = item.getFlag(MODULE_ID, "spellPool") || [];

    const box = document.createElement("fieldset");
    box.className = "grafted-settings-box";
    box.style.marginTop = "12px";
    box.innerHTML = `
      <legend>Bone Graft Spell Pool</legend>
      <p class="hint" style="font-size: 12px; opacity: 0.85; margin-top: 4px;">
        Drag & drop Spells below. They automatically unlock in the bearer's Spellbook while attuned.
      </p>
      <ul class="grafted-spell-list" style="list-style: none; padding: 0; margin: 6px 0;">
        <li style="padding: 8px; border: 1px dashed rgba(128,128,128,0.4); border-radius: 4px; text-align: center; opacity: 0.7; font-size: 12px;">
          Loading spell pool...
        </li>
      </ul>
    `;

    detailsTab.appendChild(box);

    const listEl = box.querySelector(".grafted-spell-list");

    (async () => {
      const spellItems = (await Promise.all(spellUuids.map(u => fromUuid(u)))).filter(Boolean);
      if (!listEl) return;

      if (!spellItems.length) {
        listEl.innerHTML = `
          <li style="padding: 8px; border: 1px dashed rgba(128,128,128,0.4); border-radius: 4px; text-align: center; opacity: 0.7; font-size: 12px;">
            Drop spell items here
          </li>
        `;
      } else {
        listEl.innerHTML = spellItems.map(s => `
          <li style="display: flex; align-items: center; justify-content: space-between; padding: 4px 8px; border: 1px solid rgba(128,128,128,0.35); border-radius: 4px; margin-bottom: 4px;">
            <span><img src="${s.img}" width="18" height="18" style="vertical-align: middle; margin-right: 6px; border: none;"/>${s.name}</span>
            <a class="remove-grafted-spell" data-uuid="${s.uuid}" title="Remove Spell"><i class="fas fa-trash"></i></a>
          </li>
        `).join("");

        listEl.querySelectorAll(".remove-grafted-spell").forEach(btn => {
          btn.addEventListener("click", async (ev) => {
            ev.preventDefault();
            const uuidToRemove = ev.currentTarget.dataset.uuid;
            const current = item.getFlag(MODULE_ID, "spellPool") || [];
            await item.setFlag(MODULE_ID, "spellPool", current.filter(u => u !== uuidToRemove));
          });
        });
      }
    })();

    box.addEventListener("dragover", (ev) => ev.preventDefault());
    box.addEventListener("drop", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      let data;
      try {
        data = JSON.parse(ev.dataTransfer.getData("text/plain"));
      } catch {
        return;
      }
      if (data.type !== "Item" || !data.uuid) return;

      const droppedDoc = await fromUuid(data.uuid);
      if (!droppedDoc || droppedDoc.type !== "spell") {
        return ui.notifications.warn("Only Spells can be added to a Bone Graft Spell Pool.");
      }

      const current = item.getFlag(MODULE_ID, "spellPool") || [];
      if (!current.includes(data.uuid)) {
        await item.setFlag(MODULE_ID, "spellPool", [...current, data.uuid]);
      }
    });
  }
}

let _itemObserver = null;
let _itemScheduled = false;

function startItemSheetObserver() {
  if (_itemObserver || !document.body) return;
  _itemObserver = new MutationObserver(() => {
    if (_itemScheduled) return;
    _itemScheduled = true;
    requestAnimationFrame(() => {
      _itemScheduled = false;
      _itemObserver.disconnect();
      try {
        injectBoneGraftSpellPool();
      } finally {
        _itemObserver.observe(document.body, { childList: true, subtree: true });
      }
    });
  });
  _itemObserver.observe(document.body, { childList: true, subtree: true });
  injectBoneGraftSpellPool();
}