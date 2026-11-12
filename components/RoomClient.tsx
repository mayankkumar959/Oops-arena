"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ApiError,
  actionRequest,
  fetchRoomRequest,
  joinRoomRequest,
  leaveRoomRequest,
  peekRoomRequest,
  rematchRequest,
  revealRequest,
  startRoomRequest,
  type ActionPayload,
  type Session,
} from "@/lib/client/api";
import {
  clearSession,
  loadPlayerName,
  loadSession,
  savePlayerName,
  saveSession,
} from "@/lib/client/session";
import type { RoomPeek, RoomView } from "@/lib/game/view";
import { clearRoomSnapshot, loadRoomSnapshot, saveRoomSnapshot } from "@/lib/client/room-cache";
import { connectRoom, type ConnectionInfo } from "@/lib/client/live-room";
import { useVoiceChat } from "@/lib/client/use-voice-chat";
import { NetworkStatus } from "./NetworkStatus";
import { GameScreen } from "./GameScreen";
import { Lobby } from "./Lobby";
import {
  CloseIcon,
  SparkIcon,
  UsersIcon,
} from "./icons";

interface RoomClientProps {
  code: string;
}

export function RoomClient({ code }: RoomClientProps) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [view, setView] = useState<RoomView | null>(null);
  const [peek, setPeek] = useState<RoomPeek | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const actionPending = useRef(false);
  const live = useRef<ReturnType<typeof connectRoom> | null>(null);
  const [connection, setConnection] = useState<ConnectionInfo>({ mode: "connecting", ping: null });
  const voice = useVoiceChat({ code, session: session ?? null });

  useEffect(() => {
    const saved = loadSession(code);
    setSession(saved);
    setView(saved ? loadRoomSnapshot(code, saved.playerId) : null);
    setName(loadPlayerName());
  }, [code]);

  useEffect(() => {
    if (view) saveRoomSnapshot(view);
  }, [view]);

  useEffect(() => {
    if (session !== null) return;
    let cancelled = false;
    setLoading(true);
    setFatalError(null);
    peekRoomRequest(code)
      .then((room) => {
        if (!cancelled) setPeek(room);
      })
      .catch((cause) => {
        if (cancelled) return;
        setFatalError(
          cause instanceof Error ? cause.message : "Could not open this room.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, session]);

  useEffect(() => {
    if (!session) return;
    setLoading(true);
    const channel = connectRoom({
      code,
      session,
      onConnection: setConnection,
      onRoom: room => {
        setView((previous) => {
          if (!previous) return room;
          if (room.version < previous.version) return previous;
          if (previous.version !== room.version) return room;
          const previousPresence = previous.players
            .map((player) => `${player.id}:${player.online}`)
            .join("|");
          const nextPresence = room.players
            .map((player) => `${player.id}:${player.online}`)
            .join("|");
          return previousPresence === nextPresence ? previous : room;
        });
        setStale(false);
        setFatalError(null);
        setLoading(false);
      },
      onError: cause => {
        if (cause instanceof ApiError && cause.status === 401) {
          clearSession(code);
          clearRoomSnapshot(code);
          setSession(null);
          setView(null);
          setPeek(null);
          setNotice("Your session expired. Join again with the invite link.");
          setLoading(false);
          return;
        }
        if (cause instanceof ApiError && cause.status === 404) {
          clearSession(code);
          clearRoomSnapshot(code);
          setSession(null);
          setView(null);
          setPeek(null);
          setFatalError(cause.message);
          setLoading(false);
          return;
        }
        setStale(true);
        setFatalError(cause instanceof Error ? cause.message : "Couldn't reconnect to this room. Please try again.");
        setLoading(false);
      },
    });
    live.current = channel;
    return () => {
      channel.close();
      if (live.current === channel) live.current = null;
    };
  }, [code, session]);

  const handleJoin = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleaned = name.trim();
    if (!cleaned) {
      setNotice("Enter the name your friends will see.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const joined = await joinRoomRequest(code, cleaned);
      saveSession(code, {
        playerId: joined.playerId,
        token: joined.token,
      });
      savePlayerName(cleaned);
      setView(joined.room);
      saveRoomSnapshot(joined.room);
      setSession({ playerId: joined.playerId, token: joined.token });
      setLoading(false);
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : "Could not join this room.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSessionLost = useCallback(() => {
    clearSession(code);
    clearRoomSnapshot(code);
    setSession(null);
    setView(null);
    setPeek(null);
    setNotice("Your session expired. Join again with the invite link.");
    setActionError(null);
    setLoading(false);
  }, [code]);

  const runRoomAction = useCallback(
    async (action: () => Promise<RoomView>) => {
      if (!session || actionPending.current) return;
      actionPending.current = true;
      setBusy(true);
      setActionError(null);
      try {
        const room = await action();
        setView((previous) =>
          !previous || room.version >= previous.version ? room : previous,
        );
        setStale(false);
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          handleSessionLost();
          return;
        }
        setActionError(
          cause instanceof Error ? cause.message : "That action failed.",
        );
        if (cause instanceof ApiError && cause.status === 409) {
          try {
            const room = await fetchRoomRequest(code, session);
            setView((previous) =>
              !previous || room.version >= previous.version ? room : previous,
            );
          } catch {
            setStale(true);
          }
        }
      } finally {
        actionPending.current = false;
        setBusy(false);
      }
    },
    [code, session, handleSessionLost],
  );

  const handleStart = () => {
    if (!session) return;
    void runRoomAction(() => startRoomRequest(code, session));
  };

  const handleReveal = () => {
    if (!session) return;
    void runRoomAction(() => revealRequest(code, session));
  };

  const handleAction = (action: ActionPayload) => {
    if (!session) return;
    void runRoomAction(() => actionRequest(code, session, action));
  };

  const handleRematch = () => {
    if (!session) return;
    void runRoomAction(() => rematchRequest(code, session));
  };

  const leave = useCallback(async () => {
    if (!session) {
      router.push("/");
      return;
    }
    if (
      view?.status === "playing" &&
      !window.confirm(
        "Leave the match? Your pawns will be removed for everyone.",
      )
    ) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await leaveRoomRequest(code, session);
    } catch (cause) {
      if (
        !(cause instanceof ApiError) ||
        (cause.status !== 401 && cause.status !== 404)
      ) {
        setActionError(
          cause instanceof Error ? cause.message : "Could not leave the room.",
        );
        setBusy(false);
        return;
      }
    }
    voice.leave();
    clearSession(code);
    clearRoomSnapshot(code);
    router.push("/");
  }, [code, router, session, view?.status, voice]);

  const exit = () => router.push("/");

  if (session === undefined) {
    return <RoomFrame code={code} />;
  }

  if (session === null) {
    return (
      <div className="join-screen">
        <header className="room-header">
          <button
            type="button"
            className="icon-button"
            onClick={exit}
            aria-label="Back to home"
          >
            <CloseIcon />
          </button>
          <div className="room-brand">
            <span className="room-brand__mark">O</span>
            <span>Oops!</span>
          </div>
          <div className="room-header__right">
            <span className="room-code">{code}</span>
          </div>
        </header>

        <main className="join">
          <div className="join-card">
            <p className="join-card__eyebrow">
              <SparkIcon /> You're invited
            </p>
            <h1>
              Join room <span>{code}</span>
            </h1>

            {fatalError ? (
              <>
                <p className="join-card__copy">{fatalError}</p>
                <button type="button" className="btn btn--primary" onClick={exit}>
                  Back to home
                </button>
              </>
            ) : (
              <>
                <p className="join-card__copy">
                  {peek?.hostName ? `${peek.hostName}'s room · ` : ""}
                  <UsersIcon /> {peek ? `${peek.playerCount} / ${peek.capacity} players` : "Play with your friends"}
                </p>

                {peek && peek.status !== "lobby" ? (
                  <>
                    <div className="join-card__closed">
                      <strong>
                        {peek.status === "finished"
                          ? "This match has finished."
                          : "This match already started."}
                      </strong>
                      <span>
                        You can only join while the room is still in its lobby.
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={exit}
                    >
                      Back to home
                    </button>
                  </>
                ) : peek && peek.playerCount >= peek.capacity ? (
                  <>
                    <div className="join-card__closed">
                      <strong>This room is full.</strong>
                      <span>Ask the host to open a fresh room.</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={exit}
                    >
                      Back to home
                    </button>
                  </>
                ) : (
                  <form className="join-form" onSubmit={handleJoin}>
                    <label htmlFor="join-name">Your name</label>
                    <input
                      id="join-name"
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value);
                        if (notice) setNotice(null);
                      }}
                      placeholder="e.g. Riya"
                      maxLength={16}
                      autoComplete="nickname"
                      autoCapitalize="words"
                      enterKeyHint="go"
                    />
                    <button
                      type="submit"
                      className="btn btn--primary btn--wide"
                      disabled={busy}
                    >
                      <SparkIcon />
                      Join room
                    </button>
                  </form>
                )}
                {notice && <p className="inline-error">{notice}</p>}
              </>
            )}
          </div>

          <div className="join-tips">
            <p>
              <strong>3 pawns. One card per turn.</strong> Land on a rival to
              send them back to reserve. No bonus turns, ever.
            </p>
            <p>This room works best in portrait on your phone.</p>
          </div>
        </main>
      </div>
    );
  }

  if (fatalError && !view) {
    return (
      <div className="join-screen">
        <header className="room-header">
          <button
            type="button"
            className="icon-button"
            onClick={exit}
            aria-label="Back to home"
          >
            <CloseIcon />
          </button>
          <div className="room-brand">
            <span className="room-brand__mark">O</span>
            <span>Oops!</span>
          </div>
          <div className="room-header__right">
            <span className="room-code">{code}</span>
          </div>
        </header>
        <main className="join">
          <div className="join-card">
            <p className="join-card__eyebrow">Room unavailable</p>
            <h1>Can't open this room.</h1>
            <p className="join-card__copy">{fatalError}</p>
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
              Try again
            </button>
            <button type="button" className="btn btn--primary" onClick={exit}>
              Back to home
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (!view) {
    return <RoomFrame code={code} />;
  }

  return (
    <div className={`room-shell${view.status === "lobby" ? "" : " room-shell--game"}`}>
      <NetworkStatus connection={connection} onResume={() => live.current?.resume()} />
      {view.status === "lobby" ? (
        <Lobby
          view={view}
          busy={busy}
          error={actionError}
          stale={stale}
          voice={voice}
          onStart={handleStart}
          onLeave={leave}
        />
      ) : (
        <GameScreen
          view={view}
          busy={busy}
          error={actionError}
          stale={stale}
          voice={voice}
          onReveal={handleReveal}
          onAction={handleAction}
          onRematch={handleRematch}
          onExit={leave}
        />
      )}
    </div>
  );
}

function RoomFrame({ code }: { code: string }) {
  return (
    <main className="splash">
      <div className="splash__logo">O</div>
      <div className="splash__brand">Oops!</div>
      <p>
        Room <strong>{code}</strong>
      </p>
    </main>
  );
}
