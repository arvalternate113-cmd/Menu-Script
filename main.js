import { world, system, ItemStack, Enchantment } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

const PREFIX = "cc_";
const DEFAULTS = {
  tpa_cooldown: 20,
  tpa_delay: 5,
  rtp_cooldown: 120,
  rtp_delay: 10,
  rtp_min: 1000,
  rtp_max: 5000,
  rtp_ignore_oceans: true,
  rtp_disable_end: true,
  home_cooldown: 0,
  home_delay: 0,
  home_bed_mode: false,
  spawn_x: 0,
  spawn_y: 0,
  spawn_z: 0,
  money_scoreboard: "money",
  combat_scoreboard: "",
  enable_tpa: true,
  enable_rtp: true,
  enable_withdraw: true,
  enable_money_withdraw: true,
  enable_money_send: true,
  enable_home: true,
  enable_spawn: true,
  enable_codes: true,
  codes_admin_notify: true,
  enable_warps: true,
  warp_public: false,
  tpa_block_tag: "",
  rtp_block_tag: "",
  home_block_tag: "",
  spawn_block_tag: "",
  spawn_dimension: "minecraft:overworld",
  warp_block_tag: "",
  menu_title: "Menu",
  enable_shop: true,
  enable_trade: true,
  trade_cooldown: 30,
  trade_block_tag: "",
  trade_untradable: "",
  enable_pm: true,
  enable_teams: true,
  enable_message_bot: false,
  message_bot_delay: 60,
  enable_matchmaking: true,
};

const cooldowns = {};
const tpaPending = {};
const rtpTimers = {};
const homePending = {};
const msgBotState = { lastIndex: -1, lastRun: 0 };
const tradeOffers = {};
const tradeRequests = {};
const tradeBuilds = {};
const spectating = {};

const MENU_BUTTONS = {
  tpa:     { label: "§l§6Teleport to a player", setting: "enable_tpa" },
  rtp:     { label: "§l§3Random Teleport",       setting: "enable_rtp" },
  withdraw:{ label: "§l§eMoney",                  setting: "enable_withdraw" },
  home:    { label: "§l§aGo Home",               setting: "enable_home" },
  sethome: { label: "§l§2Set Home",              setting: "enable_home" },
  spawn:   { label: "§l§5Spawn",                 setting: "enable_spawn" },
  codes:   { label: "§l§dCodes",                 setting: "enable_codes" },
  warps:   { label: "§l§5Warps",                 setting: "enable_warps" },
  shop:    { label: "§l§6Shop",                  setting: "enable_shop" },
  trade:   { label: "§l§bTrade",                 setting: "enable_trade" },
  pm:      { label: "§l§dPrivate Message",       setting: "enable_pm" },
  teams:   { label: "§l§bTeams",                 setting: "enable_teams" },
  layout:  { label: "§l§8Menu Layout", setting: null },
  settings:{ label: "§l§4Settings",               setting: null },
};
const DEFAULT_MENU_ORDER = ["tpa","rtp","withdraw","home","sethome","spawn","codes","warps","shop","trade","pm","teams","layout","settings"];

function getSetting(key) {
  const val = world.getDynamicProperty(PREFIX + key);
  return val !== undefined && val !== null ? val : DEFAULTS[key];
}

function setSetting(key, val) {
  world.setDynamicProperty(PREFIX + key, val);
}

function getMenuLayout(playerName) {
  const data = world.getDynamicProperty(PREFIX + "menulayout_" + playerName);
  if (data) { try { const arr = JSON.parse(data); if (Array.isArray(arr) && arr.length) return arr; } catch {} }
  const defRaw = world.getDynamicProperty(PREFIX + "default_menu_layout");
  if (defRaw) { try { const arr = JSON.parse(defRaw); if (Array.isArray(arr) && arr.length) return arr; } catch {} }
  return [...DEFAULT_MENU_ORDER];
}
function setMenuLayout(playerName, order) {
  world.setDynamicProperty(PREFIX + "menulayout_" + playerName, JSON.stringify(order));
}

function inCombat(player) {
  const name = String(getSetting("combat_scoreboard"));
  if (!name) return false;
  const obj = world.scoreboard.getObjective(name);
  if (!obj) return false;
  try { return obj.getScore(player) > 0; } catch { return false; }
}

function isOperator(player) {
  try {
    if (typeof player.hasPermission === "function") {
      return player.hasPermission("operator");
    }
  } catch {}
  return player.hasTag("op");
}

function hasBlockTag(player, settingKey) {
  const tagsStr = String(getSetting(settingKey));
  if (!tagsStr) return false;
  return tagsStr.split(",").map(t => t.trim()).filter(t => t).some(t => player.hasTag(t));
}

function getObjective(name) {
  let obj = world.scoreboard.getObjective(name);
  if (!obj) {
    obj = world.scoreboard.addObjective(name, name);
  }
  return obj;
}

function getScore(player, objective) {
  try {
    return objective.getScore(player);
  } catch {
    return 0;
  }
}

function setScore(player, objective, val) {
  try {
    objective.setScore(player, val);
  } catch {
    objective.addScore(player, val - getScore(player, objective));
  }
}

function addScore(player, objective, amount) {
  try {
    objective.addScore(player, amount);
  } catch {
    setScore(player, objective, getScore(player, objective) + amount);
  }
}

function makeMoneyItem(amount) {
  const item = new ItemStack("minecraft:paper", 1);
  item.nameTag = `§l§a$${amount}`;
  item.setLore([`§7Right-click to redeem`, `§eValue: ${amount}`]);
  return item;
}

system.run(() => {
  for (const [key, val] of Object.entries(DEFAULTS)) {
    if (world.getDynamicProperty(PREFIX + key) === undefined) {
      world.setDynamicProperty(PREFIX + key, val);
    }
  }

  const hasChat = (world.beforeEvents && world.beforeEvents.chatSend) ||
                  (world.events && world.events.beforeChat);

  if (hasChat) {
    const src = world.beforeEvents && world.beforeEvents.chatSend
      ? world.beforeEvents.chatSend
      : world.events.beforeChat;
    src.subscribe((event) => {
      try {
        const msg = event.message;
        if (!msg.startsWith("!")) return;
        const player = event.sender;
        const parts = msg.substring(1).trim().split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const args = parts.slice(1);
        let handled = true;
        switch (cmd) {
          case "tpa": cmdTpa(player, args); break;
          case "tpaccept": cmdTpaccept(player, args); break;
          case "tpdeny": cmdTpdeny(player, args); break;
          case "rtp": cmdRtp(player, args); break;
          case "withdraw": cmdWithdraw(player, args); break;
          case "home": cmdHome(player, args); break;
          case "sethome": cmdSetHome(player, args); break;
          case "spawn": cmdSpawn(player, args); break;
          case "warp": showWarpMenu(player); break;
          case "setwarp": cmdAddWarp(player, args); break;
          case "delwarp": cmdRemoveWarp(player, args); break;
          case "code": case "codes": showCodeMenu(player); break;
          case "shop": showShopMenu(player); break;
          case "trade": showTradeMenu(player); break;
          case "settings": case "setting": cmdSettings(player, args); break;
          case "join": case "j": cmdJoin(player, args); break;
          case "leave": cmdLeaveQueue(player); break;
          default: handled = false; break;
        }
        if (handled) event.cancel = true;
      } catch {}
    });
    world.sendMessage("§a[ChatCommands] Chat hooks active! Use §e!<command>");
  } else {
    world.sendMessage("§a[ChatCommands] Using Compass UI! Right-click the Command Compass.");
  }

  const ptRaw = world.getDynamicProperty("cc_player_team");
  const tdRaw = world.getDynamicProperty("cc_teams_data");
  if (ptRaw) {
    try {
      const pt = JSON.parse(String(ptRaw));
      const td = tdRaw ? (JSON.parse(String(tdRaw)) || {}) : {};
      let changed = false, removed = 0;
      for (const [pname, tname] of Object.entries(pt)) {
        if (!td[tname]) { delete pt[pname]; changed = true; removed++; }
      }
      if (changed) { world.setDynamicProperty("cc_player_team", JSON.stringify(pt)); world.sendMessage(`§a[ChatCommands] Cleaned up ${removed} orphaned team member(s).`); }
    } catch {}
  }
});

const compassMissing = {};

system.runInterval(() => {
  for (const player of world.getPlayers()) {
    const inv = player.getComponent("inventory").container;
    let found = false;
    for (let i = 0; i < inv.size; i++) {
      const item = inv.getItem(i);
      if (item && item.typeId === "minecraft:compass") {
        const name = item.nameTag || "";
        const lore = item.getLore() || [];
        if (name.includes("Menu") || (lore.length > 0 && lore[0].includes("Menu"))) {
          found = true;
          break;
        }
      }
    }

    const key = player.name;
    if (found) {
      compassMissing[key] = 0;
      continue;
    }

    compassMissing[key] = (compassMissing[key] || 0) + 1;
    if (compassMissing[key] < 3) continue;

    compassMissing[key] = 0;

    let given = false;
    if (typeof player.runCommand === "function") {
      try {
        const r = player.runCommand(`give @s compass 1 0 {"item_lock":{"mode":"lock_in_inventory"},"keep_on_death":{}}`);
        given = r === undefined || typeof r !== "object" || r.successCount > 0;
      } catch {}
    }
    if (!given) {
      const compass = new ItemStack("minecraft:compass", 1);
      compass.nameTag = "§6Menu";
      compass.setLore(["§7Right-click to open commands"]);
      inv.addItem(compass);
      given = true;
    }
    if (given) {
      for (let i = 0; i < inv.size; i++) {
        const item = inv.getItem(i);
        if (item && item.typeId === "minecraft:compass" && (!item.nameTag || !item.nameTag.includes("Menu"))) {
          item.nameTag = "§6Menu";
          item.setLore(["§7Right-click to open commands"]);
          inv.setItem(i, item);
          break;
        }
      }
    }
  }
}, 100);

if (world.afterEvents && world.afterEvents.itemUse) {
  world.afterEvents.itemUse.subscribe((event) => {
    const player = event.source;
    const item = event.itemStack;
    if (!item) return;

    if (item.typeId === "minecraft:compass" && item.nameTag === "§6Menu") {
      showCommandMenu(player);
      return;
    }

    executeBinding(player, "right_click");

    if (item.typeId !== "minecraft:paper") return;
    const lore = item.getLore();
    if (!lore || lore.length < 2) return;
    const valueLine = lore[1];
    const amount = parseInt(valueLine.replace(/[^0-9]/g, ""));
    if (isNaN(amount) || amount <= 0) return;
    const name = String(getSetting("money_scoreboard"));
    const obj = world.scoreboard.getObjective(name);
    if (!obj) { player.sendMessage("§cMoney scoreboard not found!"); return; }
    const inv = player.getComponent("inventory").container;
    const slot = player.selectedSlotIndex;
    const current = inv.getItem(slot);
    if (!current || current.typeId !== "minecraft:paper") return;
    if (current.amount > 1) { current.amount--; inv.setItem(slot, current); }
    else { inv.setItem(slot, undefined); }
    addScore(player, obj, amount);
    player.playSound("random.levelup");
    player.sendMessage(`§aRedeemed ${amount} coins!`);
  });
}

function tagMoneyItem(entity) {
  if (!entity || !entity.isValid()) return;
  const itemComp = entity.getComponent("minecraft:item");
  if (!itemComp) return;
  const stack = itemComp.itemStack;
  if (!stack || stack.typeId !== "minecraft:paper") return;
  const lore = stack.getLore();
  if (!lore || lore.length < 2) return;
  const amt = parseInt(lore[1].replace(/[^0-9]/g, ""));
  if (isNaN(amt) || amt <= 0) return;
  stack.nameTag = `§l§a$${amt}`;
}

if (world.afterEvents && world.afterEvents.entitySpawn) {
  world.afterEvents.entitySpawn.subscribe((event) => {
    tagMoneyItem(event.entity);
  });
}

if (world.afterEvents && world.afterEvents.playerLeave) {
  world.afterEvents.playerLeave.subscribe((event) => {
    const p = event.player;
    stopSpectating(p);
    for (const [oid, s] of Object.entries(spectating)) {
      if (s && s.target && s.target.id === p.id) {
        const owner = world.getPlayers().find(pl => pl.id === oid);
        if (owner) { stopSpectating(owner); owner.sendMessage("§cSpectating ended \u2014 target left."); }
      }
    }
    cleanPlayerFromQueue(p);
  });
}

if (world.afterEvents && world.afterEvents.entityHit) {
  world.afterEvents.entityHit.subscribe((event) => {
    if (event.damagingEntity?.typeId === "minecraft:player") {
      executeBinding(event.damagingEntity, "left_click");
    }
  });
}

if (world.afterEvents && world.afterEvents.playerSneak) {
  world.afterEvents.playerSneak.subscribe((event) => {
    executeBinding(event.player, "sneak");
  });
}

if (world.afterEvents && world.afterEvents.playerJump) {
  world.afterEvents.playerJump.subscribe((event) => {
    executeBinding(event.player, "jump");
  });
}

system.runInterval(() => {
  for (const dim of ["overworld", "nether", "the_end"]) {
    try {
      const d = world.getDimension(dim);
      const items = d.getEntities({ type: "minecraft:item" });
      for (const e of items) tagMoneyItem(e);
    } catch {}
  }
  if (Boolean(getSetting("enable_message_bot"))) runMessageBot();
}, 200);

function showCommandMenu(player) {
  const form = new ActionFormData();
  form.title("§l" + String(getSetting("menu_title")));
  const order = getMenuLayout(player.name);
  const actions = [];
  for (const id of order) {
    const btn = MENU_BUTTONS[id];
    if (!btn) continue;
    if (btn.setting && !getSetting(btn.setting)) continue;
    form.button(btn.label);
    actions.push(id);
  }
  form.show(player).then((r) => {
    if (r.canceled) return;
    const id = actions[r.selection];
    switch (id) {
      case "tpa": showTpaMenu(player); break;
      case "rtp": cmdRtp(player, []); break;
      case "withdraw": showMoneyMenu(player); break;
      case "home": cmdHome(player, []); break;
      case "sethome": cmdSetHome(player, []); break;
      case "spawn": cmdSpawn(player, []); break;
      case "codes": showCodeMenu(player); break;
      case "warps": showWarpMenu(player); break;
      case "shop": showShopMenu(player); break;
      case "trade": showTradeMenu(player); break;
      case "pm": showPmForm(player); break;
      case "teams": showTeamMenu(player); break;
      case "layout": showMenuLayout(player); break;
      case "settings": cmdSettings(player, []); break;
    }
  });
}

function showMenuLayout(player) {
  const fullOrder = getMenuLayout(player.name);
  const visible = fullOrder.filter(id => { const b = MENU_BUTTONS[id]; return !b || !b.setting || getSetting(b.setting); });
  const form = new ModalFormData();
  form.title("§l§7Menu Layout");
  const options = visible.map((id, i) => `${i+1}. ${MENU_BUTTONS[id] ? MENU_BUTTONS[id].label.replace(/§[0-9a-fklmnor]/g,"").split("\n")[0].trim() : id}`);
  form.dropdown("§7Button to move", options);
  form.slider("§7Move to position", 1, visible.length, 1, 1);
  form.show(player).then((r) => {
    if (r.canceled) return;
    const [selIdx, newPos] = r.formValues;
    const id = visible[selIdx];
    const currPos = fullOrder.indexOf(id);
    fullOrder.splice(currPos, 1);
    const insertBefore = visible[newPos - 1];
    fullOrder.splice(fullOrder.indexOf(insertBefore), 0, id);
    setMenuLayout(player.name, fullOrder);
    player.sendMessage("§aMenu layout updated! Open the menu to see changes.");
    showMenuLayout(player);
  });
}

function showDefaultMenuLayout(player) {
  const defRaw = world.getDynamicProperty(PREFIX + "default_menu_layout");
  let fullOrder;
  try { const arr = JSON.parse(defRaw); if (Array.isArray(arr) && arr.length) fullOrder = arr; } catch {}
  if (!fullOrder) fullOrder = [...DEFAULT_MENU_ORDER];
  const visible = fullOrder.filter(id => { const b = MENU_BUTTONS[id]; return !b || !b.setting || getSetting(b.setting); });
  const form = new ModalFormData();
  form.title("§l§7Default Menu Layout");
  const options = visible.map((id, i) => `${i+1}. ${MENU_BUTTONS[id] ? MENU_BUTTONS[id].label.replace(/§[0-9a-fklmnor]/g,"").split("\n")[0].trim() : id}`);
  form.dropdown("§7Button to move", options);
  form.slider("§7Move to position", 1, visible.length, 1, 1);
  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [selIdx, newPos] = r.formValues;
    const id = visible[selIdx];
    const currPos = fullOrder.indexOf(id);
    fullOrder.splice(currPos, 1);
    const insertBefore = visible[newPos - 1];
    fullOrder.splice(fullOrder.indexOf(insertBefore), 0, id);
    world.setDynamicProperty(PREFIX + "default_menu_layout", JSON.stringify(fullOrder));
    player.sendMessage("§aDefault menu layout updated! New players will use this order.");
    showDefaultMenuLayout(player);
  });
}

function showTpaMenu(player) {
  const form = new ActionFormData();
  form.title("§l§6Teleport Menu");
  form.button("§l§aSend Request\n§8Teleport to another player");
  form.button("§l§3Incoming Requests\n§8Accept or deny");
  form.button("§l§cCancel My Request\n§8Unsend pending request");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) showTpaSendForm(player);
    else if (r.selection === 1) showTpaRequestsForm(player);
    else cancelTpaRequest(player);
  });
}

function cancelTpaRequest(player) {
  const id = player.id;
  const pending = tpaPending[id];
  if (!pending) { player.sendMessage("§cYou have no pending teleport request."); return; }
  try { system.clearRun(pending.timeout); } catch {}
  try { system.clearRun(pending.timer); } catch {}
  delete tpaPending[id];
  player.sendMessage("§aTeleport request deleted.");
  if (pending.target && pending.target.isValid()) {
    pending.target.sendMessage(`§e${player.name} deleted their teleport request.`);
  }
}

function showTpaSendForm(player) {
  const players = world.getPlayers().filter(p => p.id !== player.id);
  if (players.length === 0) {
    player.sendMessage("§cNo other players online.");
    return;
  }
  const form = new ActionFormData();
  form.title("§l§aSend Teleport Request");
  for (const p of players) form.button(p.name);
  form.show(player).then((r) => {
    if (r.canceled) { showTpaMenu(player); return; }
    cmdTpa(player, [players[r.selection].name]);
  });
}

