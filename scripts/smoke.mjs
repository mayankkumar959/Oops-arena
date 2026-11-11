/**
 * End-to-end smoke test against a running dev/prod server.
 * Usage: node scripts/smoke.mjs [baseUrl]
 */
const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, { method = "GET", body, session } = {}) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (session) {
    headers["x-player-id"] = session.playerId;
    headers["x-player-token"] = session.token;
  }
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`${response.status} ${data.error || "request failed"}`);
    error.status = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return;
    } catch {
      // server not up yet
    }
    await sleep(1000);
  }
  throw new Error(`Server did not start at ${BASE}`);
}

function pickMove(moves) {
  return (
    moves.find((move) => move.kind === "number" && move.finishes) ||
    moves.find((move) => move.kind === "number" && move.captures.length > 0) ||
    moves.find(
      (move) => move.kind === "number" && move.slide && !move.slide.blocked,
    ) ||
    moves.find((move) => move.kind === "number" && move.to.zone === "lane") ||
    moves.find((move) => move.kind === "bomb") ||
    moves.find((move) => move.kind === "swap") ||
    moves[0]
  );
}

function actionBody(move) {
  if (move.kind === "number") {
    return { type: "move", pawnIndex: move.pawnIndex };
  }
  return {
    type: move.kind,
    pawnIndex: move.pawnIndex,
    targetPlayerId: move.target.playerId,
    targetPawnIndex: move.target.pawnIndex,
  };
}

