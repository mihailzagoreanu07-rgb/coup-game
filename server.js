/**
 * Coup LAN (variant enligt dina regler)
 * Node.js + Socket.io
 *
 * FIXADE BUGGAR:
 * 1. Ambassador/Inquisitor selfswap: pending sätts till "waitingForExchange" / "waitingForSelfSwap"
 *    istället för null, så att prompten inte rensas av state-updates.
 * 2. Inquisitor peek: spelaren väljer nu aktivt vilket kort att kolla på (inte slumpmässigt).
 * 3. Inquisitor peek: vilket kort som sågs skickas med i pending-state så det visas vid beslut.
 * 4. applyLoss: advanceTurn() anropas nu korrekt när continueAction = false.
 * 5. exchange2_pick / inquisitor_selfswap_pick: validerar nu att det är spelarens tur.
 * 6. draw(): hanterar tom höge gracefully istället för att krascha.
 */

const path = require("path");
const os = require("os");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

server.listen(PORT, () => {
  console.log(`Coup LAN server running on http://localhost:${PORT}`);
  const ips = getLocalIPs();
  if (ips.length) {
    console.log("LAN addresses (others can open in browser):");
    ips.forEach(ip => console.log(`  http://${ip}:${PORT}`));
  }
});

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const results = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) results.push(net.address);
    }
  }
  return results;
}

/** ---------- GAME CONSTANTS ---------- **/

const CARD_TYPES = [
  "Duke",
  "Countess",
  "Assassin",
  "Captain",
  "Ambassador",
  "Inquisitor",
];

function createDeck(playerCount) {
  // Kortantal anpassas efter antal spelare för att öka bluffvärdet vid färre spelare.
  // 3 spelare:   3x Duke/Countess/Assassin/Captain, 2x Ambassador, 2x Inquisitor  = 16 kort
  // 4 spelare:   4x Duke/Countess/Assassin/Captain, 2x Ambassador, 2x Inquisitor  = 20 kort
  // 5-6 spelare: 5x Duke/Countess/Assassin/Captain, 3x Ambassador, 3x Inquisitor  = 26 kort
  let main, special;
  if (playerCount <= 3) {
    main = 3; special = 2;
  } else if (playerCount === 4) {
    main = 4; special = 2;
  } else {
    main = 5; special = 3;
  }

  const deck = [];
  pushN(deck, "Duke", main);
  pushN(deck, "Countess", main);
  pushN(deck, "Assassin", main);
  pushN(deck, "Captain", main);
  pushN(deck, "Ambassador", special);
  pushN(deck, "Inquisitor", special);
  return shuffle(deck);
}