function showTpaRequestsForm(player) {
  const requests = Object.entries(tpaPending).filter(
    ([, p]) => p.targetId === player.id
  );
  if (requests.length === 0) {
    player.sendMessage("§cNo incoming teleport requests.");
    return;
  }
  const form = new ActionFormData();
  form.title("§l§3Incoming Requests");
  for (const [requesterId] of requests) {
    const r = world.getPlayers().find(pl => pl.id === requesterId);
    form.button(`§e${r ? r.name : "Unknown"}\n§8Wants to teleport to you`);
  }
  form.show(player).then((r) => {
    if (r.canceled) { showTpaMenu(player); return; }
    const [requesterId] = requests[r.selection];
    showTpaRequestAction(player, requesterId);
  });
}

function showTpaRequestAction(player, requesterId) {
  const request = tpaPending[requesterId];
  const requester = world.getPlayers().find(pl => pl.id === requesterId);
  if (!request || !requester || !requester.isValid() || !request.target || !request.target.isValid()) {
    player.sendMessage("§cThat request is no longer valid.");
    return;
  }
  const form = new ActionFormData();
  form.title(`§l${requester.name}`);
  form.button("§l§aAccept");
  form.button("§l§cDeny");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) { showTpaRequestsForm(player); return; }
    if (r.selection === 0) {
      cmdTpaccept(player, [requesterId]);
      showTpaRequestsForm(player);
    } else if (r.selection === 1) {
      cmdTpdeny(player, [requesterId]);
      showTpaRequestsForm(player);
    } else {
      showTpaRequestsForm(player);
    }
  });
}

function showMoneyMenu(player) {
  const sbName = String(getSetting("money_scoreboard"));
  const obj = getObjective(sbName);
  const balance = getScore(player, obj);

  const form = new ActionFormData();
  form.title("§l§eMoney");
  form.body(`§7${sbName} = §f${balance}`);
  if (getSetting("enable_money_withdraw")) form.button("§l§aWithdraw\n§8Take money as item");
  if (getSetting("enable_money_send")) form.button("§l§3Send Money\n§8Transfer to another player");
  form.button("§l§cClose");
  form.show(player).then((r) => {
    if (r.canceled) return;
    let i = 0;
    if (getSetting("enable_money_withdraw") && r.selection === i++) {
      const wf = new ModalFormData();
      wf.title("Withdraw Money");
      wf.textField("Amount", "100");
      wf.show(player).then((wr) => {
        if (wr.canceled) return;
        cmdWithdraw(player, [String(wr.formValues[0])]);
      });
      return;
    }
    if (getSetting("enable_money_send") && r.selection === i++) {
      showSendPlayerSelect(player);
    }
  });
}

function showSendPlayerSelect(player) {
  const players = world.getPlayers().filter(p => p.id !== player.id);
  if (players.length === 0) {
    player.sendMessage("§cNo other players online.");
    return;
  }
  const form = new ActionFormData();
  form.title("§l§3Send Money");
  for (const p of players) form.button(p.name);
  form.show(player).then((r) => {
    if (r.canceled) { showMoneyMenu(player); return; }
    showSendAmountForm(player, players[r.selection]);
  });
}

function showSendAmountForm(player, target) {
  const form = new ModalFormData();
  form.title(`Send Money to ${target.name}`);
  form.textField("Amount", "100");
  form.show(player).then((r) => {
    if (r.canceled) { showSendPlayerSelect(player); return; }
    cmdSendMoney(player, target, parseInt(r.formValues[0]));
  });
}

function cmdSendMoney(player, target, amount) {
  if (isNaN(amount) || amount <= 0) {
    player.sendMessage("§cInvalid amount.");
    return;
  }
  const sbName = String(getSetting("money_scoreboard"));
  const obj = getObjective(sbName);
  const balance = getScore(player, obj);

  if (balance < amount) {
    player.sendMessage(`§cYou only have ${balance} ${sbName}.`);
    return;
  }

  setScore(player, obj, balance - amount);

  const item = makeMoneyItem(amount);
  const inv = target.getComponent("inventory").container;
  const remainder = inv.addItem(item);

  if (remainder) {
    addScore(player, obj, amount);
    player.sendMessage(`§c${target.name}'s inventory is full! Money refunded.`);
  } else {
    player.sendMessage(`§aSent ${amount} ${sbName} to ${target.name}!`);
    target.sendMessage(`§aReceived ${amount} ${sbName} from ${player.name}!`);
    target.playSound("random.levelup");
  }
}

function cmdTpa(player, args) {
  if (args.length < 1) {
    player.sendMessage("§cUsage: /tpa <player>");
    return;
  }

  const target = world.getPlayers().find(
    (p) => p.name.toLowerCase() === args[0].toLowerCase()
  );
  if (!target) {
    player.sendMessage("§cPlayer not found.");
    return;
  }

  if (target.id === player.id) {
    player.sendMessage("§cYou cannot teleport to yourself.");
    return;
  }

  if (inCombat(player)) {
    player.sendMessage("§cYou are in combat!");
    return;
  }

  if (hasBlockTag(player, "tpa_block_tag")) {
    player.sendMessage("§cYou cannot use /tpa.");
    return;
  }

  const id = player.id;
  const cooldown = Number(getSetting("tpa_cooldown"));

  if (cooldowns[id] && cooldowns[id].tpa > Date.now()) {
    const s = Math.ceil((cooldowns[id].tpa - Date.now()) / 1000);
    player.sendMessage(`§cWait ${s}s before using tpa again.`);
    return;
  }

  if (tpaPending[id]) {
    player.sendMessage("§cYou already have a pending teleport request. Cancel it in the TPA menu.");
    return;
  }

  player.sendMessage(
    `§aRequest sent to ${target.name}! Waiting for them to accept...`
  );

  tpaPending[id] = {
    accepted: false,
    start: null,
    startPos: null,
    target,
    targetId: target.id,
    timer: null,
    timeout: system.runTimeout(() => {
      if (tpaPending[id] && !tpaPending[id].accepted) {
        if (player.isValid()) player.sendMessage("§cTeleport request timed out.");
        if (target.isValid()) target.sendMessage(`§e${player.name}\u2019s teleport request timed out.`);
        delete tpaPending[id];
      }
    }, 30000),
  };

  const autoPt = getPlayerTeamMap();
  const autoReqTeam = autoPt[player.name];
  const autoTgtTeam = autoPt[target.name];
  if (autoReqTeam && autoTgtTeam && autoReqTeam === autoTgtTeam) {
    const autoTeams = getTeamsData();
    const team = autoTeams[autoReqTeam];
    if (team && (team.autoAcceptTpa !== false || team.owner === player.name)) {
      cmdTpaccept(target, [id]);
      return;
    }
  }

  target.sendMessage(
    `§e${player.name} wants to teleport to you! Check your TPA requests in the menu.`
  );
}

function cmdTpaccept(player, args) {
  const id = player.id;
  const requesterId = args[0];
  let request;
  if (requesterId) {
    request = [requesterId, tpaPending[requesterId]];
  } else {
    request = Object.entries(tpaPending).find(
      ([, p]) => p.targetId === id
    );
  }
  if (!request || !request[1]) {
    player.sendMessage("§cNo incoming teleport requests.");
    return;
  }
  const [rid] = request;
  const pending = tpaPending[rid];
  if (!pending || !pending.target || !pending.target.isValid()) {
    player.sendMessage("§cThat request is no longer valid.");
    return;
  }

  if (pending.accepted) {
    player.sendMessage("§cRequest already accepted.");
    return;
  }

  const requester = world.getPlayers().find(p => p.id === rid);
  if (!requester || !requester.isValid()) {
    player.sendMessage("§cRequester is no longer online.");
    if (pending.timeout !== undefined) system.clearRun(pending.timeout);
    delete tpaPending[rid];
    return;
  }

  if (pending.timeout !== undefined) system.clearRun(pending.timeout);

  const delay = Number(getSetting("tpa_delay"));
  const cooldown = Number(getSetting("tpa_cooldown"));

  pending.accepted = true;
  pending.start = Date.now();
  pending.startPos = { ...requester.location };

  requester.sendMessage(`§a${player.name} accepted your teleport! Stand still for ${delay}s.`);
  player.sendMessage(`§aAccepted ${requester.name}\u2019s teleport.`);

  pending.timer = system.runInterval(() => {
    if (!requester.isValid()) {
      player.sendMessage("§cRequester disconnected.");
      if (pending.timer !== undefined) system.clearRun(pending.timer);
      delete tpaPending[rid];
      return;
    }

    if (!pending.target.isValid()) {
      requester.sendMessage("§cTarget disconnected. Teleport cancelled.");
      if (pending.timer !== undefined) system.clearRun(pending.timer);
      delete tpaPending[rid];
      return;
    }

    const pos = requester.location;
    if (
      Math.abs(pos.x - pending.startPos.x) > 0.5 ||
      Math.abs(pos.y - pending.startPos.y) > 0.5 ||
      Math.abs(pos.z - pending.startPos.z) > 0.5
    ) {
      requester.sendMessage("§cTeleport cancelled \u2014 you moved!");
      player.sendMessage(`§c${requester.name}\u2019s teleport was cancelled (they moved).`);
      if (pending.timer !== undefined) system.clearRun(pending.timer);
      delete tpaPending[rid];
      return;
    }

    if (Date.now() - pending.start >= delay * 1000) {
      try {
        requester.teleport(pending.target.location, {
          dimension: pending.target.dimension,
        });
        requester.sendMessage(`§aTeleported to ${pending.target.name}!`);
        system.runTimeout(() => { try { requester.playSound("mob.endermen.portal"); } catch {} }, 2);
      } catch {
        requester.sendMessage("§cTeleport failed.");
      }

      if (!cooldowns[rid]) cooldowns[rid] = {};
      cooldowns[rid].tpa = Date.now() + cooldown * 1000;

      if (pending.timer !== undefined) system.clearRun(pending.timer);
      delete tpaPending[rid];
    }
  }, 1);
}

function cmdTpdeny(player, args) {
  const id = player.id;
  const requesterId = args[0];
  let request;
  if (requesterId) {
    request = [requesterId, tpaPending[requesterId]];
  } else {
    request = Object.entries(tpaPending).find(
      ([, p]) => p.targetId === id
    );
  }
  if (!request || !request[1]) {
    player.sendMessage("§cNo incoming teleport requests.");
    return;
  }
  const [rid] = request;
  const pending = tpaPending[rid];
  if (!pending || !pending.target) return;

  if (pending.target.isValid()) {
    pending.target.sendMessage(`§c${player.name} denied your teleport.`);
  }
  player.sendMessage(`§cDenied ${pending.target.name}\u2019s teleport.`);

  if (pending.timer !== undefined) system.clearRun(pending.timer);
  if (pending.timeout !== undefined) system.clearRun(pending.timeout);
  delete tpaPending[rid];
}

function cmdRtp(player, args) {
  const id = player.id;
  const cooldown = Number(getSetting("rtp_cooldown"));
  const delay = Number(getSetting("rtp_delay"));

  if (cooldowns[id] && cooldowns[id].rtp > Date.now()) {
    const s = Math.ceil((cooldowns[id].rtp - Date.now()) / 1000);
    player.sendMessage(`§cWait ${s}s before using rtp again.`);
    return;
  }

  if (inCombat(player)) {
    player.sendMessage("§cYou are in combat!");
    return;
  }

  if (hasBlockTag(player, "rtp_block_tag")) {
    player.sendMessage("§cYou cannot use rtp.");
    return;
  }

  const dimId = player.dimension.id;
  if (dimId === "minecraft:nether") {
    player.sendMessage("§cRTP is not available in the Nether.");
    return;
  }
  if (dimId === "minecraft:the_end" && Boolean(getSetting("rtp_disable_end"))) {
    player.sendMessage("§cRTP is disabled in the End.");
    return;
  }

  if (rtpTimers[id]) {
    player.sendMessage("§cYou already have a pending RTP.");
    return;
  }

  player.sendMessage(`§aRandom teleporting in ${delay}s \u2014 don\u2019t move!`);

  const startPos = { ...player.location };
  const startTime = Date.now();

  rtpTimers[id] = true;

  rtpTimers[id] = system.runInterval(() => {
    if (!player.isValid()) {
      system.clearRun(rtpTimers[id]);
      delete rtpTimers[id];
      return;
    }

    const pos = player.location;
    if (
      Math.abs(pos.x - startPos.x) > 0.5 ||
      Math.abs(pos.y - startPos.y) > 0.5 ||
      Math.abs(pos.z - startPos.z) > 0.5
    ) {
      player.sendMessage("§cRTP cancelled \u2014 you moved!");
      system.clearRun(rtpTimers[id]);
      delete rtpTimers[id];
      return;
    }

    if (Date.now() - startTime >= delay * 1000) {
      system.clearRun(rtpTimers[id]);
      delete rtpTimers[id];

      const dim = player.dimension;
      const rtpMin = Number(getSetting("rtp_min"));
      const rtpMax = Number(getSetting("rtp_max"));

      const ignoreOceans = Boolean(getSetting("rtp_ignore_oceans"));

      for (let i = 0; i < 200; i++) {
        const x =
          (Math.random() * (rtpMax - rtpMin) + rtpMin) *
          (Math.random() < 0.5 ? 1 : -1);
        const z =
          (Math.random() * (rtpMax - rtpMin) + rtpMin) *
          (Math.random() < 0.5 ? 1 : -1);

        try {
          const top = dim.getTopmostBlock({
            x: Math.floor(x),
            z: Math.floor(z),
          });
          if (!top || top.y <= dim.heightRange.min + 3) continue;

          player.teleport(
            { x: Math.floor(x) + 0.5, y: top.y + 1, z: Math.floor(z) + 0.5 },
            { dimension: dim }
          );

          if (ignoreOceans) {
            let isOcean = true;
            for (let dy = 0; dy >= -10; dy--) {
              const b = dim.getBlock({ x: Math.floor(x), y: top.y + dy, z: Math.floor(z) });
              if (!b || (b.typeId !== "minecraft:water" && b.typeId !== "minecraft:flowing_water")) { isOcean = false; break; }
            }
            if (isOcean) continue;
          }

          player.sendMessage(
            `§aTeleported to ${Math.floor(x)}, ${top.y + 1}, ${Math.floor(z)}!`
          );
          system.runTimeout(() => { try { player.playSound("mob.elderguardian.curse"); } catch {} }, 2);
          try { player.runCommand("effect @s resistance 30 255"); } catch {}

          if (!cooldowns[id]) cooldowns[id] = {};
          cooldowns[id].rtp = Date.now() + cooldown * 1000;
          return;
        } catch {}
      }

      player.sendMessage("§cCould not find a safe location.");
    }
  }, 1);
}

function cmdWithdraw(player, args) {
  if (args.length < 1) {
    player.sendMessage("§cUsage: /withdraw <amount>");
    return;
  }

  const amount = parseInt(args[0]);
  if (isNaN(amount) || amount <= 0) {
    player.sendMessage("§cInvalid amount.");
    return;
  }

  const name = String(getSetting("money_scoreboard"));
  const obj = getObjective(name);
  const balance = getScore(player, obj);

  if (balance < amount) {
    player.sendMessage(`§cYou only have ${balance} ${name}.`);
    return;
  }

  setScore(player, obj, balance - amount);

  const item = makeMoneyItem(amount);
  const inv = player.getComponent("inventory").container;
  const remainder = inv.addItem(item);

  if (remainder) {
    addScore(player, obj, amount);
    player.sendMessage("§cInventory full! Money refunded.");
  } else {
    player.sendMessage(`§aWithdrew ${amount} ${name}!`);
  }
}

function getHomeTarget(player) {
  if (Boolean(getSetting("home_bed_mode"))) {
    const sl = player.spawnLocation;
    if (!sl) return null;
    const dims = ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"];
    for (const did of dims) {
      const d = world.getDimension(did);
      try {
        const b = d.getBlock({ x: Math.floor(sl.x), y: Math.floor(sl.y), z: Math.floor(sl.z) });
        if (b && b.typeId.includes("_bed")) return { x: sl.x, y: sl.y, z: sl.z, dimension: did };
      } catch {}
    }
    return { x: sl.x, y: sl.y, z: sl.z, dimension: player.dimension.id };
  }
  const data = world.getDynamicProperty(`cc_home_${player.name}`);
  if (!data) return null;
  try { return JSON.parse(String(data)); } catch { return null; }
}

function cmdHome(player, args) {
  const bedMode = Boolean(getSetting("home_bed_mode"));
  const home = getHomeTarget(player);
  if (!home) {
    player.sendMessage(bedMode ? "§cNo bed found. Sleep in a bed first." : "§cNo home set. Set your home in the menu.");
    return;
  }

  const id = player.id;
  const cooldown = Number(getSetting("home_cooldown"));
  const delay = Number(getSetting("home_delay"));

  if (cooldowns[id] && cooldowns[id].home > Date.now()) {
    const s = Math.ceil((cooldowns[id].home - Date.now()) / 1000);
    player.sendMessage(`§cWait ${s}s before using home again.`);
    return;
  }

  if (inCombat(player)) {
    player.sendMessage("§cYou are in combat!");
    return;
  }

  if (hasBlockTag(player, "home_block_tag")) {
    player.sendMessage("§cYou cannot use home.");
    return;
  }

  if (delay <= 0 && cooldown <= 0) {
    try {
      const dim = world.getDimension(home.dimension || "minecraft:overworld");
      player.teleport({ x: home.x, y: home.y, z: home.z }, { dimension: dim });
      player.sendMessage("§aWelcome home!");
      system.runTimeout(() => { try { player.playSound("mob.endermen.portal"); } catch {} }, 2);
    } catch {
      player.sendMessage("§cFailed to teleport home.");
    }
    return;
  }

  if (homePending[id]) {
    player.sendMessage("§cYou already have a pending home teleport.");
    return;
  }

  player.sendMessage(`§aTeleporting home in ${delay}s \u2014 don\u2019t move!`);
  const startPos = { ...player.location };

  homePending[id] = { start: Date.now(), home };

  homePending[id].timer = system.runInterval(() => {
    const pending = homePending[id];
    if (!pending || !player.isValid()) {
      if (pending && pending.timer !== undefined) system.clearRun(pending.timer);
      delete homePending[id];
      return;
    }

    if (inCombat(player)) {
      player.sendMessage("§cHome cancelled \u2014 you entered combat!");
      system.clearRun(pending.timer);
      delete homePending[id];
      return;
    }

    const pos = player.location;
    if (
      Math.abs(pos.x - startPos.x) > 0.5 ||
      Math.abs(pos.y - startPos.y) > 0.5 ||
      Math.abs(pos.z - startPos.z) > 0.5
    ) {
      player.sendMessage("§cHome cancelled \u2014 you moved!");
      system.clearRun(pending.timer);
      delete homePending[id];
      return;
    }

    if (Date.now() - pending.start >= delay * 1000) {
      try {
        const dim = world.getDimension(pending.home.dimension || "minecraft:overworld");
        player.teleport({ x: pending.home.x, y: pending.home.y, z: pending.home.z }, { dimension: dim });
        player.sendMessage("§aWelcome home!");
        system.runTimeout(() => { try { player.playSound("mob.endermen.portal"); } catch {} }, 2);
      } catch {
        player.sendMessage("§cFailed to teleport home.");
      }

      if (!cooldowns[id]) cooldowns[id] = {};
      cooldowns[id].home = Date.now() + cooldown * 1000;

      system.clearRun(pending.timer);
      delete homePending[id];
    }
  }, 1);
}

