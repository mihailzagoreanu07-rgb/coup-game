/* global io */

const socket = io();

const joinPanel = document.getElementById("joinPanel");
const lobbyPanel = document.getElementById("lobbyPanel");
const gamePanel = document.getElementById("gamePanel");

const nameInput = document.getElementById("nameInput");
const joinBtn = document.getElementById("joinBtn");
const joinError = document.getElementById("joinError");

const lobbyPlayers = document.getElementById("lobbyPlayers");
const startBtn = document.getElementById("startBtn");
const resetBtn = document.getElementById("resetBtn");

const playersBoard = document.getElementById("playersBoard");
const youInfo = document.getElementById("youInfo");
const yourCards = document.getElementById("yourCards");
const actionArea = document.getElementById("actionArea");
const promptArea = document.getElementById("promptArea");
const turnInfo = document.getElementById("turnInfo");
const logEl = document.getElementById("log");

let lastState = null;
let localPromptActive = false;

const CARD_TYPES = ["Duke", "Countess", "Assassin", "Captain", "Ambassador", "Inquisitor"];

// Mappning från kortnamn till bildfil
const CARD_IMAGES = {
  "Duke":        "images/Duke.png",
  "Countess":    "images/Countess.png",
  "Assassin":    "images/Assassin.png",
  "Captain":     "images/Captain.png",
  "Ambassador":  "images/Ambassad\u00f6r.png",
  "Inquisitor":  "images/Inquisitor.png",
};

const CARD_BACK_IMG  = "images/Card.png";
const CARD_DEAD_IMG  = "images/Card dead.png";
const COIN_IMG       = "images/Coin.png";
const PLAYER_ICON    = "images/Player icon.png";
const WINNER_IMG     = "images/Winner.png";

// --- JOIN ---
joinBtn.addEventListener("click", () => {
  joinError.textContent = "";
  socket.emit("join", { name: nameInput.value });
});
nameInput.addEventListener("keydown", e => { if (e.key === "Enter") joinBtn.click(); });
startBtn.addEventListener("click", () => socket.emit("host_start"));
resetBtn.addEventListener("click", () => socket.emit("host_reset"));

socket.on("join_error", ({ message }) => {
  joinError.textContent = message || "Kunde inte gå med.";
});

socket.on("state", (payload) => {
  lastState = payload;
  render(payload);
});

// --- AMBASSADOR EXCHANGE ---
socket.on("prompt_exchange2", ({ yourHand }) => {
  localPromptActive = true;
  const aliveIdxs = yourHand.map((c,i) => ({c,i})).filter(x => x.c.alive).map(x => x.i);

  promptArea.innerHTML = `
    <div><b>Ambassador</b> – välj upp till 2 levande kort att byta ut.</div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;" id="exRow"></div>
    <div class="row">
      <button id="exConfirm" class="primary">Byt valda</button>
      <button id="exSkip">Byt inget</button>
    </div>
  `;

  const exRow = document.getElementById("exRow");
  const checks = [];

  for (const idx of aliveIdxs) {
    const wrap = document.createElement("label");
    wrap.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = String(idx);
    cb.addEventListener("change", () => {
      if (checks.filter(x => x.checked).length > 2) cb.checked = false;
    });
    checks.push(cb);

    const img = document.createElement("img");
    img.src = CARD_IMAGES[yourHand[idx].type] || CARD_BACK_IMG;
    img.style.cssText = "width:70px;height:95px;object-fit:cover;border-radius:8px;border:2px solid #2a3d58;";

    const lbl = document.createElement("span");
    lbl.style.fontSize = "12px";
    lbl.textContent = yourHand[idx].type;

    wrap.appendChild(img);
    wrap.appendChild(lbl);
    wrap.appendChild(cb);
    exRow.appendChild(wrap);
  }

  document.getElementById("exConfirm").onclick = () => {
    socket.emit("exchange2_pick", { indices: checks.filter(x => x.checked).map(x => Number(x.value)) });
    promptArea.innerHTML = "";
    localPromptActive = false;
  };
  document.getElementById("exSkip").onclick = () => {
    socket.emit("exchange2_pick", { indices: [] });
    promptArea.innerHTML = "";
    localPromptActive = false;
  };
});