async function main() {
  await waitForServer();
  console.log(`Smoke testing ${BASE}`);

  const host = await api("/api/rooms", {
    method: "POST",
    body: { name: "Alice" },
  });
  const code = host.code;
  console.log(`Room ${code} created by Alice`);

  const bob = await api(`/api/rooms/${code}/join`, {
    method: "POST",
    body: { name: "Bob" },
  });
  const carol = await api(`/api/rooms/${code}/join`, {
    method: "POST",
    body: { name: "Carol" },
  });
  const sessions = [host, bob, carol];

  const peekResponse = await api(`/api/rooms/${code}/peek`);
  if (peekResponse.room.playerCount !== 3) {
    throw new Error("Peek did not report three players");
  }
  if (JSON.stringify(peekResponse).includes("tokenHash")) {
    throw new Error("Public peek leaked a token hash");
  }

  await api(`/api/rooms/${code}/start`, { method: "POST", session: host });
  let room = (await api(`/api/rooms/${code}`, { session: host })).room;
  if (room.status !== "playing") throw new Error("Match did not start");
  if (room.me.name !== "Alice") throw new Error("Viewer identity is wrong");
  if (JSON.stringify(room).includes("tokenHash")) {
    throw new Error("Room view leaked a token hash");
  }
  if (room.game.deck !== undefined || room.game.discard !== undefined) {
    throw new Error("Room view leaked the deck");
  }

  let actions = 0;
  let passes = 0;
  let reveals = 0;
  let lastVersion = room.version;
  let lastWinner = null;

  while (room.status !== "finished" && actions < 500) {
    if (room.game.phase === "awaitingPass") {
      passes += 1;
      await sleep(3100);
      room = (await api(`/api/rooms/${code}`, { session: host })).room;
      continue;
    }

    const turnId = room.game.turnPlayerId;
    const turnSession = sessions.find((session) => session.playerId === turnId);
    if (!turnSession) throw new Error("Turn player is not in the room");

    if (room.game.phase === "awaitingDraw") {
      const response = await api(`/api/rooms/${code}/reveal`, {
        method: "POST",
        session: turnSession,
      });
      room = response.room;
      reveals += 1;
      continue;
    }

    if (room.game.phase !== "awaitingMove") {
      throw new Error(`Unexpected phase ${room.game.phase}`);
    }

    const moves = room.game.legalMoves;
    if (!moves.length) throw new Error("No legal moves during awaitingMove");
    const move = pickMove(moves);
    const response = await api(`/api/rooms/${code}/action`, {
      method: "POST",
      session: turnSession,
      body: actionBody(move),
    });
    room = response.room;
    actions += 1;
    if (room.version <= lastVersion) {
      throw new Error("Version did not advance after an action");
    }
    lastVersion = room.version;

    if (actions % 25 === 0) {
      const homes = room.players.map((player) => `${player.name}:${player.pawnsHome}`).join(" ");
      console.log(`  ${actions} actions, turn ${room.game.turnNumber} — ${homes}`);
    }
    if (room.status === "finished") {
      lastWinner = room.game.winner;
    }
  }

  if (room.status !== "finished") {
    throw new Error(`Match did not finish (${actions} actions, phase ${room.game.phase})`);
  }
  if (!lastWinner) throw new Error("Finished match has no winner");

  const winner = room.players.find((player) => player.id === lastWinner.playerId);
  if (!winner || winner.pawnsHome !== 3) {
    throw new Error("Winner does not have three pawns home");
  }
  const loserHomes = room.players
    .filter((player) => player.id !== winner.id)
    .map((player) => player.pawnsHome);
  if (loserHomes.some((count) => count === 3)) {
    throw new Error("Another player also finished");
  }

  console.log(
    `PASS — ${winner.name} won after ${actions} actions, ${reveals} draws, ${passes} auto-passes, version ${room.version}.`,
  );

  // Rematch is open to any remaining room member and starts a fresh match.
  const rematch = (
    await api(`/api/rooms/${code}/rematch`, {
      method: "POST",
      session: bob,
    })
  ).room;
  if (rematch.status !== "playing") throw new Error("Rematch did not start");
  if (rematch.game.turnNumber !== 1) throw new Error("Rematch turn counter did not reset");
  if (rematch.game.winner !== null) throw new Error("Rematch kept the old winner");
  if (rematch.players.length !== 3) throw new Error("Rematch roster changed");
  if (!(rematch.game.turnDeadline > Date.now())) {
    throw new Error("Rematch has no AFK deadline");
  }
  console.log(`Rematch started by Bob at version ${rematch.version}.`);

  // Host leaves mid-match: next player becomes host and the turn moves on.
  await api(`/api/rooms/${code}/leave`, { method: "POST", session: host });
  const afterHostLeave = (
    await api(`/api/rooms/${code}`, { session: bob })
  ).room;
  if (afterHostLeave.status !== "playing") {
    throw new Error("Match ended too early after the host left");
  }
  if (!afterHostLeave.me.isHost) throw new Error("Host was not transferred");
  if (afterHostLeave.players.length !== 2) {
    throw new Error("Leaver was not removed from the room");
  }
  if (afterHostLeave.game.turnPlayerId !== bob.playerId) {
    throw new Error("Turn did not move to the next remaining player");
  }

  // With one player left, the room finishes and awards the last player.
  await api(`/api/rooms/${code}/leave`, { method: "POST", session: carol });
  const afterCarolLeave = (
    await api(`/api/rooms/${code}`, { session: bob })
  ).room;
  if (afterCarolLeave.status !== "finished") {
    throw new Error("Last-player finish was not recorded");
  }
  if (afterCarolLeave.game.winner?.playerId !== bob.playerId) {
    throw new Error("Last remaining player was not declared winner");
  }
  if (afterCarolLeave.game.winner?.reason !== "abandoned") {
    throw new Error("Abandoned finish reason is missing");
  }
  try {
    await api(`/api/rooms/${code}/rematch`, {
      method: "POST",
      session: bob,
    });
    throw new Error("Rematch should need at least two players");
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  console.log("Leave, host transfer, last-player finish, and rematch guards passed.");

  // Lobby host transfer: the next player can start the match.
  const dana = await api("/api/rooms", {
    method: "POST",
    body: { name: "Dana" },
  });
  const eli = await api(`/api/rooms/${dana.code}/join`, {
    method: "POST",
    body: { name: "Eli" },
  });
  const fay = await api(`/api/rooms/${dana.code}/join`, {
    method: "POST",
    body: { name: "Fay" },
  });
  await api(`/api/rooms/${dana.code}/leave`, {
    method: "POST",
    session: dana,
  });
  const eliView = (
    await api(`/api/rooms/${dana.code}`, { session: eli })
  ).room;
  if (!eliView.me.isHost) {
    throw new Error("Lobby host was not transferred");
  }
  if (eliView.players.length !== 2) {
    throw new Error("Lobby leaver was not removed");
  }
  const eliStart = (
    await api(`/api/rooms/${dana.code}/start`, {
      method: "POST",
      session: eli,
    })
  ).room;
  if (eliStart.status !== "playing" || eliStart.game.turnPlayerId !== eli.playerId) {
    throw new Error("Promoted host could not start the match");
  }
  if (fay.code !== dana.code) throw new Error("Join session code mismatch");
  console.log("Lobby host transfer and start passed.");

  console.log(`Room: ${BASE}/room/${code}`);
  return { code, host };
}

main().catch((error) => {
  console.error("SMOKE FAILED", error);
  process.exit(1);
});