function cmdSetHome(player, args) {
  if (Boolean(getSetting("home_bed_mode"))) {
    player.sendMessage("§cBed mode is on. Home is set to your bed automatically.");
    return;
  }
  const loc = player.location;
  const home = { x: loc.x, y: loc.y, z: loc.z, dimension: player.dimension.id };
  world.setDynamicProperty(`cc_home_${player.name}`, JSON.stringify(home));
  player.sendMessage(
    `§aHome set at ${Math.floor(loc.x)}, ${Math.floor(loc.y)}, ${Math.floor(loc.z)}!`
  );
}

function cmdSpawn(player, args) {
  if (inCombat(player)) {
    player.sendMessage("§cYou are in combat!");
    return;
  }

  if (hasBlockTag(player, "spawn_block_tag")) {
    player.sendMessage("§cYou cannot use spawn.");
    return;
  }

  const x = Number(getSetting("spawn_x"));
  const y = Number(getSetting("spawn_y"));
  const z = Number(getSetting("spawn_z"));

  try {
    const dim = world.getDimension(String(getSetting("spawn_dimension")));
    player.teleport({ x, y, z }, { dimension: dim });
    player.sendMessage("§aTeleported to spawn!");
    system.runTimeout(() => { try { player.playSound("beacon.activate"); } catch {} }, 2);
  } catch {
    player.sendMessage("§cFailed to teleport to spawn.");
  }
}

function cmdSettings(player, args) {
  if (!isOperator(player)) {
    player.sendMessage("§cOnly operators can use menu settings.");
    return;
  }
  if (args.length > 0 && args[0] === "set") {
    handleSettingsSet(player, args.slice(1));
    return;
  }
  showMainSettings(player);
}

function handleSettingsSet(player, args) {
  if (args.length < 2) {
    player.sendMessage("§cUsage: /settings set <key> <value>");
    return;
  }
  const key = args[0];
  const val = parseFloat(args[1]);
  if (isNaN(val)) {
    player.sendMessage("§cValue must be a number.");
    return;
  }
  if (!(key in DEFAULTS)) {
    player.sendMessage("§cUnknown setting.");
    return;
  }
  setSetting(key, val);
  player.sendMessage(`§a${key} set to ${val}.`);
}

function showMainSettings(player) {
  const form = new ActionFormData();
  form.title("§l§4ChatCommands Settings");
  form.button("§l§6TPA Settings\n§8Cooldown & Delay");
  form.button("§l§3RTP Settings\n§8Cooldown, Delay & Distance");
  form.button("§l§aHome Settings\n§8Cooldown & Delay");
  form.button("§l§5Spawn Location\n§8Set coordinates");
  form.button("§l§eMoney Settings\n§8Scoreboard name");
  form.button("§l§8Combat Timer\n§8Scoreboard name");
  form.button("§l§0Button Toggles\n§8Enable/disable menu items");
  form.button("§l§dCodes\n§8Add/remove codes");
  form.button("§l§5Warps\n§8Manage warps");
  form.button("§l§2Menu Title\n§8Customize menu header");
  form.button("§l§6Shop\n§8Add/edit shop items");
  form.button("§l§bTrade\n§8Cooldown & blocking");
  form.button("§l§dMessage Bot\n§8Messages & delay");
  form.button("§l§7Default Menu Layout\n§8Order for new players");
  form.button("§l§bTeams Settings\n§8Manage all teams");
  form.button("§l§5Command Bindings\n§8Item-bound commands");
  form.button("§l§eMatchmaking\n§8Minigame rooms");
  form.button("§l§cClose");

  form.show(player).then((r) => {
    if (r.canceled) return;
    switch (r.selection) {
      case 0: showTpaSettings(player); break;
      case 1: showRtpSettings(player); break;
      case 2: showHomeSettings(player); break;
      case 3: showSpawnSettings(player); break;
      case 4: showMoneySettings(player); break;
      case 5: showCombatSettings(player); break;
      case 6: showToggleSettings(player); break;
      case 7: showCodeSettings(player); break;
      case 8: showWarpSettings(player); break;
      case 9: showMenuTitleSettings(player); break;
      case 10: showShopSettings(player); break;
      case 11: showTradeSettings(player); break;
      case 12: showMessageBotSettings(player); break;
      case 13: showDefaultMenuLayout(player); break;
      case 14: showTeamsSettings(player); break;
      case 15: showBindingsSettings(player); break;
      case 16: showMatchmakingSettings(player); break;
    }
  });
}

function showTpaSettings(player) {
  const form = new ModalFormData();
  form.title("TPA Settings");
  form.slider("Cooldown (seconds)", 0, 300, 1, Number(getSetting("tpa_cooldown")));
  form.slider("Delay (seconds)", 0, 60, 1, Number(getSetting("tpa_delay")));
  form.textField("Block tags (comma-separated)", "", String(getSetting("tpa_block_tag")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [cooldown, delay, block] = r.formValues;
    setSetting("tpa_cooldown", cooldown);
    setSetting("tpa_delay", delay);
    setSetting("tpa_block_tag", block);
    player.sendMessage("§aTPA settings updated!");
    showMainSettings(player);
  });
}

function showRtpSettings(player) {
  const form = new ModalFormData();
  form.title("RTP Settings");
  form.slider("Cooldown (seconds)", 0, 600, 1, Number(getSetting("rtp_cooldown")));
  form.slider("Delay (seconds)", 0, 600, 1, Number(getSetting("rtp_delay")));
  form.slider("Min Distance", 100, 10000, 100, Number(getSetting("rtp_min")));
  form.slider("Max Distance", 100, 30000, 100, Number(getSetting("rtp_max")));
  form.toggle("Ignore oceans", Boolean(getSetting("rtp_ignore_oceans")));
  form.toggle("Disable in The End", Boolean(getSetting("rtp_disable_end")));
  form.textField("Block tags (comma-separated)", "", String(getSetting("rtp_block_tag")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [cooldown, delay, min, max, ignoreOceans, disableEnd, block] = r.formValues;
    setSetting("rtp_cooldown", cooldown);
    setSetting("rtp_delay", delay);
    setSetting("rtp_min", min);
    setSetting("rtp_max", max);
    setSetting("rtp_ignore_oceans", ignoreOceans);
    setSetting("rtp_disable_end", disableEnd);
    setSetting("rtp_block_tag", block);
    player.sendMessage("§aRTP settings updated!");
    showMainSettings(player);
  });
}

function showHomeSettings(player) {
  const form = new ActionFormData();
  form.title("§l§aHome Settings");
  form.button("§l§6Settings\n§8Cooldown, delay, bed mode");
  form.button("§l§bBrowse All Homes\n§8View all player homes");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) showHomeSettingsForm(player);
    else if (r.selection === 1) showAllHomes(player, 0);
    else showMainSettings(player);
  });
}

function showHomeSettingsForm(player) {
  const form = new ModalFormData();
  form.title("Home Settings");
  form.toggle("Bed Mode (auto-set to bed, disables /sethome)", Boolean(getSetting("home_bed_mode")));
  form.slider("Cooldown (seconds)", 0, 300, 1, Number(getSetting("home_cooldown")));
  form.slider("Delay (seconds)", 0, 60, 1, Number(getSetting("home_delay")));
  form.textField("Block tags (comma-separated)", "", String(getSetting("home_block_tag")));

  form.show(player).then((r) => {
    if (r.canceled) { showHomeSettings(player); return; }
    const [bed, cooldown, delay, block] = r.formValues;
    setSetting("home_bed_mode", bed);
    setSetting("home_cooldown", cooldown);
    setSetting("home_delay", delay);
    setSetting("home_block_tag", block);
    player.sendMessage("§aHome settings updated!");
    showHomeSettings(player);
  });
}

function showAllHomes(player, page) {
  const PAGE_SIZE = 10;
  const allKeys = world.getDynamicPropertyIds().filter(k => k.startsWith("cc_home_"));
  const homes = [];
  for (const k of allKeys) {
    const pname = k.slice(8);
    try {
      const data = JSON.parse(String(world.getDynamicProperty(k)));
      if (data && data.x !== undefined) homes.push({ player: pname, home: data });
    } catch {}
  }
  homes.sort((a, b) => a.player.toLowerCase().localeCompare(b.player.toLowerCase()));
  const totalPages = Math.max(1, Math.ceil(homes.length / PAGE_SIZE));
  if (page >= totalPages) page = totalPages - 1;
  const start = page * PAGE_SIZE;
  const pageHomes = homes.slice(start, start + PAGE_SIZE);
  const form = new ActionFormData();
  form.title(`§l§bAll Homes §7(${homes.length})`);
  for (const h of pageHomes) {
    const dim = h.home.dimension ? h.home.dimension.split(":").pop() : "?";
    form.button(`§l${h.player}\n§7${Math.floor(h.home.x)}, ${Math.floor(h.home.y)}, ${Math.floor(h.home.z)} §8[${dim}]`);
  }
  if (page > 0) form.button("§l§7< Previous Page");
  if (page < totalPages - 1) form.button("§l§7Next Page >");
  form.button("§l§cBack");
  form.show(player).then((r) => {
    if (r.canceled) return;
    const idx = r.selection;
    if (idx < pageHomes.length) { showHomeAction(player, pageHomes[idx]); return; }
    let offset = pageHomes.length;
    if (page > 0) { if (idx === offset) { showAllHomes(player, page - 1); return; } offset++; }
    if (page < totalPages - 1) { if (idx === offset) { showAllHomes(player, page + 1); return; } offset++; }
    showHomeSettings(player);
  });
}

function showHomeAction(player, entry) {
  const form = new ActionFormData();
  form.title("§l§a" + entry.player + "'s Home");
  form.button("§l§6Teleport\n§8Go to this home");
  form.button("§l§cDelete\n§8Remove this home");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) {
      try {
        const dim = world.getDimension(entry.home.dimension || "minecraft:overworld");
        player.teleport({ x: entry.home.x, y: entry.home.y, z: entry.home.z }, { dimension: dim });
        player.sendMessage(`§aTeleported to ${entry.player}'s home!`);
        system.runTimeout(() => { try { player.playSound("mob.endermen.portal"); } catch {} }, 2);
      } catch { player.sendMessage("§cFailed to teleport."); }
    } else if (r.selection === 1) {
      world.setDynamicProperty("cc_home_" + entry.player, undefined);
      player.playSound("random.break");
      player.sendMessage(`§cDeleted ${entry.player}'s home.`);
      showAllHomes(player, 0);
      return;
    }
    showHomeSettings(player);
  });
}

function showSpawnSettings(player) {
  const form = new ModalFormData();
  form.title("Spawn Location");
  form.textField("X", "0", String(getSetting("spawn_x")));
  form.textField("Y", "0", String(getSetting("spawn_y")));
  form.textField("Z", "0", String(getSetting("spawn_z")));
  const dimOptions = ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"];
  form.dropdown("Dimension", ["Overworld", "Nether", "The End"], Math.max(0, dimOptions.indexOf(String(getSetting("spawn_dimension")))));
  form.textField("Block tags (comma-separated)", "", String(getSetting("spawn_block_tag")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [x, y, z, dimIdx, block] = r.formValues;
    setSetting("spawn_x", parseInt(x) || 0);
    setSetting("spawn_y", parseInt(y) || 0);
    setSetting("spawn_z", parseInt(z) || 0);
    setSetting("spawn_dimension", dimOptions[dimIdx] || "minecraft:overworld");
    setSetting("spawn_block_tag", block);
    player.sendMessage("§aSpawn location updated!");
    showMainSettings(player);
  });
}

function showMoneySettings(player) {
  const form = new ModalFormData();
  form.title("Money Settings");
  form.textField("Scoreboard Name", "money", String(getSetting("money_scoreboard")));
  form.toggle("Enable Withdraw", Boolean(getSetting("enable_money_withdraw")));
  form.toggle("Enable Send", Boolean(getSetting("enable_money_send")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [name, wd, sd] = r.formValues;
    setSetting("money_scoreboard", name);
    setSetting("enable_money_withdraw", wd);
    setSetting("enable_money_send", sd);
    player.sendMessage("§aMoney settings updated!");
    showMainSettings(player);
  });
}

function showCombatSettings(player) {
  const form = new ModalFormData();
  form.title("Combat Timer");
  form.textField("Scoreboard Name (leave empty to disable)", "", String(getSetting("combat_scoreboard")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [name] = r.formValues;
    setSetting("combat_scoreboard", name);
    player.sendMessage("§aCombat timer settings updated!");
    showMainSettings(player);
  });
}

function showToggleSettings(player) {
  const form = new ModalFormData();
  form.title("Button Toggles");
  form.toggle("TPA", Boolean(getSetting("enable_tpa")));
  form.toggle("RTP", Boolean(getSetting("enable_rtp")));
  form.toggle("Money", Boolean(getSetting("enable_withdraw")));
  form.toggle("Home / Sethome", Boolean(getSetting("enable_home")));
  form.toggle("Spawn", Boolean(getSetting("enable_spawn")));
  form.toggle("Codes", Boolean(getSetting("enable_codes")));
  form.toggle("Warps", Boolean(getSetting("enable_warps")));
  form.toggle("Shop", Boolean(getSetting("enable_shop")));
  form.toggle("Trade", Boolean(getSetting("enable_trade")));
  form.toggle("Private Message", Boolean(getSetting("enable_pm")));
  form.toggle("Teams", Boolean(getSetting("enable_teams")));
  form.toggle("Matchmaking", Boolean(getSetting("enable_matchmaking")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [tpa, rtp, wd, home, spawn, codes, warps, shop, trade, pm, teams, mm] = r.formValues;
    setSetting("enable_tpa", tpa);
    setSetting("enable_rtp", rtp);
    setSetting("enable_withdraw", wd);
    setSetting("enable_home", home);
    setSetting("enable_spawn", spawn);
    setSetting("enable_codes", codes);
    setSetting("enable_warps", warps);
    setSetting("enable_shop", shop);
    setSetting("enable_trade", trade);
    setSetting("enable_pm", pm);
    setSetting("enable_teams", teams);
    setSetting("enable_matchmaking", mm);
    player.sendMessage("§aButton toggles updated!");
    showMainSettings(player);
  });
}

function showMenuTitleSettings(player) {
  const form = new ModalFormData();
  form.title("Menu Title");
  form.textField("Menu Title", "Menu", String(getSetting("menu_title")));

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [title] = r.formValues;
    setSetting("menu_title", title);
    player.sendMessage("§aMenu title updated!");
    showMainSettings(player);
  });
}

function getCodes() {
  const data = world.getDynamicProperty("cc_codes_data");
  if (!data) return {};
  try {
    const codes = JSON.parse(String(data));
    for (const key of Object.keys(codes)) {
      const c = codes[key];
      if (c.serverCode === undefined) {
        c.serverCode = !c.multiUse && c.redeemed;
      }
      if (!c.redeemedBy) c.redeemedBy = [];
    }
    return codes;
  } catch { return {}; }
}

function setCodes(codes) {
  world.setDynamicProperty("cc_codes_data", JSON.stringify(codes));
}

function showCodeMenu(player) {
  const form = new ModalFormData();
  form.title("§l§dRedeem Code");
  form.textField("Enter code", "");
  form.show(player).then((r) => {
    if (r.canceled) return;
    const codeStr = String(r.formValues[0]).trim();
    if (!codeStr) { player.sendMessage("§cNo code entered."); return; }
    redeemCode(player, codeStr);
  });
}

function redeemCode(player, codeStr) {
  const codes = getCodes();
  for (const [key, entry] of Object.entries(codes)) {
    let match;
    if (entry.caseSensitive) {
      match = codeStr === entry.code;
    } else {
      match = codeStr.toLowerCase() === entry.code.toLowerCase();
    }
    if (!match) continue;

    if (!entry.multiUse && !entry.serverCode) {
      if (entry.redeemedBy.includes(player.id)) {
        player.sendMessage("§cYou have already used this code.");
        return;
      }
    }

    for (const cmd of entry.commands) {
      try { player.runCommand(cmd); } catch {}
    }

    if (entry.serverCode) {
      delete codes[key];
      setCodes(codes);
    } else if (!entry.multiUse) {
      codes[key].redeemedBy.push(player.id);
      setCodes(codes);
    }

    player.sendMessage("§aCode redeemed!");
    player.playSound("random.levelup");
    if (Boolean(getSetting("codes_admin_notify"))) {
      const admins = world.getPlayers().filter(p => p.id !== player.id && p.hasTag("admin"));
      for (const a of admins) {
        const json = JSON.stringify({ rawtext: [{ text: `§8[CODE] §7${player.name} redeemed: §f${entry.code}` }] });
        try { a.runCommand(`tellraw @s ${json}`); } catch {}
      }
    }
    return;
  }

  player.sendMessage("§cInvalid code.");
  player.playSound("block.false_permissions");
}