function pushN(arr, type, n) {
  for (let i = 0; i < n; i++) arr.push({ type });
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// BUGG 6 FIXAD: draw() kraschar inte längre om högen är tom.
// Returnerar så många kort som möjligt och loggar en varning.
function draw(deck, n = 1) {
  const out = [];
  for (let i = 0; i < n; i++) {
    if (!deck.length) {
      console.warn("Varning: Kortleken är tom! Kunde inte dra fler kort.");
      break;
    }
    out.push(deck.shift());
  }
  return out;
}

/** ---------- GAME STATE ---------- **/

const state = {
  phase: "lobby", // lobby | playing | ended
  players: [],
  hostId: null,
  turnIndex: 0,
  deck: [],
  log: [],
  pending: null,
  // pending kinds:
  // "action" | "loss" | "inquisitorPeekChoice" | "inquisitorPeekDecision"
  // "waitingForExchange" | "waitingForSelfSwap"
};

function addLog(msg) {
  state.log.push(msg);
  if (state.log.length > 200) state.log.shift();
}

function getPlayer(pid) {
  return state.players.find(p => p.id === pid);
}

function alivePlayers() {
  return state.players.filter(p => countAlive(p) > 0);
}

function countAlive(p) {
  return p.hand.filter(c => c.alive).length;
}

function nextAliveTurnIndex(fromIndex) {
  if (!state.players.length) return 0;
  let i = fromIndex;
  for (let tries = 0; tries < state.players.length; tries++) {
    i = (i + 1) % state.players.length;
    const p = state.players[i];
    if (p && p.connected && countAlive(p) > 0) return i;
  }
  return fromIndex;
}

function currentPlayer() {
  return state.players[state.turnIndex] || null;
}

function ensureForcedCoup(p) {
  return p.coins >= 10;
}

function publicStateForAll() {
  return {
    phase: state.phase,
    players: state.players.map(p => ({
      id: p.id,
      name: p.name,
      coins: p.coins,
      revealed: p.revealed.slice(),
      aliveCount: countAlive(p),
      connected: p.connected,
      isHost: p.isHost,
    })),
    hostId: state.hostId,
    turnPlayerId: currentPlayer()?.id || null,
    turnPlayerName: currentPlayer()?.name || null,
    pending: pendingSummaryForClients(),
    log: state.log.slice(),
  };
}

function pendingSummaryForClients() {
  if (!state.pending) return null;
  const p = state.pending;
  const base = { kind: p.kind };

  if (p.kind === "action") {
    return {
      ...base,
      actorId: p.actorId,
      actorName: getPlayer(p.actorId)?.name,
      action: p.action,
      targetId: p.targetId || null,
      targetName: p.targetId ? getPlayer(p.targetId)?.name : null,
      guess: p.guess || null,
      note: p.note || null,
      expectedFrom: p.expectedFrom || [],
      canChallenge: p.canChallenge || false,
      canBlock: p.canBlock || false,
      blockOptions: p.blockOptions || [],
      challengableRole: p.challengableRole || null,
      blockClaimRole: p.blockClaimRole || null,
      stage: p.stage || null,
    };
  }

  if (p.kind === "loss") {
    return {
      ...base,
      playerId: p.playerId,
      playerName: getPlayer(p.playerId)?.name,
      reason: p.reason || null,
    };
  }

  // BUGG 2 FIXAD: inquisitorPeekChoice - spelaren väljer vilket kort att kolla på.
  // Skickar antal levande kort hos target så klienten kan visa valmöjligheter.
  if (p.kind === "inquisitorPeekChoice") {
    return {
      ...base,
      inquisitorId: p.inquisitorId,
      inquisitorName: getPlayer(p.inquisitorId)?.name,
      targetId: p.targetId,
      targetName: getPlayer(p.targetId)?.name,
      targetAliveCount: countAlive(getPlayer(p.targetId)),
    };
  }

  // BUGG 3 FIXAD: skickar seenType med i pending så det syns vid beslut.
  if (p.kind === "inquisitorPeekDecision") {
    return {
      ...base,
      inquisitorId: p.inquisitorId,
      inquisitorName: getPlayer(p.inquisitorId)?.name,
      targetId: p.targetId,
      targetName: getPlayer(p.targetId)?.name,
      seenType: p.seenType, // vilket kort som sågs, visas för inquisitorn
    };
  }

  // BUGG 1 FIXAD: waitingForExchange och waitingForSelfSwap är egna pending-kinds
  // så att state-updates inte rensar prompten.
  if (p.kind === "waitingForExchange") {
    return {
      ...base,
      actorId: p.actorId,
    };
  }

  if (p.kind === "waitingForSelfSwap") {
    return {
      ...base,
      actorId: p.actorId,
    };
  }

  return base;
}

function privateStateForPlayer(pid) {
  const p = getPlayer(pid);
  if (!p) return null;
  return {
    you: {
      id: p.id,
      name: p.name,
      coins: p.coins,
      hand: p.hand.map(c => ({ type: c.type, alive: c.alive })),
      revealed: p.revealed.slice(),
      isHost: p.isHost,
    },
  };
}

function emitState() {
  const pub = publicStateForAll();
  for (const p of state.players) {
    if (!p.connected) continue;
    io.to(p.id).emit("state", {
      public: pub,
      private: privateStateForPlayer(p.id),
    });
  }
}

/** ---------- GAME FLOW HELPERS ---------- **/

function resetToLobby() {
  state.phase = "lobby";
  state.turnIndex = 0;
  state.deck = [];
  state.log = [];
  state.pending = null;

  for (const p of state.players) {
    p.coins = 0;
    p.hand = [];
    p.revealed = [];
  }
}

function startGame() {
  if (state.players.length < 3 || state.players.length > 6) {
    throw new Error("Game supports 3-6 players");
  }
  state.phase = "playing";
  state.deck = createDeck(state.players.length);
  state.turnIndex = 0;
  state.pending = null;
  state.log = [];

  for (const p of state.players) {
    p.coins = 2;
    p.revealed = [];
    p.hand = draw(state.deck, 3).map(card => ({
      type: card.type,
      alive: true,
    }));
  }

  addLog("Spelet startade. Alla fick 3 kort och 2 mynt.");
  beginTurn();
}

function beginTurn() {
  if (state.phase !== "playing") return;

  const alive = alivePlayers();
  if (alive.length <= 1) {
    state.phase = "ended";
    const winner = alive[0];
    addLog(winner ? `Vinnare: ${winner.name}` : "Ingen vinnare.");
    state.pending = null;
    emitState();
    return;
  }

  const cp = currentPlayer();
  if (!cp || !cp.connected || countAlive(cp) === 0) {
    state.turnIndex = nextAliveTurnIndex(state.turnIndex);
  }

  const p = currentPlayer();
  if (!p) return;

  if (ensureForcedCoup(p)) {
    addLog(`${p.name} har 10+ mynt och måste göra Stadskupp.`);
  } else {
    addLog(`Det är ${p.name}s tur.`);
  }

  state.pending = null;
  emitState();
}

function announceAction({ actorId, action, targetId = null, guess = null, note = null }) {
  const actor = getPlayer(actorId);
  if (!actor) return;

  state.pending = {
    kind: "action",
    actorId,
    action,
    targetId,
    guess,
    note,
    expectedFrom: [],
    canChallenge: false,
    canBlock: false,
    blockOptions: [],
    challengableRole: null,
    blockClaimRole: null,
    responses: {},
    challengerId: null,
    blockerId: null,
    blockRoleClaim: null,
  };

  deriveActionRules(state.pending);
  emitState();
}

function deriveActionRules(pending) {
  const target = pending.targetId ? getPlayer(pending.targetId) : null;

  const others = state.players
    .filter(pl => pl.id !== pending.actorId && pl.connected && countAlive(pl) > 0)
    .map(pl => pl.id);

  pending.canChallenge = false;
  pending.canBlock = false;
  pending.blockOptions = [];
  pending.challengableRole = null;

  switch (pending.action) {
    case "income":
      pending.expectedFrom = [];
      break;

    case "foreignAid":
      pending.canBlock = true;
      pending.blockOptions = ["Duke"];
      pending.expectedFrom = others;
      break;

    case "tax":
      pending.canChallenge = true;
      pending.challengableRole = "Duke";
      pending.expectedFrom = others;
      break;

    case "steal":
      pending.canChallenge = true;
      pending.challengableRole = "Captain";
      pending.canBlock = true;
      pending.blockOptions = ["Captain", "Inquisitor"];
      pending.expectedFrom = target && countAlive(target) > 0
        ? [target.id].concat(others.filter(x => x !== target.id))
        : others;
      break;

    case "assassinate":
      pending.canChallenge = true;
      pending.challengableRole = "Assassin";
      pending.canBlock = true;
      pending.blockOptions = ["Countess"];
      pending.expectedFrom = target && countAlive(target) > 0
        ? [target.id].concat(others.filter(x => x !== target.id))
        : others;
      break;

    case "exchange2":
      pending.canChallenge = true;
      pending.challengableRole = "Ambassador";
      pending.expectedFrom = others;
      break;

    case "inquisitorPeek":
      pending.canChallenge = true;
      pending.challengableRole = "Inquisitor";
      pending.canBlock = true;
      pending.blockOptions = ["Ambassador"];
      pending.expectedFrom = target && countAlive(target) > 0
        ? [target.id].concat(others.filter(x => x !== target.id))
        : others;
      break;

    case "inquisitorSwapSelf":
      pending.canChallenge = true;
      pending.challengableRole = "Inquisitor";
      pending.expectedFrom = others;
      break;

    case "stadskupp":
      pending.expectedFrom = [];
      break;

    default:
      pending.expectedFrom = others;
  }
}

function handleActionResponse({ fromId, choice, blockRole = null }) {
  const p = state.pending;
  if (!p || p.kind !== "action") return;

  const actor = getPlayer(p.actorId);
  if (!actor) return;

  if (p.challengerId) return;

  p.responses[fromId] = choice;

  if (choice === "challenge" && p.canChallenge) {
    p.challengerId = fromId;
    addLog(`${getPlayer(fromId)?.name} utmanar ${actor.name}s påstående (${p.challengableRole}).`);
    resolveChallengeOnAction();
    return;
  }

  if (choice === "block" && p.canBlock) {
    p.blockerId = fromId;
    p.blockRoleClaim = blockRole || p.blockOptions[0];
    addLog(`${getPlayer(fromId)?.name} blockerar med ${p.blockRoleClaim}.`);
    state.pending = {
      kind: "action",
      actorId: p.actorId,
      action: p.action,
      targetId: p.targetId,
      guess: p.guess,
      note: p.note,
      expectedFrom: [p.actorId],
      canChallenge: true,
      canBlock: false,
      blockOptions: [],
      challengableRole: p.blockRoleClaim,
      blockClaimRole: p.blockRoleClaim,
      responses: {},
      challengerId: null,
      blockerId: p.blockerId,
      blockRoleClaim: p.blockRoleClaim,
      stage: "actorMayChallengeBlock",
    };
    emitState();
    return;
  }

  const expected = new Set(p.expectedFrom || []);
  let allDone = true;
  for (const id of expected) {
    if (!p.responses[id]) allDone = false;
  }
  if (allDone) resolveUncontestedAction();
}

function resolveChallengeOnAction() {
  const p = state.pending;
  if (!p || p.kind !== "action") return;

  const actor = getPlayer(p.actorId);
  const challenger = getPlayer(p.challengerId);
  const role = p.challengableRole;

  if (!actor || !challenger || !role) return;

  const actorHasRole = actor.hand.some(c => c.alive && c.type === role);

  if (actorHasRole) {
    addLog(`${actor.name} hade ${role}. Utmanaren ${challenger.name} måste vända ett kort.`);
    replaceOneClaimedCard(actor, role);
    state.pending = {
      kind: "loss",
      playerId: challenger.id,
      reason: "Du utmanade och hade fel.",
      _afterLoss: { continueAction: true, originalAction: p },
    };
    emitState();
  } else {
    addLog(`${actor.name} hade inte ${role}. ${actor.name} måste vända ett kort. Åtgärden avbryts.`);
    state.pending = {
      kind: "loss",
      playerId: actor.id,
      reason: "Du blev utmanad och hade fel.",
      _afterLoss: { continueAction: false },
    };
    emitState();
  }
}

function replaceOneClaimedCard(player, role) {
  const idx = player.hand.findIndex(c => c.alive && c.type === role);
  if (idx === -1) return;
  const old = player.hand[idx];
  state.deck.push({ type: old.type });
  state.deck = shuffle(state.deck);
  const drawn = draw(state.deck, 1);
  if (drawn.length > 0) {
    player.hand[idx] = { type: drawn[0].type, alive: true };
  }
}

function resolveUncontestedAction() {
  const p = state.pending;
  if (!p || p.kind !== "action") return;

  if (p.stage === "actorMayChallengeBlock") {
    addLog(`${getPlayer(p.actorId)?.name} accepterar blocken. Åtgärden stoppas.`);
    state.pending = null;
    advanceTurn();
    return;
  }

  applyActionEffects(p);
}

function applyActionEffects(p) {
  const actor = getPlayer(p.actorId);
  const target = p.targetId ? getPlayer(p.targetId) : null;
  if (!actor) return;

  switch (p.action) {
    case "income":
      actor.coins += 1;
      addLog(`${actor.name} tar 1 mynt (Inkomst).`);
      state.pending = null;
      advanceTurn();
      break;

    case "foreignAid":
      actor.coins += 2;
      addLog(`${actor.name} tar 2 mynt (Utländskt bistånd).`);
      state.pending = null;
      advanceTurn();
      break;

    case "tax":
      actor.coins += 3;
      addLog(`${actor.name} tar 3 mynt (Duke).`);
      state.pending = null;
      advanceTurn();
      break;

    case "steal": {
      if (!target || countAlive(target) === 0) {
        addLog(`Ogiltigt mål för stöld.`);
        state.pending = null;
        advanceTurn();
        break;
      }
      const stealAmt = Math.min(2, target.coins);
      target.coins -= stealAmt;
      actor.coins += stealAmt;
      addLog(`${actor.name} stjäl ${stealAmt} mynt från ${target.name}.`);
      state.pending = null;
      advanceTurn();
      break;
    }

    case "assassinate": {
      if (!target || countAlive(target) === 0) {
        addLog(`Ogiltigt mål för mordförsök.`);
        state.pending = null;
        advanceTurn();
        break;
      }
      const guessed = p.guess;
      if (!guessed) {
        addLog(`Ingen gissning angiven.`);
        state.pending = null;
        advanceTurn();
        break;
      }

      const has = target.hand.some(c => c.alive && c.type === guessed);
      if (has) {
        addLog(`${actor.name} gissar rätt. ${target.name} förlorar ett ${guessed}.`);
        state.pending = {
          kind: "loss",
          playerId: target.id,
          reason: `Du blev mördad (gissning: ${guessed}). Du måste vända ett ${guessed}.`,
          _forceType: guessed,
          _afterLoss: { continueAction: false },
        };
        emitState();
      } else {
        const aliveCards = target.hand.filter(c => c.alive);
        const aliveCount = aliveCards.length;
        const aliveTypes = aliveCards.map(c => c.type);
        addLog(`${actor.name} gissar fel. ${target.name} visar alla kort och får ${aliveCount} nya.`);
        addLog(`${target.name} hade: ${aliveTypes.join(", ")}.`);

        for (const c of aliveCards) state.deck.push({ type: c.type });
        state.deck = shuffle(state.deck);

        const dead = target.hand.filter(c => !c.alive);
        // FIX: dra samma antal kort som spelaren hade levande, inte alltid 3
        const fresh = draw(state.deck, aliveCount).map(x => ({ type: x.type, alive: true }));
        target.hand = dead.concat(fresh);

        state.pending = null;
        advanceTurn();
      }
      break;
    }

    // BUGG 1 FIXAD: pending sätts till "waitingForExchange" istället för null.
    // Detta gör att renderInteraction() vet att en prompt väntar och inte rensar den.
    case "exchange2": {
      state.pending = {
        kind: "waitingForExchange",
        actorId: actor.id,
      };
      emitState();
      // Skicka prompt till klienten EFTER emitState så pending redan är satt.
      io.to(actor.id).emit("prompt_exchange2", { yourHand: actor.hand });
      break;
    }

    // BUGG 1 + 2 FIXAD: inquisitorPeek sätter pending till "inquisitorPeekChoice"
    // så spelaren aktivt väljer vilket kort att kolla på.
    case "inquisitorPeek": {
      if (!target || countAlive(target) === 0) {
        addLog("Ogiltigt mål för Inquisitor.");
        state.pending = null;
        advanceTurn();
        break;
      }

      const aliveCount = countAlive(target);
      state.pending = {
        kind: "inquisitorPeekChoice",
        inquisitorId: actor.id,
        targetId: target.id,
        targetAliveCount: aliveCount,
      };
      emitState();
      break;
    }

    // BUGG 1 FIXAD: pending sätts till "waitingForSelfSwap" istället för null.
    case "inquisitorSwapSelf": {
      state.pending = {
        kind: "waitingForSelfSwap",
        actorId: actor.id,
      };
      emitState();
      io.to(actor.id).emit("prompt_inquisitor_selfswap", { yourHand: actor.hand });
      break;
    }

    case "stadskupp": {
      if (!target || countAlive(target) === 0) {
        addLog("Ogiltigt mål för Stadskupp.");
        state.pending = null;
        advanceTurn();
        break;
      }
      const guessed = p.guess;
      if (!guessed) {
        addLog("Ingen gissning angiven för Stadskupp.");
        state.pending = null;
        advanceTurn();
        break;
      }
      addLog(`${actor.name} gör Stadskupp mot ${target.name} och namnger ${guessed}.`);
      resolveStadskupp(target, guessed);
      state.pending = null;
      advanceTurn();
      break;
    }

    default:
      addLog(`Okänd action: ${p.action}`);
      state.pending = null;
      advanceTurn();
  }

  emitState();
}

function resolveStadskupp(target, guessedType) {
  const alive = target.hand.filter(c => c.alive);
  const dead = target.hand.filter(c => !c.alive);

  const matchIdx = alive.findIndex(c => c.type === guessedType);

  if (matchIdx !== -1) {
    const killed = alive.splice(matchIdx, 1)[0];
    target.revealed.push({ type: killed.type });

    for (const c of alive) state.deck.push({ type: c.type });
    state.deck = shuffle(state.deck);

    const need = Math.max(0, alive.length);
    const fresh = draw(state.deck, need).map(x => ({ type: x.type, alive: true }));
    target.hand = dead.concat(fresh);
    addLog(`${target.name} hade ${guessedType}. Ett vänds, resten byts ut.`);
  } else {
    for (const c of alive) state.deck.push({ type: c.type });
    state.deck = shuffle(state.deck);

    const fresh = draw(state.deck, alive.length).map(x => ({ type: x.type, alive: true }));
    target.hand = dead.concat(fresh);
    addLog(`${target.name} hade inte ${guessedType}. Alla levande kort byts ut ändå.`);
  }
}

function advanceTurn() {
  state.turnIndex = nextAliveTurnIndex(state.turnIndex);
  beginTurn();
}

/** ---------- LOSS SELECTION ---------- **/

function applyLoss(playerId, chosenIndex) {
  const p = state.pending;
  if (!p || p.kind !== "loss") return;
  if (p.playerId !== playerId) return;

  const player = getPlayer(playerId);
  if (!player) return;

  const forcedType = p._forceType || null;

  if (typeof chosenIndex !== "number" || chosenIndex < 0 || chosenIndex >= player.hand.length) return;
  if (!player.hand[chosenIndex].alive) return;

  if (forcedType && player.hand[chosenIndex].type !== forcedType) {
    const hasForced = player.hand.some(c => c.alive && c.type === forcedType);
    if (hasForced) return;
  }

  const flipped = player.hand[chosenIndex];
  flipped.alive = false;
  player.revealed.push({ type: flipped.type });

  addLog(`${player.name} vänder ett kort (${flipped.type}).`);

  const after = p._afterLoss || null;
  state.pending = null;
  emitState();

  if (after?.continueAction && after.originalAction) {
    applyActionEffects(after.originalAction);
    return;
  }

  // BUGG 4 FIXAD: advanceTurn() anropas nu alltid när continueAction = false
  // och spelet fortfarande är igång. Tidigare saknades detta helt.
  if (state.phase === "playing") {
    advanceTurn();
  }
}

/** ---------- SOCKET EVENTS ---------- **/

io.on("connection", (socket) => {
  socket.on("join", ({ name }) => {
    name = (name || "").trim().slice(0, 20);
    if (!name) name = "Spelare";

    if (state.phase === "playing" || state.phase === "ended") {
      socket.emit("join_error", { message: "Spelet är redan igång eller avslutat. Starta om servern för nytt spel." });
      return;
    }

    if (state.players.length >= 6) {
      socket.emit("join_error", { message: "Lobbyn är full (max 6)." });
      return;
    }

    const player = {
      id: socket.id,
      name,
      coins: 0,
      hand: [],
      revealed: [],
      connected: true,
      isHost: false,
    };

    state.players.push(player);

    if (!state.hostId) {
      state.hostId = socket.id;
      player.isHost = true;
      addLog(`${name} är host.`);
    } else {
      addLog(`${name} anslöt till lobbyn.`);
    }

    emitState();
  });

  socket.on("host_start", () => {
    const p = getPlayer(socket.id);
    if (!p || !p.isHost) return;
    try {
      startGame();
      emitState();
    } catch (e) {
      socket.emit("join_error", { message: e.message });
    }
  });

  socket.on("host_reset", () => {
    const p = getPlayer(socket.id);
    if (!p || !p.isHost) return;
    resetToLobby();
    addLog("Lobby reset.");
    emitState();
  });

  socket.on("action_take", (payload) => {
    if (state.phase !== "playing") return;
    if (state.pending) return;

    const actor = getPlayer(socket.id);
    if (!actor) return;
    if (currentPlayer()?.id !== actor.id) return;
    if (countAlive(actor) === 0) return;

    if (ensureForcedCoup(actor) && payload.action !== "stadskupp") return;

    const action = payload.action;

    if (action === "assassinate") {
      if (actor.coins < 3) return;
      actor.coins -= 3;
      addLog(`${actor.name} betalar 3 mynt för Assassin-försök.`);
    }

    if (action === "stadskupp") {
      if (actor.coins < 7) return;
      actor.coins -= 7;
      addLog(`${actor.name} betalar 7 mynt för Stadskupp.`);
    }

    if (["inquisitorPeek", "steal", "assassinate", "stadskupp"].includes(action)) {
      if (!payload.targetId) return;
      if (payload.targetId === actor.id) return;
      const t = getPlayer(payload.targetId);
      if (!t || countAlive(t) === 0) return;
    }

    if ((action === "assassinate" || action === "stadskupp") && !payload.guess) return;

    announceAction({
      actorId: actor.id,
      action,
      targetId: payload.targetId || null,
      guess: payload.guess || null,
    });

    const pending = state.pending;
    if (pending && pending.kind === "action") {
      if ((pending.expectedFrom || []).length === 0) {
        resolveUncontestedAction();
      }
    }
  });

  socket.on("action_response", ({ choice, blockRole }) => {
    handleActionResponse({ fromId: socket.id, choice, blockRole });
    emitState();
  });

  socket.on("actor_block_decision", ({ decision }) => {
    const p = state.pending;
    if (!p || p.kind !== "action") return;
    if (p.stage !== "actorMayChallengeBlock") return;
    if (socket.id !== p.actorId) return;

    if (decision === "challengeBlock") {
      const actor = getPlayer(p.actorId);
      const blocker = getPlayer(p.blockerId);
      const role = p.challengableRole;

      if (!actor || !blocker || !role) return;

      addLog(`${actor.name} utmanar blocken (${blocker.name} påstår ${role}).`);

      const blockerHasRole = blocker.hand.some(c => c.alive && c.type === role);

      if (blockerHasRole) {
        addLog(`${blocker.name} hade ${role}. ${actor.name} måste vända ett kort. Åtgärden stoppas.`);
        replaceOneClaimedCard(blocker, role);
        state.pending = {
          kind: "loss",
          playerId: actor.id,
          reason: "Du utmanade blocken och hade fel.",
          _afterLoss: { continueAction: false },
        };
        emitState();
      } else {
        addLog(`${blocker.name} hade inte ${role}. ${blocker.name} måste vända ett kort. Åtgärden genomförs.`);
        state.pending = {
          kind: "loss",
          playerId: blocker.id,
          reason: "Du blockerade och blev utmanad, men hade fel.",
          _afterLoss: {
            continueAction: true,
            originalAction: {
              kind: "action",
              actorId: p.actorId,
              action: p.action,
              targetId: p.targetId,
              guess: p.guess,
              challengableRole: null,
              canChallenge: false,
              canBlock: false,
              expectedFrom: [],
            },
          },
        };
        emitState();
      }
    } else {
      resolveUncontestedAction();
      emitState();
    }
  });

  socket.on("loss_pick", ({ index }) => {
    applyLoss(socket.id, index);
    emitState();
  });

  // BUGG 2 FIXAD: spelaren väljer nu vilket kort-index att kolla på.
  // Servern tar emot valet och visar det specifika kortet för inquisitorn.
  socket.on("inquisitor_peek_choice", ({ cardIndex }) => {
    const p = state.pending;
    if (!p || p.kind !== "inquisitorPeekChoice") return;
    if (socket.id !== p.inquisitorId) return;

    const target = getPlayer(p.targetId);
    const inquisitor = getPlayer(p.inquisitorId);
    if (!target || !inquisitor) return;

    const idx = Number(cardIndex);

    // Hämta levande kort och validera att valt index är giltigt
    const aliveCards = target.hand
      .map((c, i) => ({ c, i }))
      .filter(x => x.c.alive);

    const chosen = aliveCards.find(x => x.i === idx);
    if (!chosen) return;

    const seenType = chosen.c.type;

    addLog(`${inquisitor.name} kollar på ett av ${target.name}s kort.`);

    // BUGG 3 FIXAD: seenType sparas i pending så det visas för inquisitorn
    // även när besluts-knapparna renderas.
    state.pending = {
      kind: "inquisitorPeekDecision",
      inquisitorId: p.inquisitorId,
      targetId: p.targetId,
      targetCardIndex: idx,
      seenType: seenType,
    };
    emitState();
  });

  socket.on("inquisitor_decision", ({ decision }) => {
    const p = state.pending;
    if (!p || p.kind !== "inquisitorPeekDecision") return;
    if (socket.id !== p.inquisitorId) return;

    const inquisitor = getPlayer(p.inquisitorId);
    const target = getPlayer(p.targetId);
    if (!inquisitor || !target) return;

    if (decision === "forceSwap") {
      const idx = p.targetCardIndex;
      if (typeof idx !== "number" || idx < 0 || idx >= target.hand.length) return;
      if (!target.hand[idx].alive) return;

      state.deck.push({ type: target.hand[idx].type });
      state.deck = shuffle(state.deck);
      const drawn = draw(state.deck, 1);
      if (drawn.length > 0) {
        target.hand[idx] = { type: drawn[0].type, alive: true };
      }
      addLog(`${inquisitor.name} tvingar ${target.name} att byta det undersökta kortet (Inquisitor).`);
    } else {
      addLog(`${inquisitor.name} låter ${target.name} behålla kortet (Inquisitor).`);
    }

    state.pending = null;
    advanceTurn();
    emitState();
  });

  // BUGG 1 + 5 FIXAD: kontrollerar att pending är "waitingForExchange"
  // och att det faktiskt är spelarens tur.
  socket.on("exchange2_pick", ({ indices }) => {
    if (state.phase !== "playing") return;

    const p = state.pending;
    if (!p || p.kind !== "waitingForExchange") return;

    const actor = getPlayer(socket.id);
    if (!actor) return;

    // BUGG 5 FIXAD: validerar att det är spelarens tur
    if (p.actorId !== actor.id) return;

    let idxs = Array.isArray(indices) ? indices.slice(0, 2) : [];
    idxs = idxs
      .map(x => Number(x))
      .filter(x => Number.isInteger(x) && x >= 0 && x < actor.hand.length)
      .filter((x, i, a) => a.indexOf(x) === i)
      .filter(x => actor.hand[x].alive);

    if (idxs.length === 0) {
      addLog(`${actor.name} valde inga kort att byta (Ambassador).`);
      state.pending = null;
      advanceTurn();
      emitState();
      return;
    }

    for (const idx of idxs) {
      const old = actor.hand[idx];
      state.deck.push({ type: old.type });
      state.deck = shuffle(state.deck);
      const drawn = draw(state.deck, 1);
      if (drawn.length > 0) {
        actor.hand[idx] = { type: drawn[0].type, alive: true };
      }
    }

    addLog(`${actor.name} byter ut ${idxs.length} kort (Ambassador).`);
    state.pending = null;
    advanceTurn();
    emitState();
  });

  // BUGG 1 + 5 FIXAD: kontrollerar att pending är "waitingForSelfSwap"
  // och att det faktiskt är spelarens tur.
  socket.on("inquisitor_selfswap_pick", ({ index }) => {
    if (state.phase !== "playing") return;

    const p = state.pending;
    if (!p || p.kind !== "waitingForSelfSwap") return;

    const actor = getPlayer(socket.id);
    if (!actor) return;

    // BUGG 5 FIXAD: validerar att det är spelarens tur
    if (p.actorId !== actor.id) return;

    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= actor.hand.length) return;
    if (!actor.hand[idx].alive) return;

    const old = actor.hand[idx];
    state.deck.push({ type: old.type });
    state.deck = shuffle(state.deck);
    const drawn = draw(state.deck, 1);
    if (drawn.length > 0) {
      actor.hand[idx] = { type: drawn[0].type, alive: true };
    }

    addLog(`${actor.name} byter ut ett eget kort (Inquisitor).`);
    state.pending = null;
    advanceTurn();
    emitState();
  });

  socket.on("disconnect", () => {
    const p = getPlayer(socket.id);
    if (p) {
      p.connected = false;
      addLog(`${p.name} kopplade ner.`);

      if (state.hostId === p.id) {
        const newHost = state.players.find(x => x.connected);
        state.hostId = newHost ? newHost.id : null;
        for (const pl of state.players) pl.isHost = (pl.id === state.hostId);
        if (newHost) addLog(`${newHost.name} är ny host.`);
      }

      emitState();
    }
  });
});
