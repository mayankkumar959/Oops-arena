/**
 * Visual smoke test. Runs against a production server and writes screenshots
 * to ./screenshots. Usage: node scripts/screenshots.mjs [baseUrl]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = (process.argv[2] || "http://localhost:3001").replace(/\/$/, "");
const CHROME =
  process.env.CHROME_PATH ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.resolve("screenshots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(pathname, { method = "GET", body, session } = {}) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (session) {
    headers["x-player-id"] = session.playerId;
    headers["x-player-token"] = session.token;
  }
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${method} ${pathname} → ${response.status} ${data.error || ""}`);
  }
  return data;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return;
    } catch {
      // wait
    }
    await sleep(1000);
  }
  throw new Error(`Server not ready at ${BASE}`);
}

function chooseMove(room) {
  const moves = room.game.legalMoves;
  if (!moves.length) throw new Error("No legal moves");
  const numberMoves = moves.filter((move) => move.kind === "number");
  const playerPawns = room.game.pawns[room.game.turnPlayerId];
  const reserveCount = playerPawns.filter((pawn) => pawn.zone === "reserve").length;
  if (reserveCount > 0) {
    const release = numberMoves.find(
      (move) =>
        move.path.length === 1 &&
        move.to.zone === "track" &&
        playerPawns[move.pawnIndex].zone === "reserve",
    );
    if (release) return release;
  }
  return (
    numberMoves.find((move) => move.finishes) ||
    numberMoves.find((move) => move.to.zone === "lane") ||
    numberMoves.find((move) => move.slide && !move.slide.blocked) ||
    numberMoves.find((move) => move.captures.length > 0) ||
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

async function getRoom(code, session) {
  return (await api(`/api/rooms/${code}`, { session })).room;
}

async function reveal(code, session) {
  return (await api(`/api/rooms/${code}/reveal`, { method: "POST", session })).room;
}

async function submit(code, session, action) {
  return (
    await api(`/api/rooms/${code}/action`, {
      method: "POST",
      session,
      body: action,
    })
  ).room;
}

async function playTurn(code, sessions, room) {
  if (room.game.phase === "awaitingPass") {
    await sleep(3050);
    return getRoom(code, sessions[0]);
  }
  const turnSession = sessions.find(
    (session) => session.playerId === room.game.turnPlayerId,
  );
  if (!turnSession) throw new Error("No session for turn player");
  if (room.game.phase === "awaitingDraw") {
    return reveal(code, turnSession);
  }
  if (room.game.phase === "awaitingMove") {
    return submit(code, turnSession, actionBody(chooseMove(room)));
  }
  return room;
}

async function advanceForGameplay(code, sessions, hostId) {
  let room = await getRoom(code, sessions[0]);
  for (let step = 0; step < 220; step++) {
    if (room.status === "finished") return room;
    if (room.game.phase === "awaitingPass") {
      room = await playTurn(code, sessions, room);
      continue;
    }
    const isHostDraw =
      room.game.phase === "awaitingDraw" &&
      room.game.turnPlayerId === hostId &&
      room.game.turnNumber >= 12;

    if (isHostDraw) {
      room = await reveal(
        code,
        sessions.find((session) => session.playerId === hostId),
      );
      const hostedPawns = room.game.pawns[hostId];
      const activePawns = hostedPawns.filter((pawn) => pawn.zone !== "reserve")
        .length;
      if (
        room.game.phase === "awaitingMove" &&
        room.game.card?.kind === "move" &&
        room.game.card.value > 0 &&
        activePawns > 0
      ) {
        return room;
      }
      continue;
    }

    room = await playTurn(code, sessions, room);
  }
  throw new Error("Could not reach a scenic game state");
}

async function advanceToFinish(code, sessions) {
  let room = await getRoom(code, sessions[0]);
  for (let step = 0; step < 320; step++) {
    if (room.status === "finished") return room;
    room = await playTurn(code, sessions, room);
  }
  throw new Error("Could not finish match");
}

async function makeContext(browser, { viewport, session, code }) {
  const mobile = viewport.width < 700;
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  if (session && code) {
    const key = `oops.session.${code.toUpperCase()}`;
    await context.addInitScript(
      ({ key, session }) => {
        try {
          localStorage.setItem(key, JSON.stringify(session));
        } catch {
          // ignore
        }
      },
      { key, session },
    );
  }
  return context;
}

async function shoot(page, name) {
  await page.waitForTimeout(450);
  await page.screenshot({
    path: path.join(OUT, name),
    fullPage: false,
    animations: "disabled",
  });
  console.log(`  saved screenshots/${name}`);
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  await waitForServer();
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
  });

  try {
    console.log("Home screenshots");
    {
      const mobile = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
      });
      const page = await mobile.newPage();
      await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
      await page.waitForSelector("text=Get your three pawns");
      await shoot(page, "home-mobile.png");
      await mobile.close();

      const desktop = await makeContext(browser, {
        viewport: { width: 1440, height: 900 },
      });
      const page2 = await desktop.newPage();
      await page2.goto(`${BASE}/`, { waitUntil: "networkidle" });
      await page2.waitForSelector("text=Get your three pawns");
      await shoot(page2, "home-desktop.png");
      await desktop.close();
    }

    console.log("Creating a 3-player room");
    const host = await api("/api/rooms", {
      method: "POST",
      body: { name: "Riya" },
    });
    const code = host.code;
    const bob = await api(`/api/rooms/${code}/join`, {
      method: "POST",
      body: { name: "Arjun" },
    });
    const carol = await api(`/api/rooms/${code}/join`, {
      method: "POST",
      body: { name: "Meera" },
    });
    const sessions = [host, bob, carol];
    console.log(`  room ${code}`);

    console.log("Join screen screenshot");
    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${code}`, { waitUntil: "networkidle" });
      await page.waitForSelector("text=Join room");
      await shoot(page, "join-mobile.png");
      await context.close();
    }

    console.log("Lobby screenshots");
    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
        session: host,
        code,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${code}`, { waitUntil: "networkidle" });
      await page.waitForSelector("text=Room for your friends");
      await shoot(page, "lobby-mobile.png");
      await page.setViewportSize({ width: 1440, height: 900 });
      await shoot(page, "lobby-desktop.png");
      await context.close();
    }

    console.log("Starting match and playing to a scenic state");
    await api(`/api/rooms/${code}/start`, { method: "POST", session: host });
    const scenic = await advanceForGameplay(code, sessions, host.playerId);
    console.log(
      `  turn ${scenic.game.turnNumber}, card ${scenic.game.card?.kind} ${scenic.game.card?.value ?? ""}`,
    );

    console.log("Game screenshots");
    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
        session: host,
        code,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${code}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".board__svg");
      await page.waitForSelector(".action-panel__clock");
      await shoot(page, "game-mobile.png");

      const eligible = page.locator(".flat-pawn.is-eligible").first();
      await eligible.click();
      await page.waitForSelector(".flat-destination");
      await shoot(page, "game-mobile-selected.png");

      await page.setViewportSize({ width: 1440, height: 900 });
      await shoot(page, "game-desktop.png");

      await page.setViewportSize({ width: 844, height: 390 });
      await shoot(page, "game-landscape.png");
      await context.close();
    }

    console.log("Small-phone game screenshot");
    {
      const context = await makeContext(browser, {
        viewport: { width: 320, height: 568 },
        session: host,
        code,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${code}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".board__svg");
      await shoot(page, "game-mobile-small.png");
      await context.close();
    }

    console.log("Checking a full 5-player table");
    const fiveHost = await api("/api/rooms", {
      method: "POST",
      body: { name: "Aarav" },
    });
    const fiveCode = fiveHost.code;
    const fiveSessions = [fiveHost];
    for (const name of ["Bela", "Chirag", "Diya", "Eshan"]) {
      fiveSessions.push(
        await api(`/api/rooms/${fiveCode}/join`, {
          method: "POST",
          body: { name },
        }),
      );
    }
    await api(`/api/rooms/${fiveCode}/start`, {
      method: "POST",
      session: fiveHost,
    });
    const fiveScenic = await advanceForGameplay(
      fiveCode,
      fiveSessions,
      fiveHost.playerId,
    );
    console.log(
      `  room ${fiveCode}, turn ${fiveScenic.game.turnNumber}, card ${fiveScenic.game.card?.kind} ${fiveScenic.game.card?.value ?? ""}`,
    );
    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
        session: fiveHost,
        code: fiveCode,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${fiveCode}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".board__svg");
      await shoot(page, "game-5p-mobile.png");
      await context.close();
    }

    console.log("Checking a full 6-player table");
    const sixHost = await api("/api/rooms", {
      method: "POST",
      body: { name: "Aarav" },
    });
    const sixCode = sixHost.code;
    const sixSessions = [sixHost];
    for (const name of ["Bela", "Chirag", "Diya", "Eshan", "Farah"]) {
      sixSessions.push(
        await api(`/api/rooms/${sixCode}/join`, {
          method: "POST",
          body: { name },
        }),
      );
    }
    await api(`/api/rooms/${sixCode}/start`, {
      method: "POST",
      session: sixHost,
    });
    const sixScenic = await advanceForGameplay(
      sixCode,
      sixSessions,
      sixHost.playerId,
    );
    console.log(
      `  room ${sixCode}, turn ${sixScenic.game.turnNumber}, card ${sixScenic.game.card?.kind} ${sixScenic.game.card?.value ?? ""}`,
    );
    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
        session: sixHost,
        code: sixCode,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${sixCode}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".board__svg");
      await shoot(page, "game-6p-mobile.png");
      await page.setViewportSize({ width: 1440, height: 900 });
      await shoot(page, "game-6p-desktop.png");
      await page.setViewportSize({ width: 844, height: 390 });
      await shoot(page, "game-6p-landscape.png");
      await context.close();
    }

    console.log("Playing a 2-player match to the end");
    const finalHost = await api("/api/rooms", {
      method: "POST",
      body: { name: "Nisha" },
    });
    const finalCode = finalHost.code;
    const finalGuest = await api(`/api/rooms/${finalCode}/join`, {
      method: "POST",
      body: { name: "Dev" },
    });
    const finalSessions = [finalHost, finalGuest];
    await api(`/api/rooms/${finalCode}/start`, {
      method: "POST",
      session: finalHost,
    });
    const finished = await advanceToFinish(finalCode, finalSessions);
    const winner = finished.players.find(
      (player) => player.id === finished.game.winner?.playerId,
    );
    const winnerSession = finalSessions.find(
      (session) => session.playerId === winner?.id,
    );
    console.log(`  ${winner?.name} won room ${finalCode}`);

    {
      const context = await makeContext(browser, {
        viewport: { width: 390, height: 844 },
        session: winnerSession,
        code: finalCode,
      });
      const page = await context.newPage();
      await page.goto(`${BASE}/room/${finalCode}`, {
        waitUntil: "networkidle",
      });
      await page.waitForSelector(".winner-overlay");
      await page.waitForSelector(".winner-card__actions");
      if (!(await page.getByRole("button", { name: "Rematch" }).count())) {
        throw new Error("Winner overlay is missing the rematch action");
      }
      if (!(await page.getByRole("button", { name: "Leave room" }).count())) {
        throw new Error("Winner overlay is missing the leave action");
      }
      await shoot(page, "winner-mobile.png");
      await context.close();
    }

    console.log("Done");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("SCREENSHOTS FAILED", error);
  process.exit(1);
});