function showCodeSettings(player) {
  const codes = getCodes();
  const keys = Object.keys(codes);

  const form = new ActionFormData();
  form.title("§l§dCode Settings");
  const notifyOn = Boolean(getSetting("codes_admin_notify"));
  form.button(`§l§7Admin Notify: ${notifyOn ? "§aON" : "§cOFF"}\n§8Toggle code redeem alerts`);
  for (const key of keys) {
    const e = codes[key];
    const info = (e.serverCode ? "Server" : e.multiUse ? "Multi" : "Per-player") + (e.caseSensitive ? " · CS" : "");
    form.button(`§l§e${e.code}\n§8${info}`);
  }
  form.button("§l§aAdd Code");
  form.button("§l§cClose");

  form.show(player).then((r) => {
    if (r.canceled) return;
    const sel = r.selection;
    if (sel === 0) {
      setSetting("codes_admin_notify", !notifyOn);
      player.sendMessage(`§aAdmin notifications ${!notifyOn ? "enabled" : "disabled"}.`);
      showCodeSettings(player);
    } else if (sel - 1 < keys.length) {
      showCodeOptions(player, keys[sel - 1]);
    } else if (sel - 1 === keys.length) {
      showAddCodeForm(player);
    }
  });
}

function showCodeOptions(player, key) {
  const codes = getCodes();
  const entry = codes[key];
  if (!entry) { showCodeSettings(player); return; }

  const form = new ActionFormData();
  form.title(`§l${entry.code}`);
  form.button("§l§aEdit");
  form.button("§l§cRemove");
  form.button("§l§7Back");

  form.show(player).then((r) => {
    if (r.canceled) { showCodeSettings(player); return; }
    if (r.selection === 0) {
      showEditCodeForm(player, key);
    } else if (r.selection === 1) {
      delete codes[key];
      setCodes(codes);
      player.sendMessage(`§aRemoved code "${entry.code}".`);
      showCodeSettings(player);
    } else {
      showCodeSettings(player);
    }
  });
}

function showAddCodeForm(player) {
  const form = new ModalFormData();
  form.title("Add Code");
  form.textField("Code", "");
  form.toggle("Case-sensitive", true);
  form.textField("Commands (one per line)", "give @s diamond 1");
  form.toggle("Multi-use", false);
  form.toggle("Server code (one use globally)", false);

  form.show(player).then((r) => {
    if (r.canceled) { showCodeSettings(player); return; }
    const [codeStr, caseSense, cmdsStr, multiUse, serverCode] = r.formValues;
    if (!String(codeStr).trim()) {
      player.sendMessage("§cCode cannot be empty.");
      return;
    }
    const codes = getCodes();
    const key = `code_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    codes[key] = {
      code: String(codeStr).trim(),
      caseSensitive: Boolean(caseSense),
      commands: String(cmdsStr).split("\n").map(s => s.trim()).filter(s => s),
      multiUse: Boolean(multiUse),
      serverCode: Boolean(serverCode),
      redeemed: false,
      redeemedBy: []
    };
    setCodes(codes);
    player.sendMessage(`§aAdded code "${codeStr}".`);
    showCodeSettings(player);
  });
}

function showEditCodeForm(player, key) {
  const codes = getCodes();
  const entry = codes[key];
  if (!entry) { showCodeSettings(player); return; }

  const form = new ModalFormData();
  form.title("Edit Code");
  form.textField("Code", "", entry.code);
  form.toggle("Case-sensitive", Boolean(entry.caseSensitive));
  form.textField("Commands (one per line)", "", entry.commands.join("\n"));
  form.toggle("Multi-use", Boolean(entry.multiUse));
  form.toggle("Server code (one use globally)", Boolean(entry.serverCode));

  form.show(player).then((r) => {
    if (r.canceled) { showCodeOptions(player, key); return; }
    const [codeStr, caseSense, cmdsStr, multiUse, serverCode] = r.formValues;
    if (!String(codeStr).trim()) {
      player.sendMessage("§cCode cannot be empty.");
      return;
    }
    codes[key] = {
      code: String(codeStr).trim(),
      caseSensitive: Boolean(caseSense),
      commands: String(cmdsStr).split("\n").map(s => s.trim()).filter(s => s),
      multiUse: Boolean(multiUse),
      serverCode: Boolean(serverCode),
      redeemed: entry.serverCode ? entry.redeemed : false,
      redeemedBy: entry.serverCode ? [] : entry.redeemedBy
    };
    setCodes(codes);
    player.sendMessage(`§aUpdated code "${codeStr}".`);
    showCodeSettings(player);
  });
}

function showWarpSettings(player) {
  const form = new ModalFormData();
  form.title("Warp Settings");
  form.toggle("Allow non-operators to add/remove warps", Boolean(getSetting("warp_public")));
  form.textField("Block tags (comma-separated)", "", String(getSetting("warp_block_tag")));
  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [pub, block] = r.formValues;
    setSetting("warp_public", pub);
    setSetting("warp_block_tag", block);
    player.sendMessage("§aWarp settings updated!");
    showMainSettings(player);
  });
}

function getWarps() {
  const data = world.getDynamicProperty("cc_warps_data");
  if (!data) return {};
  try { return JSON.parse(String(data)); } catch { return {}; }
}

function setWarps(warps) {
  world.setDynamicProperty("cc_warps_data", JSON.stringify(warps));
}

function canUseWarp(player, w) {
  if (player.hasTag("admin")) return true;
  if (w.owner === player.name) return true;
  if (w.requiredTag && player.hasTag(w.requiredTag)) return true;
  if (w.whitelist) {
    const names = w.whitelist.split(",").map(n => n.trim()).filter(n => n);
    if (names.includes(player.name)) return true;
  }
  if (!w.requiredTag && !w.whitelist) return true;
  return false;
}

function showWarpMenu(player) {
  if (hasBlockTag(player, "warp_block_tag")) {
    player.sendMessage("§cYou cannot use warps.");
    return;
  }
  const warps = getWarps();
  const names = Object.keys(warps);
  const form = new ActionFormData();
  form.title("§l§5Warps");
  for (const name of names) {
    const w = warps[name];
    if (!canUseWarp(player, w)) continue;
    const dim = w.dimension ? w.dimension.replace("minecraft:", "") : "overworld";
    form.button(`§l§e${name}\n§8${dim}`);
  }
  if (isOperator(player) || getSetting("warp_public")) {
    form.button("§l§aManage Warps\n§8Add or remove");
  }
  form.button("§l§cClose");
  form.show(player).then((r) => {
    if (r.canceled) return;
    let i = 0;
    for (const name of names) {
      const w = warps[name];
      if (!canUseWarp(player, w)) continue;
      if (r.selection === i++) { warpTeleport(player, name); return; }
    }
    if (isOperator(player) || getSetting("warp_public")) {
      if (r.selection === i) { showWarpManage(player); }
    }
  });
}

function warpTeleport(player, name) {
  const warps = getWarps();
  const w = warps[name];
  if (!w) { player.sendMessage("§cWarp not found."); return; }
  if (!canUseWarp(player, w)) {
    player.sendMessage("§cYou cannot use this warp.");
    return;
  }
  try {
    const dim = world.getDimension(w.dimension || "overworld");
    player.teleport({ x: w.x, y: w.y, z: w.z }, { dimension: dim });
    player.sendMessage(`§aWarped to ${name}!`);
    system.runTimeout(() => { try { player.playSound("random.levelup"); } catch {} }, 2);
  } catch {
    player.sendMessage("§cFailed to warp.");
  }
}

function showWarpManage(player) {
  const warps = getWarps();
  let names = Object.keys(warps);
  if (!isOperator(player)) {
    names = names.filter(n => warps[n].owner === player.name);
  }
  const form = new ActionFormData();
  form.title("§l§5Manage Warps");
  for (const name of names) {
    form.button(`§l§c${name}\n§8Click to remove`);
  }
  form.button("§l§aAdd Warp");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection < names.length) {
      const name = names[r.selection];
      delete warps[name];
      setWarps(warps);
      player.sendMessage(`§aRemoved warp "${name}".`);
      showWarpManage(player);
    } else if (r.selection === names.length) {
      showAddWarpForm(player);
    } else {
      showWarpMenu(player);
    }
  });
}

function cmdAddWarp(player, args) {
  if (!isOperator(player) && !getSetting("warp_public")) {
    player.sendMessage("§cOnly operators can add warps.");
    return;
  }
  if (args.length < 1) {
    player.sendMessage("§cUsage: /setwarp <name>");
    return;
  }
  const name = args[0];
  const warps = getWarps();
  if (warps[name]) {
    player.sendMessage("§cA warp with that name already exists.");
    return;
  }
  const loc = player.location;
  warps[name] = { x: loc.x, y: loc.y, z: loc.z, dimension: player.dimension.id, requiredTag: "", whitelist: "", owner: player.name };
  setWarps(warps);
  player.sendMessage(`§aWarp "${name}" created!`);
}

function cmdRemoveWarp(player, args) {
  if (!isOperator(player) && !getSetting("warp_public")) {
    player.sendMessage("§cOnly operators can remove warps.");
    return;
  }
  if (args.length < 1) {
    player.sendMessage("§cUsage: /delwarp <name>");
    return;
  }
  const name = args[0];
  const warps = getWarps();
  if (!warps[name]) {
    player.sendMessage("§cWarp not found.");
    return;
  }
  if (!isOperator(player) && getSetting("warp_public") && warps[name].owner !== player.name) {
    player.sendMessage("§cYou can only remove your own warps.");
    return;
  }
  delete warps[name];
  setWarps(warps);
  player.sendMessage(`§aRemoved warp "${name}".`);
}

function showAddWarpForm(player) {
  if (!isOperator(player) && !getSetting("warp_public")) {
    player.sendMessage("§cOnly operators can add warps.");
    return;
  }
  const form = new ModalFormData();
  form.title("§l§aAdd Warp");
  form.textField("Warp name", "");
  form.textField("Required tag (blank = anyone)", "");
  form.textField("Whitelist (comma-separated names)", "");
  form.show(player).then((r) => {
    if (r.canceled) { showWarpManage(player); return; }
    const [name, reqTag, whitelist] = r.formValues;
    if (!String(name).trim()) { player.sendMessage("§cName cannot be empty."); return; }
    const warps = getWarps();
    if (warps[String(name).trim()]) { player.sendMessage("§cWarp already exists."); return; }
    const loc = player.location;
    warps[String(name).trim()] = {
      x: loc.x, y: loc.y, z: loc.z,
      dimension: player.dimension.id,
      requiredTag: String(reqTag).trim(),
      whitelist: String(whitelist).trim(),
      owner: player.name
    };
    setWarps(warps);
    player.sendMessage(`§aWarp "${name}" created!`);
    showWarpManage(player);
  });
}

// ========== SHOP SYSTEM ==========

function getShopItems() {
  const data = world.getDynamicProperty("cc_shop_data");
  if (!data) return {};
  try { return JSON.parse(String(data)); } catch { return {}; }
}

function setShopItems(items) {
  world.setDynamicProperty("cc_shop_data", JSON.stringify(items));
}

function showShopMenu(player) {
  const items = getShopItems();
  const keys = Object.keys(items);
  const available = keys.filter(k => {
    const it = items[k];
    return !it.blockTag || player.hasTag(it.blockTag);
  });
  if (available.length === 0) {
    player.sendMessage("§cNo shop items available.");
    return;
  }
  const form = new ActionFormData();
  form.title("§l§6Shop");
  for (const key of available) {
    const it = items[key];
    const label = it.name || it.itemId || "Command";
    const stock = it.unlimited ? "∞" : String(it.stock);
    form.button(`§l§e${label}\n§8${it.cost} coins  |  Stock: ${stock}`);
  }
  form.button("§l§cClose");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection < available.length) {
      showShopBuyConfirm(player, available[r.selection]);
    }
  });
}

function showShopBuyConfirm(player, key) {
  const items = getShopItems();
  const it = items[key];
  if (!it) { player.sendMessage("§cItem no longer available."); return; }
  const sbName = String(getSetting("money_scoreboard"));
  const obj = getObjective(sbName);
  const balance = getScore(player, obj);
  if (balance < it.cost) {
    player.sendMessage(`§cYou need ${it.cost} ${sbName}, you have ${balance}.`);
    return;
  }
  if (!it.unlimited && it.stock <= 0) {
    player.sendMessage("§cOut of stock.");
    return;
  }
  const label = it.name || it.itemId || "this item";
  if (it.itemId && it.command) {
    player.sendMessage(`§6Purchasing §e${label}§6? Will also run a command.`);
  } else if (it.itemId) {
    player.sendMessage(`§6Buy §e${label} §6for ${it.cost} ${sbName}?`);
  } else {
    player.sendMessage(`§6Execute command for ${it.cost} ${sbName}?`);
  }
  const form = new ActionFormData();
  form.title(`§l§6${label}`);
  form.body(`Cost: §e${it.cost} §7${sbName}\nBalance: §f${balance}`);
  form.button("§l§aConfirm");
  form.button("§l§cCancel");
  form.show(player).then((r) => {
    if (r.canceled || r.selection !== 0) return;
    purchaseItem(player, key);
  });
}

function purchaseItem(player, key) {
  const items = getShopItems();
  const it = items[key];
  if (!it) { player.sendMessage("§cItem no longer available."); return; }
  const sbName = String(getSetting("money_scoreboard"));
  const obj = getObjective(sbName);
  const balance = getScore(player, obj);
  if (balance < it.cost) { player.sendMessage("§cInsufficient funds."); return; }
  if (!it.unlimited && it.stock <= 0) { player.sendMessage("§cOut of stock."); return; }
  if (it.structureName) {
    try {
      player.runCommand(`structure load ${it.structureName} ~ ~ ~`);
    } catch {
      player.sendMessage("§cFailed to load item structure.");
      return;
    }
  } else if (it.itemId) {
    const stack = new ItemStack(it.itemId);
    if ((it.data ?? 0) !== 0) try { stack.data = it.data; } catch {}
    if (it.name) stack.nameTag = it.name;
    if (it.lore && it.lore.length > 0) try { stack.setLore(it.lore); } catch {}
    if (it.enchantments && it.enchantments.length > 0) {
      try {
        const c = stack.getComponent("minecraft:enchantments");
        if (c) for (const e of it.enchantments) c.addEnchantment(new Enchantment(e.id, e.lvl));
      } catch {}
    }
    const inv = player.getComponent("inventory").container;
    const remainder = inv.addItem(stack);
    if (remainder) { player.sendMessage("§cInventory full."); return; }
  }
  setScore(player, obj, balance - it.cost);
  if (!it.unlimited) { items[key].stock--; setShopItems(items); }
  if (it.command) {
    for (const line of it.command.split("\n")) {
      try { player.runCommand(line.trim()); } catch {}
    }
  }
  player.sendMessage("§aPurchase successful!");
  player.playSound("random.levelup");
}

function showShopSettings(player) {
  const items = getShopItems();
  const keys = Object.keys(items);
  const form = new ActionFormData();
  form.title("§l§6Shop Settings");
  for (const key of keys) {
    const it = items[key];
    const label = it.name || it.itemId || "Command";
    form.button(`§l§e${label}\n§8${it.cost}c · Stock: ${it.unlimited ? "∞" : it.stock}`);
  }
  form.button("§l§aAdd Item");
  form.button("§l§cClose");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection < keys.length) {
      showShopItemOptions(player, keys[r.selection]);
    } else if (r.selection === keys.length) {
      showShopAddChoice(player);
    }
  });
}

function showShopItemOptions(player, key) {
  const items = getShopItems();
  const it = items[key];
  if (!it) { showShopSettings(player); return; }
  const label = it.name || it.itemId || "Command";
  const form = new ActionFormData();
  form.title(`§l§e${label}`);
  form.button("§l§aEdit");
  form.button("§l§cRemove");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) { showShopSettings(player); return; }
    if (r.selection === 0) {
      showShopAddManual(player, key);
    } else if (r.selection === 1) {
      delete items[key];
      setShopItems(items);
      player.sendMessage(`§aRemoved "${label}" from shop.`);
      showShopSettings(player);
    } else {
      showShopSettings(player);
    }
  });
}

function showShopAddChoice(player) {
  const form = new ActionFormData();
  form.title("§l§aAdd Shop Item");
  form.button("§ePick from inventory\n§8Choose an item you have");
  form.button("§aType manually\n§8Enter item ID yourself");
  form.button("§cCancel");
  form.show(player).then((r) => {
    if (r.canceled || r.selection === 2) { showShopSettings(player); return; }
    if (r.selection === 0) showShopItemPicker(player);
    else showShopAddManual(player, null);
  });
}

function showShopItemPicker(player) {
  const slots = getInventorySlots(player);
  if (slots.length === 0) { player.sendMessage("§cYour inventory is empty."); showShopSettings(player); return; }
  const form = new ActionFormData();
  form.title("§l§aChoose Item");
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i].stack;
    const name = s.typeId.replace("minecraft:", "");
    form.button(`§e${name}§7:${s.data ?? 0}\n§7${s.amount}x`);
  }
  form.button("§cCancel");
  form.show(player).then((r) => {
    if (r.canceled) { showShopSettings(player); return; }
    if (r.selection < slots.length) {
      const entry = slots[r.selection];
      const s = entry.stack;
      const spawnPos = {
        x: Math.floor(player.location.x) + 0.5,
        y: Math.floor(player.location.y),
        z: Math.floor(player.location.z) + 0.5,
      };
      const entity = player.dimension.spawnItem(s, spawnPos);
      const structName = `shop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const fx = Math.floor(spawnPos.x);
      const fy = Math.floor(spawnPos.y);
      const fz = Math.floor(spawnPos.z);
      const tx = Math.floor(spawnPos.x);
      const ty = Math.floor(spawnPos.y);
      const tz = Math.floor(spawnPos.z);
      let saved = false;
      try {
        const r2 = player.runCommand(`structure save ${structName} ${fx} ${fy} ${fz} ${tx} ${ty} ${tz} true disk false`);
        saved = r2 && r2.successCount > 0;
      } catch {}
      if (entity && entity.isValid()) entity.kill();
      if (!saved) {
        player.sendMessage("§cCould not save item structure. Your item is safe, try again.");
        showShopSettings(player);
        return;
      }
      const itemId = s.typeId;
      const itemData = s.data ?? 0;
      const itemName = s.nameTag || "";
      showShopAddFromInventory(player, itemId, itemData, itemName, structName);
    }
  });
}

