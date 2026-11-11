"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createRoomRequest } from "@/lib/client/api";
import {
  loadPlayerName,
  savePlayerName,
  saveSession,
} from "@/lib/client/session";
import { CardFace } from "./CardFace";
import {
  ArrowRightIcon,
  SparkIcon,
  Spinner,
  SwapIcon,
  UsersIcon,
} from "./icons";

export function HomeClient() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(loadPlayerName());
  }, []);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleaned = name.trim();
    if (!cleaned) {
      setError("Give your friends a name to call you.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await createRoomRequest(cleaned);
      saveSession(session.code, {
        playerId: session.playerId,
        token: session.token,
      });
      savePlayerName(cleaned);
      router.push(`/room/${session.code}`);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not create a room. Please try again.",
      );
      setBusy(false);
    }
  };

  return (
    <main className="home">
      <div className="home__glow" aria-hidden />
      <div className="home__cards" aria-hidden>
        <div className="home__card home__card--one">
          <CardFace card={{ id: "demo-7", kind: "move", value: 7 }} size="md" />
        </div>
        <div className="home__card home__card--two">
          <CardFace card={{ id: "demo-bomb", kind: "bomb" }} size="md" />
        </div>
        <div className="home__card home__card--three">
          <CardFace card={{ id: "demo-swap", kind: "swap" }} size="md" />
        </div>
      </div>

      <header className="home__brand">
        <span className="home__mark">O</span>
        <span>Oops!</span>
      </header>

      <section className="home__hero">
        <p className="home__eyebrow">
          <SparkIcon /> The card-powered board game
        </p>
        <h1>
          No dice.
          <br />
          Just <em>Oops!</em>
        </h1>
        <p className="home__lede">
          Draw a card, move a pawn, and send your friends back to the start.
          First to bring all three pawns home wins the whole thing.
        </p>

        <div className="home__stats">
          <span>
            <UsersIcon /> 2–6 players
          </span>
          <span>
            <SwapIcon /> Play in your browser
          </span>
          <span>
            <SparkIcon /> 3 pawns each
          </span>
        </div>

        <form className="home__form" onSubmit={handleSubmit}>
          <label htmlFor="player-name">Your name</label>
          <div className="home__form-row">
            <input
              id="player-name"
              name="name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Riya"
              maxLength={16}
              autoComplete="nickname"
              autoCapitalize="words"
              enterKeyHint="go"
            />
            <button
              type="submit"
              className="btn btn--primary btn--create"
              disabled={busy}
            >
              {busy ? <Spinner /> : <SparkIcon />}
              Create a room
            </button>
          </div>
          {error && <p className="inline-error">{error}</p>}
          <p className="home__form-note">
            You'll get an invite link to share. Friends join straight from
            their phone browser.
          </p>
        </form>

        <div className="home__steps">
          <div>
            <span>1</span>
            <p>Create a room</p>
          </div>
          <ArrowRightIcon />
          <div>
            <span>2</span>
            <p>Share the link</p>
          </div>
          <ArrowRightIcon />
          <div>
            <span>3</span>
            <p>Draw &amp; play</p>
          </div>
        </div>
      </section>

      <footer className="home__foot">
        <span>Made for the group chat.</span>
        <span className="home__foot-dot" />
        <span>Portrait-first · touch-ready</span>
      </footer>
    </main>
  );
}
