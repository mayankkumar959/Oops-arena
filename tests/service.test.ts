import { describe, expect, it } from "vitest";
import { HOST_IDLE_MS, TURN_TIMEOUT_MS } from "@/lib/game/config";
import {
  createRoom,
  getRoomState,
  joinRoom,
  leaveRoom,
  rematchRoom,
  revealRoomCard,
  startRoom,
  submitRoomAction,
} from "@/lib/server/service";
import { getStore } from "@/lib/server/store";

async function makeRoomWithPlayers(count: number) {
  const host = await createRoom("Host");
  const guests = [];
  for (let index = 1; index < count; index++) {
    guests.push(await joinRoom(host.code, `Guest ${index}`));
  }
  return { host, guests, all: [host, ...guests] };
}

describe("room lifecycle", () => {
  it("returns the authenticated lobby with create and join without another fetch", async () => {
    const host = await createRoom("Fast host");
    expect(host.room.code).toBe(host.code);
    expect(host.room.me.id).toBe(host.playerId);
    expect(host.room.players).toHaveLength(1);
    const guest = await joinRoom(host.code, "Fast guest");
    expect(guest.room.me.id).toBe(guest.playerId);
    expect(guest.room.players).toHaveLength(2);
    expect(JSON.stringify(guest.room)).not.toContain("tokenHash");
    expect(JSON.stringify(guest.room)).not.toContain(host.token);
  });
  it("transfers the host when the lobby host leaves and compacts seats", async () => {
    const { host, guests } = await makeRoomWithPlayers(3);
    const [firstGuest, secondGuest] = guests;

    await leaveRoom(host.code, host.playerId, host.token);

    const view = await getRoomState(
      host.code,
      firstGuest.playerId,
      firstGuest.token,
    );
    expect(view.status).toBe("lobby");
    expect(view.players).toHaveLength(2);
    expect(view.players.map((player) => player.seat)).toEqual([0, 1]);
    expect(view.me.isHost).toBe(true);
    expect(view.players.find((player) => player.id === secondGuest.playerId))
      .toMatchObject({ seat: 1, isHost: false });

    await expect(
      startRoom(host.code, secondGuest.playerId, secondGuest.token),
    ).rejects.toMatchObject({ status: 403 });

    const started = await startRoom(
      host.code,
      firstGuest.playerId,
      firstGuest.token,
    );
    expect(started.status).toBe("playing");
    expect(started.game).not.toBeNull();
    expect(started.players).toHaveLength(2);
  });

  it("removes a mid-match leaver, advances the turn, and transfers host", async () => {
    const { host, guests } = await makeRoomWithPlayers(3);
    const [second, third] = guests;

    await startRoom(host.code, host.playerId, host.token);
    await leaveRoom(host.code, host.playerId, host.token);

    const view = await getRoomState(
      host.code,
      second.playerId,
      second.token,
    );
    expect(view.status).toBe("playing");
    expect(view.players).toHaveLength(2);
    expect(view.me.isHost).toBe(true);
    expect(view.game?.turnPlayerId).toBe(second.playerId);
    expect(view.game?.phase).toBe("awaitingDraw");
    expect(view.game?.winner).toBeNull();

    await leaveRoom(host.code, second.playerId, second.token);

    const finished = await getRoomState(
      host.code,
      third.playerId,
      third.token,
    );
    expect(finished.status).toBe("finished");
    expect(finished.players).toHaveLength(1);
    expect(finished.game?.winner).toMatchObject({
      playerId: third.playerId,
      reason: "abandoned",
    });

    await expect(
      rematchRoom(host.code, third.playerId, third.token),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("lets any room member start a rematch after a finished match", async () => {
    const { host, guests } = await makeRoomWithPlayers(2);
    const guest = guests[0];

    await startRoom(host.code, host.playerId, host.token);

    const store = getStore();
    const room = await store.getRoom(host.code);
    expect(room?.game).not.toBeNull();
    const finished = structuredClone(room!);
    finished.status = "finished";
    finished.winnerId = host.playerId;
    finished.game!.phase = "finished";
    finished.game!.winner = {
      playerId: host.playerId,
      name: "Host",
      color: "coral",
      reason: "home",
    };
    expect(await store.saveRoom(finished, room!.version)).toBe(true);

    const rematch = await rematchRoom(
      host.code,
      guest.playerId,
      guest.token,
    );
    expect(rematch.status).toBe("playing");
    expect(rematch.players).toHaveLength(2);
    expect(rematch.game?.phase).toBe("awaitingDraw");
    expect(rematch.game?.winner).toBeNull();
    expect(rematch.game?.turnPlayerId).toBe(host.playerId);
    expect(rematch.players.map((player) => player.id)).toEqual([
      host.playerId,
      guest.playerId,
    ]);
  });

  it("auto-skips a turn after the AFK deadline", async () => {
    const { host, guests } = await makeRoomWithPlayers(2);
    const guest = guests[0];

    await startRoom(host.code, host.playerId, host.token);

    const store = getStore();
    const room = await store.getRoom(host.code);
    const stale = structuredClone(room!);
    stale.game!.turnStartedAt = Date.now() - TURN_TIMEOUT_MS - 1000;
    expect(await store.saveRoom(stale, room!.version)).toBe(true);

    const view = await getRoomState(host.code, host.playerId, host.token);
    expect(view.game?.turnNumber).toBe(2);
    expect(view.game?.turnPlayerId).toBe(guest.playerId);
    expect(view.game?.phase).toBe("awaitingDraw");
    expect(view.game?.card).toBeNull();
  });

  it("returns the same version that was persisted after a mutation", async () => {
    const { host } = await makeRoomWithPlayers(2);
    const store = getStore();

    const started = await startRoom(host.code, host.playerId, host.token);
    expect((await store.getRoom(host.code))?.version).toBe(started.version);

    const revealed = await revealRoomCard(
      host.code,
      host.playerId,
      host.token,
    );
    expect((await store.getRoom(host.code))?.version).toBe(revealed.version);
  });

  it("rejects reveals and moves after the AFK deadline", async () => {
    const { host, guests } = await makeRoomWithPlayers(2);
    const guest = guests[0];
    await startRoom(host.code, host.playerId, host.token);

    const store = getStore();
    const room = await store.getRoom(host.code);
    const stale = structuredClone(room!);
    stale.game!.phase = "awaitingMove";
    stale.game!.card = { id: "deadline-card", kind: "move", value: 1 };
    stale.game!.phaseStartedAt = Date.now() - TURN_TIMEOUT_MS - 1000;
    stale.game!.turnStartedAt = stale.game!.phaseStartedAt;
    expect(await store.saveRoom(stale, room!.version)).toBe(true);

    await expect(
      submitRoomAction(host.code, host.playerId, host.token, {
        type: "move",
        pawnIndex: 0,
      }),
    ).rejects.toMatchObject({ status: 409, code: "turn_timeout" });

    const moveState = await store.getRoom(host.code);
    const staleDraw = structuredClone(moveState!);
    staleDraw.game!.phase = "awaitingDraw";
    staleDraw.game!.card = null;
    staleDraw.game!.phaseStartedAt = Date.now() - TURN_TIMEOUT_MS - 1000;
    staleDraw.game!.turnStartedAt = staleDraw.game!.phaseStartedAt;
    expect(await store.saveRoom(staleDraw, moveState!.version)).toBe(true);

    await expect(
      revealRoomCard(host.code, host.playerId, host.token),
    ).rejects.toMatchObject({ status: 409, code: "turn_timeout" });

    const view = await getRoomState(host.code, guest.playerId, guest.token);
    expect(view.game?.turnPlayerId).toBe(guest.playerId);
    expect(view.game?.turnNumber).toBe(2);
  });

  it("promotes an online guest when the lobby host goes idle", async () => {
    const { host, guests } = await makeRoomWithPlayers(2);
    const guest = guests[0];

    const store = getStore();
    const room = await store.getRoom(host.code);
    const stale = structuredClone(room!);
    stale.players.find(
      (player) => player.id === host.playerId,
    )!.lastSeenAt = Date.now() - HOST_IDLE_MS - 1000;
    expect(await store.saveRoom(stale, room!.version)).toBe(true);

    const view = await getRoomState(host.code, guest.playerId, guest.token);
    expect(view.me.isHost).toBe(true);
    expect(
      view.players.find((player) => player.id === host.playerId)?.isHost,
    ).toBe(false);
    expect(
      view.players.find((player) => player.id === guest.playerId)?.online,
    ).toBe(true);
  });
});