function showShopAddFromInventory(player, itemId, itemData, itemName, structName) {
  const form = new ModalFormData();
  form.title("§l§aAdd Item (from inventory)");
  form.textField("Cost", "100", "");
  form.textField("Stock (ignored if unlimited)", "10", "");
  form.toggle("Unlimited stock", false);
  form.textField("Display name (blank = item name)", "", itemName);
  form.textField("Command (one per line)", "", "");
  form.textField("Required tag (blank = anyone)", "", "");
  form.show(player).then((r) => {
    if (r.canceled) { showShopSettings(player); return; }
    const [costStr, stockStr, unlimited, name, cmdStr, blockTag] = r.formValues;
    const cost = parseInt(costStr) || 0;
    if (cost <= 0) { player.sendMessage("§cCost must be positive."); return; }
    const stock = parseInt(stockStr) || 0;
    const items = getShopItems();
    const nk = `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    items[nk] = {
      itemId,
      data: itemData,
      cost,
      stock,
      unlimited: Boolean(unlimited),
      name: String(name).trim(),
      command: String(cmdStr).trim(),
      blockTag: String(blockTag).trim(),
      structureName: structName,
    };
    setShopItems(items);
    player.sendMessage(`§aShop item added! Data preserved as mcstructure.`);
    showShopSettings(player);
  });
}

function showShopAddManual(player, editKey) {
  const items = getShopItems();
  const existing = editKey ? items[editKey] : null;
  const form = new ModalFormData();
  form.title(existing ? "Edit Shop Item" : "Add Shop Item (manual)");
  form.textField("Item ID (blank = command only)", "", existing ? existing.itemId : "");
  form.textField("Item data", "0", existing ? String(existing.data ?? 0) : "0");
  form.textField("Cost", "100", existing ? String(existing.cost) : "");
  form.textField("Stock (ignored if unlimited)", "10", existing ? String(existing.stock) : "");
  form.toggle("Unlimited stock", existing ? Boolean(existing.unlimited) : false);
  form.textField("Display name (blank = item name)", "", existing ? existing.name : "");
  form.textField("Command (one per line)", "", existing ? existing.command : "");
  form.textField("Required tag (blank = anyone)", "", existing ? existing.blockTag : "");
  form.show(player).then((r) => {
    if (r.canceled) { showShopSettings(player); return; }
    const [itemId, dataStr, costStr, stockStr, unlimited, name, cmdStr, blockTag] = r.formValues;
    const cost = parseInt(costStr) || 0;
    if (cost <= 0) { player.sendMessage("§cCost must be positive."); return; }
    const stock = parseInt(stockStr) || 0;
    const obj = {
      itemId: String(itemId).trim(),
      data: parseInt(dataStr) || 0,
      cost,
      stock,
      unlimited: Boolean(unlimited),
      name: String(name).trim(),
      command: String(cmdStr).trim(),
      blockTag: String(blockTag).trim(),
    };
    if (editKey) {
      items[editKey] = obj;
    } else {
      const nk = `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      items[nk] = obj;
    }
    setShopItems(items);
    player.sendMessage(`§aShop item ${editKey ? "updated" : "added"}!`);
    showShopSettings(player);
  });
}

// ========== TRADE SYSTEM ==========

function getItemCount(player, itemId, itemData) {
  const inv = player.getComponent("inventory").container;
  let total = 0;
  for (let i = 0; i < inv.size; i++) {
    const s = inv.getItem(i);
    if (s && s.typeId === itemId && (s.data ?? 0) === (itemData ?? 0)) total += s.amount;
  }
  return total;
}

function formatItemList(items) {
  return items.map(i => `§e${i.count}x §f${i.id}§7:${i.data}`).join("\n");
}

function isUntradable(id) {
  const list = String(getSetting("trade_untradable")).split(",").map(s => s.trim()).filter(s => s);
  return list.some(u => id === u || id.endsWith(":" + u) || id.endsWith(u));
}

function moveItems(fromPlayer, toPlayer, items) {
  const fromInv = fromPlayer.getComponent("inventory").container;
  const toInv = toPlayer.getComponent("inventory").container;
  const taken = [];
  for (const spec of items) {
    let need = spec.count;
    for (let i = 0; i < fromInv.size && need > 0; i++) {
      const s = fromInv.getItem(i);
      if (!s || s.typeId !== spec.id || (s.data ?? 0) !== (spec.data ?? 0)) continue;
      const take = Math.min(need, s.amount);
      if (take >= s.amount) {
        fromInv.setItem(i, undefined);
        const leftover = toInv.addItem(s);
        if (leftover) {
          fromInv.setItem(i, leftover);
          for (const t of taken) fromInv.setItem(t.slot, t.item);
          return false;
        }
        taken.push({ slot: i, item: s });
      } else {
        s.amount -= take;
        fromInv.setItem(i, s);
        const stack = new ItemStack(spec.id, take);
        try { stack.data = spec.data ?? 0; } catch {}
        const leftover = toInv.addItem(stack);
        if (leftover) {
          s.amount += take;
          fromInv.setItem(i, s);
          for (const t of taken) fromInv.setItem(t.slot, t.item);
          return false;
        }
      }
      need -= take;
    }
    if (need > 0) {
      for (const t of taken) fromInv.setItem(t.slot, t.item);
      return false;
    }
  }
  return true;
}

function showTradeMenu(player) {
  const hasBuild = !!tradeBuilds[player.id];
  const form = new ActionFormData();
  form.title("§l§bTrade");
  form.button("§l§aSend Request\n§8Request to trade with someone");
  form.button("§l§3Incoming Requests\n§8View pending requests");
  if (hasBuild) form.button("§6Continue Building\n§8Finish your trade offer");
  form.button("§l§dIncoming Offers\n§8View pending trade offers");
  form.button("§l§cClose");
  form.show(player).then((r) => {
    if (r.canceled) return;
    let i = 0;
    if (r.selection === i++) { showSendTradeOffer(player); return; }
    if (r.selection === i++) { showIncomingRequests(player); return; }
    if (hasBuild && r.selection === i++) { showBuildOffer(player); return; }
    showIncomingTrades(player);
  });
}

function showSendTradeOffer(player) {
  if (hasBlockTag(player, "trade_block_tag")) {
    player.sendMessage("§cYou cannot trade.");
    return;
  }
  const players = world.getPlayers().filter(p => p.id !== player.id);
  if (players.length === 0) { player.sendMessage("§cNo other players online."); return; }
  const form = new ActionFormData();
  form.title("§l§aSend Trade Request");
  for (const p of players) form.button(p.name);
  form.show(player).then((r) => {
    if (r.canceled) { showTradeMenu(player); return; }
    const target = players[r.selection];
    const tid = player.id;
    const cooldown = Number(getSetting("trade_cooldown"));
    if (cooldowns[tid] && cooldowns[tid].trade && cooldowns[tid].trade > Date.now()) {
      const s = Math.ceil((cooldowns[tid].trade - Date.now()) / 1000);
      player.sendMessage(`§cWait ${s}s before sending another trade.`);
      return;
    }
    const reqKey = `${player.id}_${target.id}_${Date.now()}`;
    tradeRequests[reqKey] = {
      fromId: player.id,
      fromName: player.name,
      toId: target.id,
      toName: target.name,
      timestamp: Date.now(),
    };
    player.sendMessage(`§aTrade request sent to ${target.name}!`);
    target.sendMessage(`§e${player.name} wants to trade! They will see your inventory items. Check your trade menu.`);
    showTradeMenu(player);
  });
}

function getInventoryItems(player) {
  const inv = player.getComponent("inventory").container;
  const groups = {};
  for (let i = 0; i < inv.size; i++) {
    const s = inv.getItem(i);
    if (s) {
      const key = s.typeId + ":" + s.data;
      if (!groups[key]) groups[key] = { id: s.typeId, data: s.data, count: 0 };
      groups[key].count += s.amount;
    }
  }
  return Object.values(groups);
}

function getInventorySlots(player) {
  const inv = player.getComponent("inventory").container;
  const slots = [];
  for (let i = 0; i < inv.size; i++) {
    const s = inv.getItem(i);
    if (s) slots.push({ slot: i, stack: s });
  }
  return slots;
}

function showIncomingRequests(player) {
  const incoming = Object.entries(tradeRequests).filter(([, r]) => r.toId === player.id);
  if (incoming.length === 0) { player.sendMessage("§cNo pending trade requests."); return; }
  const form = new ActionFormData();
  form.title("§l§3Incoming Trade Requests");
  for (const req of incoming) {
    form.button(`§e${req[1].fromName}\n§8They will see your inventory`);
  }
  form.show(player).then((r) => {
    if (r.canceled) { showTradeMenu(player); return; }
    showTradeRequestAction(player, incoming[r.selection][0], incoming[r.selection][1]);
  });
}

function showTradeRequestAction(player, key, request) {
  if (!request || Date.now() - request.timestamp > 60000) {
    delete tradeRequests[key];
    player.sendMessage("§cRequest expired.");
    showIncomingRequests(player);
    return;
  }
  const form = new ActionFormData();
  form.title(`§l${request.fromName}`);
  form.body(`§cWarning: ${request.fromName} will be able to see the items in your inventory. Only accept if you trust them.`);
  form.button("§l§aAccept");
  form.button("§l§cDeny");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) { showIncomingRequests(player); return; }
    if (r.selection === 0) acceptTradeRequest(player, key, request);
    else if (r.selection === 1) denyTradeRequest(player, key, request);
    else showIncomingRequests(player);
  });
}

function acceptTradeRequest(player, key, request) {
  delete tradeRequests[key];
  const sender = world.getPlayers().find(p => p.id === request.fromId);
  if (!sender || !sender.isValid()) { player.sendMessage("§cSender is no longer online."); return; }
  tradeBuilds[request.fromId] = { target: player, targetName: player.name };
  player.sendMessage(`§aAccepted trade request from ${request.fromName}. They will now build the offer.`);
  sender.sendMessage(`§a${player.name} accepted your trade request! Build your offer using the trade menu.`);
}

function denyTradeRequest(player, key, request) {
  delete tradeRequests[key];
  const sender = world.getPlayers().find(p => p.id === request.fromId);
  if (sender && sender.isValid()) sender.sendMessage(`§c${player.name} denied your trade request.`);
  player.sendMessage(`§cDenied trade request from ${request.fromName}.`);
}

function showBuildOffer(player) {
  const build = tradeBuilds[player.id];
  if (!build) { player.sendMessage("§cNo pending trade build."); return; }
  showOfferSelectItems(player, build.target, []);
}

function showOfferSelectItems(player, target, offering) {
  const items = getInventoryItems(player);
  const available = items.filter(item => {
    if (isUntradable(item.id)) return false;
    const picked = offering.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
    return item.count - picked > 0;
  });
  const form = new ActionFormData();
  form.title(`§lOffer Items (${target.name})`);
  if (offering.length > 0) {
    form.body(`§6Offering:\n${offering.map(o => `§e${o.count}x §f${o.id.replace("minecraft:", "")}§7:${o.data}`).join("\n")}`);
  }
  for (const item of available) {
    const picked = offering.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
    const remaining = item.count - picked;
    const name = item.id.replace("minecraft:", "");
    form.button(`§e${name}§7:${item.data ?? 0}\n§7${remaining} available`);
  }
  if (offering.length > 0) form.button("§aDone offering§8 → Pick from target");
  form.button("§cCancel");
  form.show(player).then((r) => {
    if (r.canceled) { delete tradeBuilds[player.id]; showTradeMenu(player); return; }
    if (r.selection < available.length) {
      showOfferSetCount(player, target, offering, available[r.selection]);
    } else if (offering.length > 0 && r.selection === available.length) {
      showRequestSelectItems(player, target, offering, []);
    }
  });
}

function showOfferSetCount(player, target, offering, item) {
  const picked = offering.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
  const maxCount = item.count - picked;
  const name = item.id.replace("minecraft:", "");
  const form = new ModalFormData();
  form.title(`§l${name}`);
  form.slider(`Count (max ${maxCount})`, 1, Math.max(1, maxCount), 1, Math.min(maxCount, 1));
  form.show(player).then((r) => {
    if (r.canceled) { showOfferSelectItems(player, target, offering); return; }
    const count = Number(r.formValues[0]);
    offering.push({ id: item.id, count, data: item.data });
    showOfferSelectItems(player, target, offering);
  });
}

function showRequestSelectItems(player, target, offering, requesting) {
  const items = getInventoryItems(target);
  const available = items.filter(item => {
    if (isUntradable(item.id)) return false;
    const picked = requesting.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
    return item.count - picked > 0;
  });
  const form = new ActionFormData();
  form.title(`§lRequest Items (${target.name})`);
  if (requesting.length > 0) {
    form.body(`§6Requesting:\n${requesting.map(o => `§e${o.count}x §f${o.id.replace("minecraft:", "")}§7:${o.data}`).join("\n")}`);
  }
  for (const item of available) {
    const picked = requesting.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
    const remaining = item.count - picked;
    const name = item.id.replace("minecraft:", "");
    form.button(`§e${name}§7:${item.data ?? 0}\n§7${remaining} in target's inv`);
  }
  if (requesting.length > 0) form.button("§aDone requesting§8 → Confirm");
  form.button("§cGo back to offering");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection < available.length) {
      showRequestSetCount(player, target, offering, requesting, available[r.selection]);
    } else if (requesting.length > 0 && r.selection === available.length) {
      showBuildTradeConfirm(player, target, offering, requesting);
    } else {
      showOfferSelectItems(player, target, offering);
    }
  });
}

function showRequestSetCount(player, target, offering, requesting, item) {
  const picked = requesting.filter(o => o.id === item.id && o.data === item.data).reduce((s, o) => s + o.count, 0);
  const maxCount = item.count - picked;
  const name = item.id.replace("minecraft:", "");
  const form = new ModalFormData();
  form.title(`§l${name}`);
  form.slider(`Count (max ${maxCount})`, 1, Math.max(1, maxCount), 1, Math.min(maxCount, 1));
  form.show(player).then((r) => {
    if (r.canceled) { showRequestSelectItems(player, target, offering, requesting); return; }
    const count = Number(r.formValues[0]);
    requesting.push({ id: item.id, count, data: item.data });
    showRequestSelectItems(player, target, offering, requesting);
  });
}

function showBuildTradeConfirm(player, target, offering, requesting) {
  const form = new ActionFormData();
  form.title("§l§aConfirm Trade");
  form.body(`§6You offer:\n${formatItemList(offering)}\n\n§6You want from ${target.name}:\n${formatItemList(requesting)}`);
  form.button("§l§aSend");
  form.button("§l§cCancel");
  form.show(player).then((r) => {
    if (r.canceled || r.selection !== 0) {
      delete tradeBuilds[player.id];
      showTradeMenu(player);
      return;
    }
    const id = player.id;
    const tid = target.id;
    const key = `${id}_${tid}_${Date.now()}`;
    tradeOffers[key] = {
      fromId: id,
      fromName: player.name,
      toId: tid,
      toName: target.name,
      offering,
      requesting,
      timestamp: Date.now(),
    };
    const cooldown = Number(getSetting("trade_cooldown"));
    if (!cooldowns[id]) cooldowns[id] = {};
    cooldowns[id].trade = Date.now() + cooldown * 1000;
    delete tradeBuilds[player.id];
    player.sendMessage(`§aTrade offer sent to ${target.name}!`);
    target.sendMessage(`§e${player.name} sent you a trade offer! Check your trade menu.`);
    showTradeMenu(player);
  });
}

function showIncomingTrades(player) {
  const incoming = Object.entries(tradeOffers).filter(([, o]) => o.toId === player.id);
  if (incoming.length === 0) { player.sendMessage("§cNo incoming trade offers."); return; }
  const form = new ActionFormData();
  form.title("§l§3Incoming Trades");
  for (const [key, offer] of incoming) {
    form.button(`§e${offer.fromName}\n§8Click to view`);
  }
  form.show(player).then((r) => {
    if (r.canceled) { showTradeMenu(player); return; }
    showTradeDetail(player, incoming[r.selection][0], incoming[r.selection][1]);
  });
}

function showTradeDetail(player, key, offer) {
  if (!offer) { showIncomingTrades(player); return; }
  const expired = Date.now() - offer.timestamp > 120000;
  const form = new ActionFormData();
  form.title(`§l${offer.fromName}`);
  form.body(`§6They offer:\n${formatItemList(offer.offering)}\n\n§6They want:\n${formatItemList(offer.requesting)}`);
  if (expired) form.button("§l§7Expired");
  else form.button("§l§aAccept");
  form.button("§l§cDeny");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) { showIncomingTrades(player); return; }
    if (expired) { delete tradeOffers[key]; player.sendMessage("§cOffer expired."); showIncomingTrades(player); return; }
    if (r.selection === 0) acceptTrade(player, key);
    else if (r.selection === 1) denyTrade(player, key);
    else showIncomingTrades(player);
  });
}

function acceptTrade(player, key) {
  const offer = tradeOffers[key];
  if (!offer) { player.sendMessage("§cOffer no longer valid."); return; }
  const sender = world.getPlayers().find(p => p.id === offer.fromId);
  if (!sender || !sender.isValid()) { player.sendMessage("§cSender is no longer online."); delete tradeOffers[key]; return; }
  for (const rq of offer.requesting) {
    const have = getItemCount(player, rq.id, rq.data);
    if (have < rq.count) { player.sendMessage(`§cYou don't have enough ${rq.id} (have ${have}, need ${rq.count}).`); return; }
  }
  for (const o of offer.offering) {
    const have = getItemCount(sender, o.id, o.data);
    if (have < o.count) { player.sendMessage(`§c${offer.fromName} no longer has enough ${o.id}.`); delete tradeOffers[key]; return; }
  }
  if (!moveItems(sender, player, offer.offering)) { player.sendMessage("§cTrade failed — could not transfer offered items."); return; }
  if (!moveItems(player, sender, offer.requesting)) {
    moveItems(player, sender, offer.offering);
    player.sendMessage("§cTrade failed — could not transfer requested items.");
    return;
  }
  delete tradeOffers[key];
  player.sendMessage(`§aTrade with ${offer.fromName} completed!`);
  sender.sendMessage(`§aTrade with ${offer.toName} completed!`);
  player.playSound("random.levelup");
  sender.playSound("random.levelup");
}