// --- INQUISITOR SELFSWAP ---
socket.on("prompt_inquisitor_selfswap", ({ yourHand }) => {
  localPromptActive = true;
  const aliveIdxs = yourHand.map((c,i) => ({c,i})).filter(x => x.c.alive).map(x => x.i);

  promptArea.innerHTML = `
    <div><b>Inquisitor</b> – välj ett levande kort att byta ut.</div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;" id="selfRow"></div>
  `;

  const selfRow = document.getElementById("selfRow");
  for (const idx of aliveIdxs) {
    const btn = document.createElement("button");
    btn.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border-radius:10px;";

    const img = document.createElement("img");
    img.src = CARD_IMAGES[yourHand[idx].type] || CARD_BACK_IMG;
    img.style.cssText = "width:70px;height:95px;object-fit:cover;border-radius:6px;";

    const lbl = document.createElement("span");
    lbl.style.fontSize = "12px";
    lbl.textContent = yourHand[idx].type;

    btn.appendChild(img);
    btn.appendChild(lbl);
    btn.onclick = () => {
      socket.emit("inquisitor_selfswap_pick", { index: idx });
      promptArea.innerHTML = "";
      localPromptActive = false;
    };
    selfRow.appendChild(btn);
  }
});

// --- RENDER ---
function render({ public: pub, private: priv }) {
  joinPanel.classList.toggle("hidden", !!priv?.you);
  lobbyPanel.classList.toggle("hidden", pub.phase !== "lobby");
  gamePanel.classList.toggle("hidden", pub.phase === "lobby");

  if (pub.phase === "lobby") renderLobby(pub, priv);
  if (pub.phase === "playing" || pub.phase === "ended") renderGame(pub, priv);
}

function renderLobby(pub, priv) {
  const you = priv?.you || null;
  lobbyPlayers.innerHTML = "";
  for (const p of pub.players) {
    const div = document.createElement("div");
    div.className = "playerRow";
    div.innerHTML = `
      <img class="playerIcon" src="${PLAYER_ICON}" alt="spelare">
      <div class="playerInfo">
        <div class="topline">
          <div><b>${escapeHtml(p.name)}</b> ${p.isHost ? `<span class="badge">(host)</span>` : ""}</div>
          <div class="badge">${p.connected ? "online" : "offline"}</div>
        </div>
      </div>
    `;
    lobbyPlayers.appendChild(div);
  }

  if (you?.isHost) {
    startBtn.classList.remove("hidden");
    resetBtn.classList.remove("hidden");
  } else {
    startBtn.classList.add("hidden");
    resetBtn.classList.add("hidden");
  }
}

function renderGame(pub, priv) {
  const you = priv?.you;

  // Vinnare-overlay
  if (pub.phase === "ended") {
    showWinnerOverlay(pub);
    turnInfo.innerHTML = `<b>Spelet är slut.</b>`;
  } else {
    removeWinnerOverlay();
    turnInfo.innerHTML = pub.turnPlayerId
      ? `Tur: <b>${escapeHtml(pub.turnPlayerName)}</b>`
      : `Väntar...`;
  }

  // Spelar-panelen
  playersBoard.innerHTML = "";
  for (const p of pub.players) {
    const row = document.createElement("div");
    row.className = "playerRow";

    const revealed = (p.revealed || []).map(x => x.type).join(", ") || "Inga";
    const meTag    = (you && p.id === you.id) ? `<span class="badge">(du)</span>` : "";
    const turnTag  = (pub.turnPlayerId === p.id && pub.phase === "playing") ? `<span class="badge">[tur]</span>` : "";
    const deadTag  = p.aliveCount === 0 ? `<span class="badge" style="color:#ff6b6b;">[ute]</span>` : "";

    // Vända kort med bilder
    const revealedHtml = p.revealed && p.revealed.length > 0
      ? p.revealed.map(r => `<img src="${CARD_IMAGES[r.type] || CARD_DEAD_IMG}" title="${escapeHtml(r.type)}" style="width:28px;height:38px;object-fit:cover;border-radius:4px;opacity:0.5;filter:grayscale(80%);border:1px solid #ff6b6b;">`).join("")
      : "<span style='opacity:0.5;font-size:11px;'>inga vända kort</span>";

    row.innerHTML = `
      <img class="playerIcon" src="${PLAYER_ICON}" alt="spelare">
      <div class="playerInfo">
        <div class="topline">
          <div><b>${escapeHtml(p.name)}</b> ${meTag} ${turnTag} ${deadTag}</div>
          <div class="badge">
            <img class="coinIcon" src="${COIN_IMG}" alt="mynt">
            ${p.coins} mynt &nbsp;·&nbsp; ${p.aliveCount} kort kvar
          </div>
        </div>
        <div style="margin-top:6px;display:flex;gap:4px;align-items:center;">${revealedHtml}</div>
      </div>
    `;
    playersBoard.appendChild(row);
  }

  if (!you) return;

  // Myntinfo
  youInfo.innerHTML = `
    <div class="badge">
      <img class="coinIcon" src="${COIN_IMG}" alt="mynt">
      <b>${you.coins}</b> mynt
      ${you.isHost ? " · du är host" : ""}
    </div>
  `;

  // Dina kort med bilder
  yourCards.innerHTML = "";
  you.hand.forEach((c, idx) => {
    const div = document.createElement("div");
    div.className = "cardChip" + (c.alive ? "" : " dead");

    const imgSrc = c.alive
      ? (CARD_IMAGES[c.type] || CARD_BACK_IMG)
      : CARD_DEAD_IMG;

    div.innerHTML = `
      <img class="cardImg" src="${imgSrc}" alt="${escapeHtml(c.type)}">
      <div class="cardLabel">${c.alive ? escapeHtml(c.type) : escapeHtml(c.type)}</div>
      <div class="cardStatus">${c.alive ? "levande" : "vänd"}</div>
    `;
    yourCards.appendChild(div);
  });

  // Logg
  logEl.innerHTML = "";
  (pub.log || []).slice().reverse().forEach(line => {
    const div = document.createElement("div");
    div.className = "logLine";
    div.textContent = line;
    logEl.appendChild(div);
  });

  renderInteraction(pub, priv);
}

