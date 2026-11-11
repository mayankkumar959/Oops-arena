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
        <div className="home__table">
          <span className="home__table-edition">THE OOPS! TABLE <span>No. 01</span></span>
          <svg viewBox="0 0 360 360" className="home__table-board">
            <rect x="12" y="12" width="336" height="336" rx="2" fill="#514b60" stroke="#282e35" strokeWidth="2" />
            {Array.from({length:12},(_,i)=><g key={i} fill="#faf6eb" stroke="#cfc7b9" strokeWidth="1"><rect x={12+i*28} y="12" width="28" height="28"/><rect x={12+i*28} y="320" width="28" height="28"/>{i>0&&i<11?<><rect x="12" y={12+i*28} width="28" height="28"/><rect x="320" y={12+i*28} width="28" height="28"/></>:null}</g>)}
            <path d="M 96 40 V 112 M 320 96 H 248 M 264 320 V 248 M 40 264 H 112" fill="none" stroke="#faf6eb" strokeWidth="23"/>
            <path d="M 96 40 V 112" stroke="#74a5c3" strokeWidth="19"/><path d="M 320 96 H 248" stroke="#83ac84" strokeWidth="19"/><path d="M 264 320 V 248" stroke="#e98973" strokeWidth="19"/><path d="M 40 264 H 112" stroke="#e4bd62" strokeWidth="19"/>
            {[[96,112,"#74a5c3"],[248,96,"#83ac84"],[264,248,"#e98973"],[112,264,"#e4bd62"]].map(([x,y,c],i)=><circle key={i} cx={x} cy={y} r="16" fill={c as string}/>)}
            <circle cx="180" cy="26" r="10" fill="#74a5c3" stroke="#282e35" strokeWidth="2"/><circle cx="334" cy="208" r="10" fill="#83ac84" stroke="#282e35" strokeWidth="2"/><circle cx="125" cy="334" r="10" fill="#e98973" stroke="#282e35" strokeWidth="2"/>
          </svg>
          <span className="home__table-caption">A little luck. A little payback.</span>
        </div>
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
        <span className="home__brand-note">A game for your people.</span>
      </header>

      <section className="home__hero">
        <p className="home__eyebrow">THE TABLE IS OPEN</p>
        <h1>
          Good friends.<br />
          <em>Bad moves.</em>
        </h1>
        <p className="home__lede">
          Race your three pawns home. Send a friend back to the start.
          Try to sound sorry.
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
          <div className="home__form-heading"><span>Take a seat.</span><span>01 / CREATE ROOM</span></div>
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
              {busy ? <Spinner /> : <ArrowRightIcon />}
              {busy ? "Creating room…" : "Create a room"}
            </button>
          </div>
          {error && <p className="inline-error">{error}</p>}
          <p className="home__form-note">
            One invite link. Everyone on their own phone.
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
        <span>2–6 players · No downloads · No sign-up</span>
        <span className="home__foot-dot" />
        <span>Let’s play.</span>
      </footer>
    </main>
  );
}