function denyTrade(player, key) {
  const offer = tradeOffers[key];
  if (!offer) return;
  const sender = world.getPlayers().find(p => p.id === offer.fromId);
  if (sender && sender.isValid()) sender.sendMessage(`§c${player.name} denied your trade.`);
  player.sendMessage(`§cDenied trade from ${offer.fromName}.`);
  delete tradeOffers[key];
}

function showTradeSettings(player) {
  const form = new ModalFormData();
  form.title("Trade Settings");
  form.slider("Cooldown (seconds)", 0, 300, 1, Number(getSetting("trade_cooldown")));
  form.textField("Block tags (comma-separated)", "", String(getSetting("trade_block_tag")));
  form.textField("Non-tradable items (comma-separated IDs)", "", String(getSetting("trade_untradable")));
  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    const [cooldown, block, untradable] = r.formValues;
    setSetting("trade_cooldown", cooldown);
    setSetting("trade_block_tag", block);
    setSetting("trade_untradable", untradable);
    player.sendMessage("§aTrade settings updated!");
    showMainSettings(player);
  });
}

function getBotMessages() {
  const data = world.getDynamicProperty("cc_message_bot_data");
  if (!data) return {};
  try { return JSON.parse(String(data)); } catch { return {}; }
}

function setBotMessages(msgs) {
  world.setDynamicProperty("cc_message_bot_data", JSON.stringify(msgs));
}

function runMessageBot() {
  const msgs = getBotMessages();
  const keys = Object.keys(msgs);
  if (keys.length === 0) return;

  const delay = Number(getSetting("message_bot_delay")) * 1000;
  if (Date.now() - msgBotState.lastRun < delay) return;

  let idx;
  if (keys.length === 1) {
    idx = 0;
  } else {
    do { idx = Math.floor(Math.random() * keys.length); }
    while (idx === msgBotState.lastIndex);
  }

  const text = msgs[keys[idx]].text || "";
  if (!text) return;

  const players = world.getPlayers();
  if (players.length === 0) return;
  const json = JSON.stringify({ rawtext: [{ text }] });
  try { players[0].runCommand(`tellraw @a ${json}`); } catch {}
  msgBotState.lastIndex = idx;
  msgBotState.lastRun = Date.now();
}

function showMessageBotSettings(player) {
  const form = new ActionFormData();
  form.title("§l§dMessage Bot");
  form.button("§l§eManage Messages\n§8Add, edit or remove");
  form.button("§l§3Change Delay\n§8Time between messages");
  form.button("§l§cBack");

  form.show(player).then((r) => {
    if (r.canceled) { showMainSettings(player); return; }
    if (r.selection === 0) showManageBotMessages(player);
    else if (r.selection === 1) showBotDelayForm(player);
    else showMainSettings(player);
  });
}

function showBotDelayForm(player) {
  const form = new ModalFormData();
  form.title("Message Bot Delay");
  form.slider("Delay (seconds)", 1, 600, 1, Number(getSetting("message_bot_delay")));
  form.show(player).then((r) => {
    if (r.canceled) { showMessageBotSettings(player); return; }
    const [delay] = r.formValues;
    setSetting("message_bot_delay", delay);
    player.sendMessage(`§aMessage bot delay set to ${delay}s.`);
    showMessageBotSettings(player);
  });
}

function showManageBotMessages(player) {
  const msgs = getBotMessages();
  const keys = Object.keys(msgs);

  const form = new ActionFormData();
  form.title("§l§dBot Messages");
  for (const key of keys) {
    const text = msgs[key].text || "";
    const label = text.length > 30 ? text.slice(0, 30) + "..." : text;
    form.button(`§e${label}`);
  }
  form.button("§l§aAdd Message");
  form.button("§l§cBack");

  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection < keys.length) {
      showEditBotMessageForm(player, keys[r.selection]);
    } else if (r.selection === keys.length) {
      showAddBotMessageForm(player);
    } else {
      showMessageBotSettings(player);
    }
  });
}

function showAddBotMessageForm(player) {
  const form = new ModalFormData();
  form.title("Add Bot Message");
  form.textField("Message text", "");
  form.show(player).then((r) => {
    if (r.canceled) { showManageBotMessages(player); return; }
    const [text] = r.formValues;
    if (!String(text).trim()) { player.sendMessage("§cMessage cannot be empty."); return; }
    const msgs = getBotMessages();
    const key = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    msgs[key] = { text: String(text).trim() };
    setBotMessages(msgs);
    player.sendMessage("§aMessage added!");
    showManageBotMessages(player);
  });
}

function showEditBotMessageForm(player, key) {
  const msgs = getBotMessages();
  const entry = msgs[key];
  if (!entry) { showManageBotMessages(player); return; }

  const form = new ModalFormData();
  form.title("Edit Message");
  form.textField("Message text", "", entry.text);
  form.show(player).then((r) => {
    if (r.canceled) { showManageBotMessages(player); return; }
    const [text] = r.formValues;
    if (!String(text).trim()) {
      delete msgs[key];
      setBotMessages(msgs);
      player.sendMessage("§cMessage removed (empty text).");
      showManageBotMessages(player);
      return;
    }
    msgs[key].text = String(text).trim();
    setBotMessages(msgs);
    player.sendMessage("§aMessage updated!");
    showManageBotMessages(player);
  });
}

function showTeamsSettings(player) {
  const form = new ActionFormData();
  form.title("§l§bTeams Settings");
  form.button("§l§aAll Teams\n§8Browse all teams");
  form.button("§l§dSearch Team\n§8Find a team by name");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) showAllTeams(player, 0);
    else if (r.selection === 1) showSearchTeams(player);
    else showMainSettings(player);
  });
}

function showAllTeams(player, page) {
  const PAGE_SIZE = 10;
  const teams = getTeamsData();
  const names = Object.keys(teams).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const totalPages = Math.max(1, Math.ceil(names.length / PAGE_SIZE));
  if (page >= totalPages) page = totalPages - 1;
  const start = page * PAGE_SIZE;
  const pageNames = names.slice(start, start + PAGE_SIZE);
  const form = new ActionFormData();
  form.title(`§l§bAll Teams §7(p${page + 1}/${totalPages})`);
  for (const n of pageNames) form.button(`§l${n}\n§7${teams[n].members.length} member(s) · Owner: ${teams[n].owner}`);
  if (page > 0) form.button("§l§7< Previous Page");
  if (page < totalPages - 1) form.button("§l§7Next Page >");
  form.button("§l§cBack");
  form.show(player).then((r) => {
    if (r.canceled) return;
    const idx = r.selection;
    if (idx < pageNames.length) { showAdminTeamInfo(player, pageNames[idx]); return; }
    let offset = pageNames.length;
    if (page > 0) { if (idx === offset) { showAllTeams(player, page - 1); return; } offset++; }
    if (page < totalPages - 1) { if (idx === offset) { showAllTeams(player, page + 1); return; } offset++; }
    showTeamsSettings(player);
  });
}

function showSearchTeams(player) {
  const form = new ModalFormData();
  form.title("§l§dSearch Team");
  form.textField("§7Team name (partial match)", "Enter name...");
  form.show(player).then((r) => {
    if (r.canceled) { showTeamsSettings(player); return; }
    const query = String(r.formValues[0]).trim().toLowerCase();
    if (!query) { player.sendMessage("§cEnter a search term."); showSearchTeams(player); return; }
    const teams = getTeamsData();
    const matches = Object.keys(teams).filter(n => n.toLowerCase().includes(query)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    if (matches.length === 0) { player.sendMessage("§cNo teams found matching \"" + String(r.formValues[0]).trim() + "\"."); showTeamsSettings(player); return; }
    const resForm = new ActionFormData();
    resForm.title(`§l§dSearch Results §7(${matches.length})`);
    for (const n of matches) resForm.button(`§l${n}\n§7${teams[n].members.length} member(s) · Owner: ${teams[n].owner}`);
    resForm.button("§l§cBack");
    resForm.show(player).then((r2) => {
      if (r2.canceled) return;
      if (r2.selection < matches.length) showAdminTeamInfo(player, matches[r2.selection]);
      else showSearchTeams(player);
    });
  });
}

function showAdminTeamInfo(player, teamName) {
  const teams = getTeamsData();
  const team = teams[teamName];
  if (!team) { player.sendMessage("§cTeam \"" + teamName + "\" no longer exists."); showTeamsSettings(player); return; }
  const form = new ActionFormData();
  form.title("§l§cAdmin: §3" + teamName);
  for (const m of team.members) {
    const role = m === team.owner ? "§e[Owner]" : "§7[Member]";
    form.button(`§f${m}\n${role}`);
  }
  form.button("§l§bSpectate Member\n§8View a team member");
  form.button("§l§eSpectate Leader\n§8View " + team.owner);
  form.button("§l§aInvite Player\n§8Add to team");
  form.button(team.autoAcceptTpa !== false ? "§l§aAuto-Accept TPA: ON" : "§l§7Auto-Accept TPA: OFF");
  form.button("§l§cDelete Team");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    const idx = r.selection;
    let i = team.members.length;
    if (idx < i) {
      const member = team.members[idx];
      if (member === team.owner) {
        const others = team.members.filter(m => m !== member);
        if (others.length === 0) { player.sendMessage("§cNo other members to transfer ownership to."); showAdminTeamInfo(player, teamName); return; }
        const tf = new ActionFormData();
        tf.title("§l§6Transfer Ownership");
        for (const o of others) tf.button(o);
        tf.button("§l§7Cancel");
        tf.show(player).then((r2) => {
          if (r2.canceled) return;
          if (r2.selection >= others.length) { showAdminTeamInfo(player, teamName); return; }
          const newOwner = others[r2.selection];
          const td2 = getTeamsData();
          if (!td2[teamName]) { player.sendMessage("§cTeam no longer exists."); return; }
          td2[teamName].owner = newOwner;
          setTeamsData(td2);
          player.sendMessage(`§aTransferred ownership of ${teamName} to ${newOwner}.`);
          showAdminTeamInfo(player, teamName);
        });
      } else {
        const td2 = getTeamsData();
        if (!td2[teamName]) { player.sendMessage("§cTeam no longer exists."); return; }
        const t2 = td2[teamName];
        if (!t2.members.includes(member)) { player.sendMessage("§cPlayer is no longer in the team."); showAdminTeamInfo(player, teamName); return; }
        t2.members = t2.members.filter(m => m !== member);
        const pt2 = getPlayerTeamMap();
        delete pt2[member];
        setPlayerTeamMap(pt2);
        if (t2.members.length === 0) {
          delete td2[teamName];
          setTeamsData(td2);
          player.playSound("random.break");
          player.sendMessage(`§cTeam "${teamName}" deleted (no members left).`);
          showTeamsSettings(player);
        } else {
          setTeamsData(td2);
          player.playSound("random.break");
          player.sendMessage(`§cKicked ${member} from ${teamName}.`);
          showAdminTeamInfo(player, teamName);
        }
      }
      return;
    }
    if (idx === i++) {
      const online = world.getPlayers().filter(p => team.members.includes(p.name) && p.id !== player.id);
      if (online.length === 0) { player.sendMessage("§cNo team members online to spectate."); showAdminTeamInfo(player, teamName); return; }
      const sf = new ActionFormData();
      sf.title("§l§bSpectate Member");
      for (const p of online) sf.button(p.name);
      sf.button("§l§7Cancel");
      sf.show(player).then((r2) => {
        if (r2.canceled) return;
        if (r2.selection >= online.length) { showAdminTeamInfo(player, teamName); return; }
        const target = online[r2.selection];
        stopSpectating(player);
        player.sendMessage(`§aNow spectating ${target.name}. Use the team admin menu to stop.`);
        spectating[player.id] = { target };
        const cp = spectateCamPos(target);
        try { player.runCommand(`camera @s set minecraft:free pos ${cp.x} ${cp.y} ${cp.z} rot ${cp.pitch} ${cp.yaw}`); } catch { player.sendMessage("§cCamera command not available."); return; }
        spectating[player.id].interval = system.runInterval(() => {
          const s = spectating[player.id];
          if (!s || !s.target || !s.target.isValid() || !player.isValid()) { stopSpectating(player); return; }
          const cp2 = spectateCamPos(s.target);
          try { player.runCommand(`camera @s set minecraft:free pos ${cp2.x} ${cp2.y} ${cp2.z} rot ${cp2.pitch} ${cp2.yaw}`); } catch { stopSpectating(player); return; }
        }, 2);
      });
      return;
    }
    if (idx === i++) {
      const leader = world.getPlayers().find(p => p.name === team.owner);
      if (!leader || !leader.isValid()) { player.sendMessage("§cTeam leader is offline."); showAdminTeamInfo(player, teamName); return; }
      stopSpectating(player);
      player.sendMessage(`§aNow spectating ${leader.name} (leader). Use the team admin menu to stop.`);
      spectating[player.id] = { target: leader };
      const cp = spectateCamPos(leader);
      try { player.runCommand(`camera @s set minecraft:free pos ${cp.x} ${cp.y} ${cp.z} rot ${cp.pitch} ${cp.yaw}`); } catch { player.sendMessage("§cCamera command not available."); return; }
      spectating[player.id].interval = system.runInterval(() => {
        const s = spectating[player.id];
        if (!s || !s.target || !s.target.isValid() || !player.isValid()) { stopSpectating(player); return; }
        const cp2 = spectateCamPos(s.target);
        try { player.runCommand(`camera @s set minecraft:free pos ${cp2.x} ${cp2.y} ${cp2.z} rot ${cp2.pitch} ${cp2.yaw}`); } catch { stopSpectating(player); return; }
      }, 2);
      return;
    }
    if (idx === i++) {
      const mf = new ModalFormData();
      mf.title("§l§aInvite to Team");
      mf.textField("§7Player name", "Enter name...");
      mf.show(player).then((r2) => {
        if (r2.canceled) { showAdminTeamInfo(player, teamName); return; }
        const name = String(r2.formValues[0]).trim();
        if (!name) { player.sendMessage("§cEnter a player name."); showAdminTeamInfo(player, teamName); return; }
        const td2 = getTeamsData();
        if (!td2[teamName]) { player.sendMessage("§cTeam no longer exists."); return; }
        const t2 = td2[teamName];
        if (t2.members.includes(name)) { player.sendMessage("§cThat player is already in the team."); showAdminTeamInfo(player, teamName); return; }
        t2.members.push(name);
        setTeamsData(td2);
        const pt2 = getPlayerTeamMap();
        pt2[name] = teamName;
        setPlayerTeamMap(pt2);
        player.sendMessage(`§aAdded ${name} to ${teamName}.`);
        showAdminTeamInfo(player, teamName);
      });
      return;
    }
    if (idx === i++) { team.autoAcceptTpa = team.autoAcceptTpa !== false ? false : true; setTeamsData(teams); showAdminTeamInfo(player, teamName); return; }
    if (idx === i++) { const td2 = getTeamsData(); const pt2 = getPlayerTeamMap(); for (const m of (td2[teamName]?.members || [])) delete pt2[m]; setPlayerTeamMap(pt2); delete td2[teamName]; setTeamsData(td2); player.playSound("random.break"); player.sendMessage(`§cTeam "${teamName}" deleted.`); showTeamsSettings(player); return; }
    showTeamsSettings(player);
  });
}

function getTeamsData() {
  try { return JSON.parse(String(world.getDynamicProperty("cc_teams_data"))) || {}; } catch { return {}; }
}
function setTeamsData(d) { world.setDynamicProperty("cc_teams_data", JSON.stringify(d)); }

function getPlayerTeamMap() {
  try { return JSON.parse(String(world.getDynamicProperty("cc_player_team"))) || {}; } catch { return {}; }
}
function setPlayerTeamMap(d) { world.setDynamicProperty("cc_player_team", JSON.stringify(d)); }

function getTeamInvites() {
  try { return JSON.parse(String(world.getDynamicProperty("cc_team_invites"))) || {}; } catch { return {}; }
}
function setTeamInvites(d) { world.setDynamicProperty("cc_team_invites", JSON.stringify(d)); }

function getBindings() {
  const data = world.getDynamicProperty("cc_bindings");
  if (!data) return [];
  try { return JSON.parse(String(data)); } catch { return []; }
}
function setBindings(bindings) {
  world.setDynamicProperty("cc_bindings", JSON.stringify(bindings));
}

function cleanExpiredInvites() {
  const inv = getTeamInvites();
  const now = Date.now();
  let changed = false;
  for (const [k, arr] of Object.entries(inv)) {
    if (!Array.isArray(arr)) { delete inv[k]; changed = true; continue; }
    const before = arr.length;
    inv[k] = arr.filter(v => now - v.time <= 60000);
    if (inv[k].length !== before) changed = true;
    if (inv[k].length === 0) { delete inv[k]; changed = true; }
  }
  if (changed) setTeamInvites(inv);
  return inv;
}

function cameraspaceclear(dim, cx, cy, cz) {
  for (const [dx, dz] of [[0,0],[0.4,0],[-0.4,0],[0,0.4],[0,-0.4]]) {
    try { const b = dim.getBlock({ x: Math.floor(cx + dx), y: Math.floor(cy), z: Math.floor(cz + dz) });
      if (b && b.typeId !== "minecraft:air") return false;
    } catch {}
  }
  return true;
}
function spectateCamPos(target) {
  const loc = target.location;
  const rot = target.getRotation();
  const d = Math.PI / 180;
  const pr = rot.x * d, yr = rot.y * d;
  const fx = -Math.sin(yr) * Math.cos(pr);
  const fy = -Math.sin(pr);
  const fz = Math.cos(yr) * Math.cos(pr);
  const eyeY = loc.y + 1.62;
  const dim = target.dimension;
  let lo = 0, hi = 0.8;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) / 2;
    if (!cameraspaceclear(dim, loc.x + fx * mid, eyeY + fy * mid, loc.z + fz * mid)) hi = mid; else lo = mid;
  }
  const dist = lo < 0.05 ? 0.05 : lo;
  return {
    x: Math.floor((loc.x + fx * dist) * 100) / 100,
    y: Math.floor((eyeY + fy * dist) * 100) / 100,
    z: Math.floor((loc.z + fz * dist) * 100) / 100,
    pitch: Math.floor(rot.x * 10) / 10,
    yaw: Math.floor(rot.y * 10) / 10
  };
}