function showWinnerOverlay(pub) {
  if (document.getElementById("winnerOverlay")) return;

  const winner = pub.players.find(p => p.aliveCount > 0);
  const overlay = document.createElement("div");
  overlay.id = "winnerOverlay";
  overlay.innerHTML = `
    <img class="winnerBg" src="${WINNER_IMG}" alt="vinnare">
    <div class="winnerText">🏆 ${escapeHtml(winner ? winner.name : "Ingen")} vinner!</div>
    <div class="winnerSub">Alla andra har förlorat sina kort.</div>
    <button id="winnerResetBtn" class="primary">Tillbaka till lobby</button>
  `;
  document.body.appendChild(overlay);
  document.getElementById("winnerResetBtn").onclick = () => {
    socket.emit("host_reset");
    removeWinnerOverlay();
  };
}

function removeWinnerOverlay() {
  const el = document.getElementById("winnerOverlay");
  if (el) el.remove();
}

// --- INTERAKTION ---
function renderInteraction(pub, priv) {
  const you = priv?.you;
  if (!you) return;

  const isYourTurn = pub.turnPlayerId === you.id && pub.phase === "playing";
  const pending = pub.pending;

  actionArea.innerHTML = "";

  if (localPromptActive) return;

  // Väntar på Ambassador-val
  if (pending?.kind === "waitingForExchange" && pending.actorId === you.id) {
    promptArea.innerHTML = `<div class="badge">Väntar på Ambassador-val...</div>`;
    return;
  }

  // Väntar på Inquisitor selfswap-val
  if (pending?.kind === "waitingForSelfSwap" && pending.actorId === you.id) {
    promptArea.innerHTML = `<div class="badge">Väntar på Inquisitor-val...</div>`;
    return;
  }

  // 1) LOSS
  if (pending?.kind === "loss" && pending.playerId === you.id) {
    const aliveCards = you.hand.filter(c => c.alive);
    promptArea.innerHTML = `
      <div><b>Du måste vända ett kort.</b></div>
      <div class="badge" style="margin-bottom:10px;">${escapeHtml(pending.reason || "")}</div>
      <div style="display:flex;gap:12px;flex-wrap:wrap;" id="lossRow"></div>
    `;
    const lossRow = document.getElementById("lossRow");
    you.hand.forEach((c, idx) => {
      if (!c.alive) return;
      const btn = document.createElement("button");
      btn.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border-radius:10px;border-color:#c0392b;";
      btn.innerHTML = `
        <img src="${CARD_IMAGES[c.type] || CARD_BACK_IMG}" style="width:70px;height:95px;object-fit:cover;border-radius:6px;">
        <span style="font-size:12px;">${escapeHtml(c.type)}</span>
      `;
      btn.onclick = () => {
        socket.emit("loss_pick", { index: idx });
        promptArea.innerHTML = "";
      };
      lossRow.appendChild(btn);
    });
    return;
  }

  // 2) Inquisitor PeekChoice — välj vilket kort att kolla på
  if (pending?.kind === "inquisitorPeekChoice" && pending.inquisitorId === you.id) {
    const count = pending.targetAliveCount || 0;
    promptArea.innerHTML = `
      <div><b>Inquisitor</b> – välj vilket av <b>${escapeHtml(pending.targetName)}</b>s kort du vill kolla på.</div>
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;" id="peekChoiceRow"></div>
    `;
    const row = document.getElementById("peekChoiceRow");
    for (let i = 0; i < count; i++) {
      const btn = document.createElement("button");
      btn.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border-radius:10px;";
      btn.innerHTML = `
        <img src="${CARD_BACK_IMG}" style="width:70px;height:95px;object-fit:cover;border-radius:6px;">
        <span style="font-size:12px;">Kort ${i + 1}</span>
      `;
      btn.onclick = () => {
        socket.emit("inquisitor_peek_choice", { cardIndex: i });
        promptArea.innerHTML = "<div class='badge'>Väntar på svar...</div>";
      };
      row.appendChild(btn);
    }
    return;
  }

  // 3) Inquisitor PeekDecision — vilket kort sågs, vad göra?
  if (pending?.kind === "inquisitorPeekDecision" && pending.inquisitorId === you.id) {
    const seenImg = CARD_IMAGES[pending.seenType] || CARD_BACK_IMG;
    promptArea.innerHTML = `
      <div><b>Inquisitor</b> – du kollade på ett av <b>${escapeHtml(pending.targetName)}</b>s kort.</div>
      <div style="display:flex;align-items:center;gap:14px;margin:12px 0;">
        <img src="${seenImg}" style="width:80px;height:109px;object-fit:cover;border-radius:10px;border:2px solid #7eb8f7;box-shadow:0 0 14px rgba(126,184,247,0.4);">
        <div>
          <div style="font-size:18px;font-weight:700;color:#7eb8f7;">${escapeHtml(pending.seenType)}</div>
          <div class="badge" style="margin-top:4px;">Du såg detta kort</div>
        </div>
      </div>
      <div>Vad vill du göra?</div>
      <div class="row">
        <button id="inqKeep">Låt ${escapeHtml(pending.targetName)} behålla</button>
        <button id="inqSwap" class="primary">Tvinga ${escapeHtml(pending.targetName)} att byta</button>
      </div>
    `;
    document.getElementById("inqKeep").onclick = () => {
      socket.emit("inquisitor_decision", { decision: "keep" });
      promptArea.innerHTML = "";
    };
    document.getElementById("inqSwap").onclick = () => {
      socket.emit("inquisitor_decision", { decision: "forceSwap" });
      promptArea.innerHTML = "";
    };
    return;
  }

  // 4) Action-reaktion
  if (pending?.kind === "action") {
    // Actor utmanar block
    if (pending.stage === "actorMayChallengeBlock" && pending.actorId === you.id) {
      promptArea.innerHTML = `
        <div><b>Din åtgärd blev blockerad.</b></div>
        <div class="badge">Blockaren påstår: ${escapeHtml(pending.challengableRole || "")}</div>
        <div class="row">
          <button id="acceptBlock">Acceptera block</button>
          <button id="challengeBlock" class="primary">Utmana block</button>
        </div>
      `;
      document.getElementById("acceptBlock").onclick = () => {
        socket.emit("actor_block_decision", { decision: "acceptBlock" });
        promptArea.innerHTML = "";
      };
      document.getElementById("challengeBlock").onclick = () => {
        socket.emit("actor_block_decision", { decision: "challengeBlock" });
        promptArea.innerHTML = "";
      };
      return;
    }

    // Reagera på annans drag
    const expected = new Set(pending.expectedFrom || []);
    if (expected.has(you.id) && pending.actorId !== you.id) {
      const isTarget = pending.targetId === you.id;
      const canChallenge = !!pending.canChallenge;
      const canBlock = !!pending.canBlock && (
        pending.action === "foreignAid" ||
        (isTarget && ["steal","assassinate","inquisitorPeek"].includes(pending.action))
      );

      promptArea.innerHTML = `
        <div><b>Reagera på drag</b></div>
        <div class="badge">
          ${escapeHtml(pending.actorName || "Någon")} gör <b>${escapeHtml(pending.action)}</b>
          ${pending.targetName ? ` mot <b>${escapeHtml(pending.targetName)}</b>` : ""}
          ${pending.guess ? ` · gissning: <b>${escapeHtml(pending.guess)}</b>` : ""}
        </div>
        <div class="row" id="respRow"></div>
      `;
      const respRow = document.getElementById("respRow");

      respRow.appendChild(mkBtn("Pass", () => {
        socket.emit("action_response", { choice: "pass" });
        promptArea.innerHTML = "";
      }));

      if (canChallenge) {
        respRow.appendChild(mkBtn("Utmana", () => {
          socket.emit("action_response", { choice: "challenge" });
          promptArea.innerHTML = "";
        }, true));
      }

      if (canBlock) {
        const sel = document.createElement("select");
        (pending.blockOptions || []).forEach(r => {
          const opt = document.createElement("option");
          opt.value = r; opt.textContent = r;
          sel.appendChild(opt);
        });
        respRow.appendChild(sel);
        respRow.appendChild(mkBtn("Blocka", () => {
          socket.emit("action_response", { choice: "block", blockRole: sel.value });
          promptArea.innerHTML = "";
        }));
      }
      return;
    }
  }

  // 5) Din tur — action-knappar
  if (!pending && isYourTurn) {
    promptArea.innerHTML = "";
    const forcedCoup = you.coins >= 10;
    if (forcedCoup) {
      const div = document.createElement("div");
      div.className = "badge";
      div.style.marginBottom = "8px";
      div.textContent = "Du har 10+ mynt. Du måste göra Stadskupp.";
      actionArea.appendChild(div);
    }

    addActionBtn("Ta 1 mynt (Inkomst)",                  () => takeAction({ action: "income" }),                        false, forcedCoup);
    addActionBtn("Ta 2 mynt (Utländskt bistånd)",        () => takeAction({ action: "foreignAid" }),                   false, forcedCoup);
    addActionBtn("Duke: Ta 3 mynt",                      () => takeAction({ action: "tax" }),                          true,  forcedCoup);
    addActionBtn("Captain: Stjäl 2 mynt",                () => chooseTargetAndGo("steal", false),                      true,  forcedCoup);
    addActionBtn("Assassin: Mordförsök (3 mynt)",        () => chooseTargetAndGo("assassinate", true),                 true,  forcedCoup, you.coins < 3);
    addActionBtn("Ambassador: Byt ut egna kort",         () => takeAction({ action: "exchange2" }),                    true,  forcedCoup);
    addActionBtn("Inquisitor: Kolla motståndarens kort", () => chooseTargetAndGo("inquisitorPeek", false),             true,  forcedCoup);
    addActionBtn("Inquisitor: Byt ut ett eget kort",     () => takeAction({ action: "inquisitorSwapSelf" }),           true,  forcedCoup);
    addActionBtn("Stadskupp (7 mynt)",                   () => chooseTargetAndGo("stadskupp", true),                   false, false, you.coins < 7);
    return;
  }

  if (!pending && !localPromptActive) {
    promptArea.innerHTML = "";
  }
}