function showSpectateMember(player, team) {
  const online = world.getPlayers().filter(p => team.members.includes(p.name) && p.id !== player.id);
  if (online.length === 0) { player.sendMessage("§cNo team members online."); return; }
  const form = new ActionFormData();
  form.title("§l§aSpectate Member");
  for (const p of online) form.button(p.name);
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection >= online.length) return;
    const target = online[r.selection];
    stopSpectating(player);
    const id = player.id;
    player.sendMessage(`§aNow spectating ${target.name}. Use the team menu to stop.`);

    spectating[id] = { target };
    const p = spectateCamPos(target);
    try { player.runCommand(`camera @s set minecraft:free pos ${p.x} ${p.y} ${p.z} rot ${p.pitch} ${p.yaw}`); } catch { player.sendMessage("§cCamera command not available."); return; }

    spectating[id].interval = system.runInterval(() => {
      const s = spectating[id];
      if (!s || !s.target || !s.target.isValid() || !player.isValid()) { stopSpectating(player); return; }
      const cp = spectateCamPos(s.target);
      try { player.runCommand(`camera @s set minecraft:free pos ${cp.x} ${cp.y} ${cp.z} rot ${cp.pitch} ${cp.yaw}`); } catch { stopSpectating(player); return; }
    }, 2);
  });
}

function stopSpectating(player) {
  const id = player.id;
  const s = spectating[id];
  if (s && s.interval !== undefined) system.clearRun(s.interval);
  delete spectating[id];
  try { player.runCommand("camera @s clear"); } catch {}
}

function showTeamMenu(player) {
  cleanExpiredInvites();
  const pt = getPlayerTeamMap();
  const teamName = pt[player.name];
  const form = new ActionFormData();
  form.title("§l§bTeams");
  const isSpectating = !!spectating[player.id];
  if (isSpectating) form.button("§l§cStop Spectating\n§8Return to your body");
  if (!teamName) {
    form.button("§l§aCreate Team\n§8Start a new team");
    const invites = getTeamInvites();
    const myInvites = invites[player.name.toLowerCase()];
    if (myInvites && myInvites.length > 0) form.button("§l§ePending Invites\n§8" + myInvites.length + " invitation(s)");
  } else {
    form.button("§l§3Manage Team\n§8View members");
    form.button("§l§aInvite to Team\n§8Send an invitation");
    form.button("§l§cLeave Team\n§8" + teamName);
  }
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    let i = 0;
    if (isSpectating) { if (r.selection === i++) { stopSpectating(player); player.sendMessage("§aStopped spectating."); return; } }
    const btns = [];
    if (!teamName) {
      btns.push("create");
      const invs = getTeamInvites()[player.name.toLowerCase()];
      if (invs && invs.length > 0) btns.push("invites");
    } else {
      btns.push("manage", "invite", "leave");
    }
    btns.push("back");
    const sel = btns[r.selection - (isSpectating ? 1 : 0)];
    if (sel === "create") showCreateTeamForm(player);
    else if (sel === "invites") showTeamInvites(player);
    else if (sel === "manage") showManageTeam(player);
    else if (sel === "invite") showInviteToTeam(player);
    else if (sel === "leave") leaveTeam(player);
  });
}

function showCreateTeamForm(player) {
  const pt = getPlayerTeamMap();
  if (pt[player.name]) { player.sendMessage("§cYou are already in a team."); return; }
  const form = new ModalFormData();
  form.title("§l§aCreate Team");
  form.textField("Team Name", "MyAwesomeTeam");
  form.show(player).then((r) => {
    if (r.canceled) { showTeamMenu(player); return; }
    const raw = String(r.formValues[0]).trim();
    if (!raw || raw.length > 20) { player.sendMessage("§cTeam name must be 1\u201320 characters."); return; }
    const teams = getTeamsData();
    if (teams[raw]) { player.sendMessage("§cA team with that name already exists."); return; }
    teams[raw] = { owner: player.name, members: [player.name], autoAcceptTpa: true };
    setTeamsData(teams);
    const pt2 = getPlayerTeamMap();
    pt2[player.name] = raw;
    setPlayerTeamMap(pt2);
    player.sendMessage(`§aTeam \u201c${raw}\u201d created!`);
    player.playSound("block.enchanting_table.use");
  });
}

function showManageTeam(player) {
  const pt = getPlayerTeamMap();
  const teamName = pt[player.name];
  if (!teamName) { player.sendMessage("§cYou are not in a team."); return; }
  const teams = getTeamsData();
  const team = teams[teamName];
  if (!team) { player.sendMessage("§cTeam data corrupted."); return; }
  const isOwner = team.owner === player.name;
  const form = new ActionFormData();
  form.title("§l§3" + teamName);
  for (const m of team.members) {
    const role = m === team.owner ? "§e[Owner]" : "§7[Member]";
    form.button(`§f${m}\n${role}`);
  }
  if (isOwner) form.button("§l§bSpectate Member\n§8View a team member");
  if (isOwner && team.members.length > 1) form.button("§l§cKick Member");
  if (isOwner) form.button(team.autoAcceptTpa !== false ? "§l§aAuto-Accept TPA: ON\n§8Team TP accepted automatically" : "§l§7Auto-Accept TPA: OFF\n§8Team TP requires manual accept");
  if (isOwner) form.button(`§l§8Hide team chats from admins\n§7${team.hideTeamChats ? "ON" : "OFF"}`);
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    let i = team.members.length;
    if (isOwner) { if (r.selection === i++) { showSpectateMember(player, team); return; } }
    if (isOwner && team.members.length > 1) { if (r.selection === i++) { showKickMemberForm(player, team); return; } }
    if (isOwner) { if (r.selection === i++) { team.autoAcceptTpa = team.autoAcceptTpa !== false ? false : true; setTeamsData(teams); showManageTeam(player); return; } }
    if (isOwner) { if (r.selection === i++) { team.hideTeamChats = !team.hideTeamChats; setTeamsData(teams); showManageTeam(player); return; } }
  });
}

function showKickMemberForm(player, team) {
  const members = team.members.filter(m => m !== team.owner);
  if (members.length === 0) { player.sendMessage("§cNo members to kick."); return; }
  const form = new ActionFormData();
  form.title("§l§cKick Member");
  for (const m of members) form.button(m);
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection >= members.length) return;
    const target = members[r.selection];
    const td = getTeamsData();
    const tn = Object.keys(td).find(k => td[k] && td[k].members && td[k].members.includes(target));
    if (!tn) { player.sendMessage("§cPlayer is no longer in the team."); return; }
    const t = td[tn];
    if (t.owner !== player.name) { player.sendMessage("§cYou are not the owner."); return; }
    t.members = t.members.filter(m => m !== target);
    setTeamsData(td);
    const pt = getPlayerTeamMap();
    delete pt[target];
    setPlayerTeamMap(pt);
    player.playSound("random.break");
    if (t.members.length === 0) {
      delete td[tn];
      setTeamsData(td);
    }
    player.sendMessage(`§aKicked ${target} from the team.`);
    const kicked = world.getPlayers().find(p => p.name === target);
    if (kicked) kicked.sendMessage(`§cYou were kicked from ${tn}.`);
  });
}

function showInviteToTeam(player) {
  const pt = getPlayerTeamMap();
  const teamName = pt[player.name];
  if (!teamName) { player.sendMessage("§cYou are not in a team."); return; }
  const teams = getTeamsData();
  const team = teams[teamName];
  if (!team) { player.sendMessage("§cTeam data corrupted."); return; }
  const online = world.getPlayers().filter(p =>
    p.name !== player.name && !team.members.includes(p.name)
  );
  if (online.length === 0) { player.sendMessage("§cNo players available to invite."); return; }
  const form = new ActionFormData();
  form.title("§l§aInvite to Team");
  for (const p of online) form.button(p.name);
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection >= online.length) return;
    const target = online[r.selection];
    const invites = getTeamInvites();
    const key = target.name.toLowerCase();
    if (!invites[key]) invites[key] = [];
    const existing = invites[key].find(i => i.team === teamName);
    if (existing) { existing.time = Date.now(); }
    else { invites[key].push({ team: teamName, from: player.name, time: Date.now() }); }
    setTeamInvites(invites);
    player.sendMessage(`§aInvited ${target.name} to ${teamName}.`);
    target.sendMessage(`§e${player.name} invited you to join §b${teamName}§e! Open the Team menu to accept.`);
  });
}

function showTeamInvites(player) {
  const invites = getTeamInvites();
  const myInvites = invites[player.name.toLowerCase()];
  if (!myInvites || myInvites.length === 0) { player.sendMessage("§cNo pending invites."); showTeamMenu(player); return; }
  const form = new ActionFormData();
  form.title("§l§ePending Invites");
  for (const inv of myInvites) {
    form.button(`§a${inv.team}\n§7from §f${inv.from}`);
  }
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection >= myInvites.length) return;
    showTeamInviteAction(player, myInvites[r.selection]);
  });
}

function showTeamInviteAction(player, inv) {
  const form = new ActionFormData();
  form.title(`§l${inv.team}`);
  form.button("§l§aAccept");
  form.button("§l§cDeny");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) acceptTeamInvite(player, inv);
    else if (r.selection === 1) denyTeamInvite(player, inv.team);
  });
}

function acceptTeamInvite(player, inv) {
  const pt = getPlayerTeamMap();
  if (pt[player.name]) { player.sendMessage("§cYou are already in a team."); return; }
  const teams = getTeamsData();
  const team = teams[inv.team];
  if (!team) { player.sendMessage("§cThat team no longer exists."); return; }
  team.members.push(player.name);
  setTeamsData(teams);
  pt[player.name] = inv.team;
  setPlayerTeamMap(pt);
  const invites = getTeamInvites();
  const key = player.name.toLowerCase();
  if (invites[key]) {
    invites[key] = invites[key].filter(i => i.team !== inv.team);
    if (invites[key].length === 0) delete invites[key];
  }
  setTeamInvites(invites);
  player.sendMessage(`§aYou joined ${inv.team}!`);
  for (const m of team.members) {
    if (m !== player.name) {
      const p = world.getPlayers().find(pl => pl.name === m);
      if (p) p.sendMessage(`§e${player.name} joined the team.`);
    }
  }
}

function denyTeamInvite(player, targetTeam) {
  const invites = getTeamInvites();
  const key = player.name.toLowerCase();
  if (invites[key]) {
    invites[key] = invites[key].filter(i => i.team !== targetTeam);
    if (invites[key].length === 0) delete invites[key];
  }
  setTeamInvites(invites);
  player.sendMessage("§cInvite denied.");
  showTeamMenu(player);
}

function leaveTeam(player) {
  const pt = getPlayerTeamMap();
  const teamName = pt[player.name];
  if (!teamName) { player.sendMessage("§cYou are not in a team."); return; }
  const teams = getTeamsData();
  const team = teams[teamName];
  if (!team) { player.sendMessage("§cTeam data corrupted."); return; }
  if (team.owner === player.name) {
    if (team.members.length > 1) {
      team.members = team.members.filter(m => m !== player.name);
      team.owner = team.members[0];
      setTeamsData(teams);
      delete pt[player.name];
      setPlayerTeamMap(pt);
      player.sendMessage(`§aYou left ${teamName}. Ownership transferred to ${team.owner}.`);
      const newOwner = world.getPlayers().find(p => p.name === team.owner);
      if (newOwner) newOwner.sendMessage(`§eYou are now the owner of ${teamName}.`);
      for (const m of team.members) {
        if (m !== team.owner) {
          const p = world.getPlayers().find(pl => pl.name === m);
          if (p) p.sendMessage(`§e${player.name} left the team.`);
        }
      }
    } else {
      delete teams[teamName];
      setTeamsData(teams);
      delete pt[player.name];
      setPlayerTeamMap(pt);
      player.sendMessage(`§aTeam ${teamName} disbanded.`);
      player.playSound("random.break");
    }
  } else {
    team.members = team.members.filter(m => m !== player.name);
    setTeamsData(teams);
    delete pt[player.name];
    setPlayerTeamMap(pt);
    if (team.members.length === 0) {
      delete teams[teamName];
      setTeamsData(teams);
    }
    player.sendMessage(`§aYou left ${teamName}.`);
    player.playSound("random.break");
    for (const m of team.members) {
      const p = world.getPlayers().find(pl => pl.name === m);
      if (p) p.sendMessage(`§e${player.name} left the team.`);
    }
  }
}

function executeBinding(player, trigger) {
  const item = player.getComponent("inventory").container.getItem(player.selectedSlotIndex);
  if (!item) return;
  const bindings = getBindings();
  for (const b of bindings) {
    if (b.itemId === item.typeId && b.trigger === trigger) {
      try { player.runCommand(b.command); } catch {}
    }
  }
}

function showBindingsSettings(player) {
  const form = new ActionFormData();
  form.title("§l§5Command Bindings");
  form.button("§l§aAdd Binding\n§8Item + trigger + command");
  form.button("§l§dView All Bindings\n§8List and delete");
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection === 0) showAddBinding(player);
    else if (r.selection === 1) showBindingList(player);
    else showMainSettings(player);
  });
}

function showAddBinding(player) {
  const form = new ModalFormData();
  form.title("§l§aAdd Binding");
  form.textField("Item ID", "e.g. minecraft:diamond_sword");
  form.dropdown("Trigger", ["Right Click", "Left Click", "Sneak", "Jump"], 0);
  form.textField("Command", "e.g. say Hello!");
  form.show(player).then((r) => {
    if (r.canceled) { showBindingsSettings(player); return; }
    const [itemId, triggerIdx, command] = r.formValues;
    if (!itemId || !command) { player.sendMessage("§cItem ID and command are required."); showBindingsSettings(player); return; }
    const triggers = ["right_click", "left_click", "sneak", "jump"];
    const bindings = getBindings();
    bindings.push({ itemId, trigger: triggers[triggerIdx], command });
    setBindings(bindings);
    player.sendMessage(`§aBinding added: ${itemId} (${triggers[triggerIdx]})`);
    showBindingsSettings(player);
  });
}

function showBindingList(player) {
  const bindings = getBindings();
  const form = new ActionFormData();
  form.title("§l§dCommand Bindings");
  if (bindings.length === 0) {
    form.button("§l§7(no bindings)");
    form.button("§l§7Back");
    form.show(player).then((r) => { if (r.canceled) return; showBindingsSettings(player); });
    return;
  }
  const triggers = { right_click: "RC", left_click: "LC", sneak: "SNK", jump: "JMP" };
  for (let i = 0; i < bindings.length; i++) {
    const b = bindings[i];
    const label = `${b.itemId.split(":")[1] || b.itemId} [${triggers[b.trigger] || b.trigger}]`;
    form.button(`§e${label}\n§7${b.command.length > 30 ? b.command.slice(0, 27) + "..." : b.command}`);
  }
  form.button("§l§7Back");
  form.show(player).then((r) => {
    if (r.canceled) return;
    if (r.selection >= bindings.length) { showBindingsSettings(player); return; }
    const idx = r.selection;
    const q = new ActionFormData();
    q.title("§l§eBinding Options");
    q.button("§l§aKeep");
    q.button("§l§bEdit\n§7Modify this binding");
    q.button("§l§cDelete");
    q.show(player).then((r2) => {
      if (r2.canceled) { showBindingsSettings(player); return; }
      if (r2.selection === 0) { showBindingsSettings(player); return; }
      if (r2.selection === 1) {
        const b = getBindings()[idx];
        if (!b) { showBindingsSettings(player); return; }
        const triggers = ["right_click", "left_click", "sneak", "jump"];
        const triggerLabels = ["Right Click", "Left Click", "Sneak", "Jump"];
        const trigIdx = triggers.indexOf(b.trigger);
        const f = new ModalFormData();
        f.title("§l§bEdit Binding");
        f.textField("Item ID", "", b.itemId);
        f.dropdown("Trigger", triggerLabels, trigIdx >= 0 ? trigIdx : 0);
        f.textField("Command", "", b.command);
        f.show(player).then((r3) => {
          if (r3.canceled) { showBindingsSettings(player); return; }
          const [itemId, triggerIdx, command] = r3.formValues;
          if (!itemId || !command) { player.sendMessage("§cItem ID and command are required."); showBindingsSettings(player); return; }
          const b3 = getBindings();
          if (b3[idx]) { b3[idx] = { itemId, trigger: triggers[triggerIdx], command }; setBindings(b3); }
          player.sendMessage("§aBinding updated.");
          showBindingsSettings(player);
        });
        return;
      }
      const b2 = getBindings();
      b2.splice(idx, 1);
      setBindings(b2);
      player.sendMessage("§cBinding deleted.");
      showBindingsSettings(player);
    });
  });
}

function getMatchmakingRooms() {
  const data = world.getDynamicProperty("cc_matchmaking_rooms");
  if (!data) return {};
  try { return JSON.parse(String(data)); } catch { return {}; }
}
function setMatchmakingRooms(rooms) {
  world.setDynamicProperty("cc_matchmaking_rooms", JSON.stringify(rooms));
}

function showMatchmakingSettings(player) {
  const rooms = getMatchmakingRooms();
  const keys = Object.keys(rooms);
  const form = new ActionFormData();
  form.title("§l§eMatchmaking Rooms");
  for (const key of keys) {
    const r = rooms[key];
    form.button(`§l§e${r.name}\n§7${r.queueTag} | ${r.minPlayers}-${r.maxPlayers} players | ${Object.keys(r.spawns || {}).length} teams`);
  }
  form.button("§l§aAdd Room");
  form.button("§l§7Back");
  form.show(player).then((res) => {
    if (res.canceled) return;
    if (res.selection < keys.length) {
      showRoomOptions(player, keys[res.selection]);
    } else if (res.selection === keys.length) {
      showRoomForm(player, null);
    } else {
      showMainSettings(player);
    }
  });
}

function showRoomOptions(player, roomId) {
  const rooms = getMatchmakingRooms();
  const r = rooms[roomId];
  if (!r) { showMatchmakingSettings(player); return; }
  const form = new ActionFormData();
  form.title(`§l§e${r.name}`);
  form.button("§l§bEdit\n§7Modify room settings");
  form.button("§l§cDelete\n§7Remove this room");
  form.button("§l§7Back");
  form.show(player).then((res) => {
    if (res.canceled) { showMatchmakingSettings(player); return; }
    if (res.selection === 0) {
      showRoomForm(player, roomId);
    } else if (res.selection === 1) {
      delete rooms[roomId];
      setMatchmakingRooms(rooms);
      player.sendMessage(`§cRoom "${r.name}" deleted.`);
      showMatchmakingSettings(player);
    } else {
      showMatchmakingSettings(player);
    }
  });
}