function addActionBtn(label, onClick, isBluffy, forcedCoup, disabled = false) {
  if (forcedCoup && !label.toLowerCase().includes("stadskupp")) return;
  const btn = document.createElement("button");
  btn.textContent = label + (isBluffy ? " (kan utmanas)" : "");
  if (isBluffy) btn.classList.add("primary");
  btn.disabled = !!disabled;
  btn.onclick = onClick;
  actionArea.appendChild(btn);
}

function takeAction(payload) {
  socket.emit("action_take", payload);
}

function chooseTargetAndGo(action, needsGuess) {
  if (!lastState?.public || !lastState?.private?.you) return;
  const pub = lastState.public;
  const you = lastState.private.you;

  const possibleTargets = pub.players
    .filter(p => p.id !== you.id)
    .filter(p => p.aliveCount > 0);

  promptArea.innerHTML = `
    <div><b>${escapeHtml(action)}</b> – välj mål</div>
    <div class="row">
      <select id="targetSel"></select>
      ${needsGuess ? `<select id="guessSel"></select>` : ""}
      <button id="goBtn" class="primary">Kör</button>
      <button id="cancelBtn">Avbryt</button>
    </div>
  `;

  const targetSel = document.getElementById("targetSel");
  possibleTargets.forEach(p => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = `${p.name} (${p.coins} mynt, ${p.aliveCount} kort)`;
    targetSel.appendChild(opt);
  });

  let guessSel = null;
  if (needsGuess) {
    guessSel = document.getElementById("guessSel");
    CARD_TYPES.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t; opt.textContent = t;
      guessSel.appendChild(opt);
    });
  }

  document.getElementById("goBtn").onclick = () => {
    socket.emit("action_take", { action, targetId: targetSel.value, guess: needsGuess ? guessSel.value : null });
    promptArea.innerHTML = "";
  };
  document.getElementById("cancelBtn").onclick = () => { promptArea.innerHTML = ""; };
}

function mkBtn(text, onClick, primary = false) {
  const btn = document.createElement("button");
  btn.textContent = text;
  if (primary) btn.classList.add("primary");
  btn.onclick = onClick;
  return btn;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replaceAll('"',"&quot;").replaceAll("'","&#039;");
}