function showRoomForm(player, roomId) {
  const rooms = getMatchmakingRooms();
  const existing = roomId ? rooms[roomId] : null;
  const form = new ModalFormData();
  form.title(existing ? "§l§bEdit Room" : "§l§aAdd Room");
  form.textField("Room Name", "SkyWars", existing ? existing.name : "");
  form.textField("Queue Tag ID", "skywars", existing ? existing.queueTag : "");
  form.slider("Min Players", 1, 10, 1, existing ? existing.minPlayers : 2);
  form.slider("Max Players", 1, 10, 1, existing ? existing.maxPlayers : 8);
  form.toggle("Auto Team Placement", existing ? existing.autoAssign !== false : true);
  form.slider("Max Teammates Per Team", 1, 10, 1, existing ? existing.maxPerTeam : 2);
  const spawnStr = existing && existing.spawns ? existing.spawns.map(s => `${s.x},${s.y},${s.z}`).join("; ") : "";
  form.textField("Spawn Coords (x,y,z per team, semicolon-sep)", "0,64,0; 10,64,0", spawnStr);
  form.dropdown("Destructibility", ["Destructible", "Indestructible", "Semi-Destructible"], existing ? (existing.destructibility === "indestructible" ? 1 : existing.destructibility === "semi-destructible" ? 2 : 0) : 0);
  form.textField("mcstructure ID", "my_map", existing ? existing.structureId : "");
  form.show(player).then((res) => {
    if (res.canceled) { roomId ? showRoomOptions(player, roomId) : showMatchmakingSettings(player); return; }
    const [name, queueTag, minP, maxP, autoAssign, maxPerTeam, spawnStr2, destIdx, structureId] = res.formValues;
    if (!name || !queueTag) { player.sendMessage("§cName and Queue Tag are required."); return; }
    if (minP > maxP) { player.sendMessage("§cMin Players cannot exceed Max Players."); return; }
    const spawns = [];
    for (const part of String(spawnStr2).split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const coords = trimmed.split(",").map(s => Number(s.trim()));
      if (coords.length === 3 && !isNaN(coords[0]) && !isNaN(coords[1]) && !isNaN(coords[2])) {
        spawns.push({ x: coords[0], y: coords[1], z: coords[2] });
      }
    }
    if (spawns.length === 0) { player.sendMessage("§cAt least one valid spawn coordinate is required (x,y,z)."); return; }
    if (spawns.length > 10) { player.sendMessage("§cMaximum 10 teams (spawnpoints)."); return; }
    const destruct = destIdx === 0 ? "destructible" : destIdx === 1 ? "indestructible" : "semi-destructible";
    const obj = { name: String(name).trim(), queueTag: String(queueTag).trim(), minPlayers: minP, maxPlayers: maxP, autoAssign, maxPerTeam, spawns, destructibility: destruct, structureId: String(structureId).trim() };
    if (existing) {
      rooms[roomId] = obj;
      player.sendMessage(`§aRoom "${name}" updated.`);
    } else {
      const id = `room_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      rooms[id] = obj;
      player.sendMessage(`§aRoom "${name}" created.`);
    }
    setMatchmakingRooms(rooms);
    showMatchmakingSettings(player);
  });
}

const matchmakingQueue = {};

function broadcastRoom(roomId, msg) {
  const q = matchmakingQueue[roomId];
  if (!q) return;
  for (const p of q.players) {
    try { p.player.sendMessage(msg); } catch {}
  }
}

function broadcastRoomSound(roomId, sound) {
  const q = matchmakingQueue[roomId];
  if (!q) return;
  for (const p of q.players) {
    try { p.player.playSound(sound); } catch {}
  }
}

function buildCage(player, sx, sy, sz) {
  try {
    player.runCommand(`fill ${sx-1} ${sy-1} ${sz-1} ${sx+1} ${sy+2} ${sz+1} glass`);
    player.runCommand(`fill ${sx} ${sy} ${sz} ${sx} ${sy+1} ${sz} air`);
  } catch {}
}

function removeCage(sx, sy, sz) {
  try {
    world.getDimension("minecraft:overworld").runCommand(`fill ${sx-1} ${sy-1} ${sz-1} ${sx+1} ${sy+2} ${sz+1} air destroy`);
  } catch {}
}

function cleanPlayerFromQueue(player) {
  for (const [roomId, q] of Object.entries(matchmakingQueue)) {
    const idx = q.players.findIndex(p => p.name === player.name);
    if (idx >= 0) {
      const pInfo = q.players[idx];
      if (pInfo.cage) removeCage(pInfo.cage.x, pInfo.cage.y, pInfo.cage.z);
      q.players.splice(idx, 1);
      broadcastRoom(roomId, `§e${player.name} left. (${q.players.length}/${q.maxPlayers})`);
      if (q.players.length === 0) {
        if (q.countdownTimer) system.clearRun(q.countdownTimer);
        delete matchmakingQueue[roomId];
      } else if (q.phase === "countdown" && q.players.length < q.minPlayers) {
        if (q.countdownTimer) system.clearRun(q.countdownTimer);
        q.phase = "waiting";
        broadcastRoom(roomId, "§cNot enough players. Countdown stopped.");
      }
      return true;
    }
  }
  return false;
}

function cmdJoin(player, args) {
  if (!getSetting("enable_matchmaking")) { player.sendMessage("§cMatchmaking is disabled."); return; }
  for (const q of Object.values(matchmakingQueue)) {
    if (q.players.find(p => p.name === player.name)) { player.sendMessage("§cYou are already in a queue. Use !leave to leave."); return; }
  }
  if (args.length < 1) { player.sendMessage("§cUsage: !join <queueTag>"); return; }
  const tag = args.join(" ");
  const rooms = getMatchmakingRooms();
  let bestRoom = null, bestId = null, bestCount = -1;
  for (const [id, r] of Object.entries(rooms)) {
    if (r.queueTag !== tag) continue;
    const q = matchmakingQueue[id];
    if (q && q.phase === "playing") continue;
    const count = q ? q.players.length : 0;
    if (count >= r.maxPlayers) continue;
    if (count > bestCount) { bestCount = count; bestRoom = r; bestId = id; }
  }
  if (!bestRoom) {
    for (const [id, r] of Object.entries(rooms)) {
      if (r.queueTag !== tag) continue;
      const q = matchmakingQueue[id];
      if (q && q.phase === "playing") continue;
      if (!q || q.players.length < r.maxPlayers) { bestRoom = r; bestId = id; bestCount = 0; break; }
    }
  }
  if (!bestRoom) { player.sendMessage("§cNo available rooms with that tag."); return; }
  const room = bestRoom;

  if (!matchmakingQueue[bestId]) {
    matchmakingQueue[bestId] = { players: [], countdownTimer: null, countdownSecs: 0, phase: "waiting", maxPlayers: room.maxPlayers, minPlayers: room.minPlayers };
  }
  const q = matchmakingQueue[bestId];

  if (room.autoAssign !== false) {
    const teamCounts = room.spawns.map((_, i) => q.players.filter(p => p.teamIndex === i).length);
    let minCount = Infinity, teamIdx = 0;
    for (let i = 0; i < teamCounts.length; i++) {
      if (teamCounts[i] < room.maxPerTeam && teamCounts[i] < minCount) { minCount = teamCounts[i]; teamIdx = i; }
    }
    if (minCount === Infinity) { player.sendMessage("§cAll teams are full."); return; }
    doJoinTeam(player, bestId, teamIdx);
  } else {
    const form = new ActionFormData();
    form.title("§l§eSelect Team");
    for (let i = 0; i < room.spawns.length; i++) {
      const count = q.players.filter(p => p.teamIndex === i).length;
      const full = count >= room.maxPerTeam;
      form.button(`§l${full ? "§8" : "§a"}Team ${i + 1} (${count}/${room.maxPerTeam})`);
    }
    form.button("§l§7Cancel");
    form.show(player).then((r) => {
      if (r.canceled || r.selection >= room.spawns.length) return;
      const idx = r.selection;
      const count = q.players.filter(p => p.teamIndex === idx).length;
      if (count >= room.maxPerTeam) { player.sendMessage("§cThat team is full."); return; }
      doJoinTeam(player, bestId, idx);
    });
  }
}

function doJoinTeam(player, roomId, teamIndex) {
  const rooms = getMatchmakingRooms();
  const room = rooms[roomId];
  if (!room) { player.sendMessage("§cRoom no longer exists."); return; }
  const q = matchmakingQueue[roomId];
  if (!q) { player.sendMessage("§cQueue error."); return; }
  if (q.phase === "playing") { player.sendMessage("§cGame already in progress."); return; }
  const spawn = room.spawns[teamIndex];
  if (!spawn) { player.sendMessage("§cInvalid team."); return; }
  const sx = Math.floor(spawn.x), sy = Math.floor(spawn.y + 2), sz = Math.floor(spawn.z);
  q.players.push({ name: player.name, player, teamIndex, spawn: room.spawns[teamIndex], cage: { x: sx, y: sy, z: sz } });
  try { player.teleport({ x: sx + 0.5, y: sy, z: sz + 0.5 }); } catch {}
  buildCage(player, sx, sy, sz);
  player.sendMessage(`§aJoined ${room.name} (Team ${teamIndex + 1}).`);
  broadcastRoom(roomId, `§e${player.name} joined. (${q.players.length}/${room.maxPlayers})`);

  if (q.phase === "waiting" && q.players.length >= room.minPlayers) {
    q.phase = "countdown";
    q.countdownSecs = q.players.length >= room.maxPlayers ? 5 : 15;
    broadcastRoom(roomId, `§eGame starting in ${q.countdownSecs} seconds!`);
    broadcastRoomSound(roomId, "random.orb");
    q.countdownTimer = system.runInterval(() => {
      if (!matchmakingQueue[roomId]) return;
      const q2 = matchmakingQueue[roomId];
      q2.countdownSecs--;
      if (q2.countdownSecs > 0 && q2.countdownSecs <= 5) {
        broadcastRoom(roomId, `§e${q2.countdownSecs}...`);
        broadcastRoomSound(roomId, "random.orb");
      }
      if (q2.countdownSecs <= 0) {
        if (q2.countdownTimer) system.clearRun(q2.countdownTimer);
        startGame(roomId);
      }
      if (q2.players.length < q2.minPlayers) {
        if (q2.countdownTimer) system.clearRun(q2.countdownTimer);
        q2.phase = "waiting";
        broadcastRoom(roomId, "§cNot enough players. Countdown stopped.");
      }
    }, 20);
  }
}

function cmdLeaveQueue(player) {
  if (cleanPlayerFromQueue(player)) player.sendMessage("§aYou left the queue.");
  else player.sendMessage("§cYou are not in a queue.");
}

function startGame(roomId) {
  const rooms = getMatchmakingRooms();
  const room = rooms[roomId];
  if (!room) return;
  const q = matchmakingQueue[roomId];
  if (!q || q.phase !== "countdown") return;
  q.phase = "playing";

  for (const pInfo of q.players) {
    if (pInfo.cage) {
      removeCage(pInfo.cage.x, pInfo.cage.y, pInfo.cage.z);
    }
  }

  if (room.structureId) {
    try {
      const firstSpawn = room.spawns[0];
      if (firstSpawn) {
        world.getDimension("minecraft:overworld").runCommand(`structure load "${room.structureId}" ${Math.floor(firstSpawn.x)} ${Math.floor(firstSpawn.y)} ${Math.floor(firstSpawn.z)}`);
      }
    } catch { broadcastRoom(roomId, "§cFailed to load map structure."); }
  }

  for (const pInfo of q.players) {
    try {
      pInfo.player.teleport({ x: pInfo.spawn.x, y: pInfo.spawn.y, z: pInfo.spawn.z }, { dimension: world.getDimension("minecraft:overworld") });
      pInfo.player.sendMessage("§aGame started! Good luck!");
    } catch {}
  }
}

system.runInterval(() => {
  if (!getSetting("enable_matchmaking")) return;
  const rooms = getMatchmakingRooms();
  const roomTags = {};
  for (const [id, r] of Object.entries(rooms)) {
    if (r.queueTag) {
      if (!roomTags[r.queueTag]) roomTags[r.queueTag] = [];
      roomTags[r.queueTag].push(id);
    }
  }
  for (const player of world.getPlayers()) {
    let matchedTag = null;
    for (const tag of player.getTags()) {
      if (roomTags[tag]) { matchedTag = tag; break; }
    }
    if (matchedTag) {
      let alreadyQueued = false;
      for (const q of Object.values(matchmakingQueue)) {
        if (q.players.find(p => p.name === player.name)) { alreadyQueued = true; break; }
      }
      if (!alreadyQueued) {
        const ids = roomTags[matchedTag];
        let bestRoom = null, bestId = null, bestCount = -1;
        for (const id of ids) {
          const r = rooms[id];
          const q = matchmakingQueue[id];
          if (q && q.phase === "playing") continue;
          const count = q ? q.players.length : 0;
          if (count >= r.maxPlayers) continue;
          if (count > bestCount) { bestCount = count; bestRoom = r; bestId = id; }
        }
        if (!bestRoom) {
          for (const id of ids) {
            const r = rooms[id];
            const q = matchmakingQueue[id];
            if (q && q.phase === "playing") continue;
            if (!q || q.players.length < r.maxPlayers) { bestRoom = r; bestId = id; break; }
          }
        }
        if (bestRoom && bestId) {
          const room = bestRoom;
          if (!matchmakingQueue[bestId]) {
            matchmakingQueue[bestId] = { players: [], countdownTimer: null, countdownSecs: 0, phase: "waiting", maxPlayers: room.maxPlayers, minPlayers: room.minPlayers };
          }
          const q = matchmakingQueue[bestId];
          const teamCounts = room.spawns.map((_, i) => q.players.filter(p => p.teamIndex === i).length);
          let minCount = Infinity, teamIdx = 0;
          for (let i = 0; i < teamCounts.length; i++) {
            if (teamCounts[i] < room.maxPerTeam && teamCounts[i] < minCount) { minCount = teamCounts[i]; teamIdx = i; }
          }
          if (minCount < Infinity) {
            doJoinTeam(player, bestId, teamIdx);
          }
        }
      }
    } else {
      for (const [roomId, q] of Object.entries(matchmakingQueue)) {
        const idx = q.players.findIndex(p => p.name === player.name);
        if (idx >= 0) {
          const pInfo = q.players[idx];
      if (pInfo.cage) removeCage(pInfo.cage.x, pInfo.cage.y, pInfo.cage.z);
          q.players.splice(idx, 1);
          broadcastRoom(roomId, `§e${player.name} left. (${q.players.length}/${q.maxPlayers})`);
          if (q.players.length === 0) {
            if (q.countdownTimer) system.clearRun(q.countdownTimer);
            delete matchmakingQueue[roomId];
          } else if (q.phase === "countdown" && q.players.length < q.minPlayers) {
            if (q.countdownTimer) system.clearRun(q.countdownTimer);
            q.phase = "waiting";
            broadcastRoom(roomId, "§cNot enough players. Countdown stopped.");
          }
        }
      }
    }
  }
}, 40);

function sendTeamMessage(player, text) {
  const pt = getPlayerTeamMap();
  const teamName = pt[player.name];
  if (!teamName) { player.sendMessage("§cYou are not in a team."); return; }
  const teams = getTeamsData();
  const team = teams[teamName];
  if (!team) { player.sendMessage("§cTeam data corrupted."); return; }
  let sent = 0;
  for (const m of team.members) {
    if (m === player.name) continue;
    const p = world.getPlayers().find(pl => pl.name === m);
    if (p) {
      const json = JSON.stringify({ rawtext: [{ text: `§b[Team] §f<${player.name}> ${text}` }] });
      try { p.runCommand(`tellraw @s ${json}`); sent++; } catch {}
    }
  }
  player.sendMessage(`§aTeam message sent to ${sent} member(s).`);
  const targetIds = team.members.map(m => {
    const p = world.getPlayers().find(pl => pl.name === m);
    return p ? p.id : null;
  }).filter(Boolean);
  const admins = world.getPlayers().filter(p => p.id !== player.id && p.hasTag("admin") && !targetIds.includes(p.id));
  for (const a of admins) {
    const json = JSON.stringify({ rawtext: [{ text: `§8[PM MOD] §b[Team] §7<${player.name}> §f${text}` }] });
    try { a.runCommand(`tellraw @s ${json}`); } catch {}
  }
}

function showPmForm(player) {
  const form = new ModalFormData();
  form.title("§l§dPrivate Message");
  form.toggle("Send to Team (ignores recipients)", false);
  form.textField("Recipients (comma-separated names)", "Steve, Alex");
  form.textField("Message", "");
  form.show(player).then((r) => {
    if (r.canceled) return;
    const [teamChat, namesStr, msg] = r.formValues;
    const text = String(msg).trim();
    if (!text) { player.sendMessage("§cMessage cannot be empty."); return; }
    if (teamChat) { sendTeamMessage(player, text); return; }
    const raw = String(namesStr).trim();
    if (!raw) { player.sendMessage("§cNo recipients specified."); return; }
    const names = raw.split(",").map(n => n.trim()).filter(n => n);
    const targets = [];
    const notFound = [];
    for (const name of names) {
      const p = world.getPlayers().find(pl => pl.name.toLowerCase() === name.toLowerCase());
      if (p) targets.push(p);
      else notFound.push(name);
    }
    if (targets.length === 0) { player.sendMessage("§cNone of the specified players are online."); return; }
    for (const t of targets) {
      const json = JSON.stringify({ rawtext: [{ text: `§7[PM] §f<${player.name}> ${text}` }] });
      try { t.runCommand(`tellraw @s ${json}`); } catch {}
    }
    const targetIds = targets.map(t => t.id);
    const admins = world.getPlayers().filter(p => p.id !== player.id && p.hasTag("admin") && !targetIds.includes(p.id));
    for (const a of admins) {
      const json = JSON.stringify({ rawtext: [{ text: `§8[PM MOD] §7<${player.name}> §f${text}` }] });
      try { a.runCommand(`tellraw @s ${json}`); } catch {}
    }
    let report = `§aPM sent to ${targets.map(t => t.name).join(", ")}`;
    if (notFound.length > 0) report += `§c\nNot found: ${notFound.join(", ")}`;
    if (admins.length > 0) report += `§7\n(moderated)`;
    player.sendMessage(report);
  });
}


