import { cardLabel, cardTitle } from "@/lib/game/config";
import type { Card } from "@/lib/game/types";
import { BombIcon, SparkIcon, SwapIcon } from "./icons";

interface CardFaceProps {
  card: Card;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function CardFace({ card, size = "md", className = "" }: CardFaceProps) {
  const tone =
    card.kind === "move"
      ? card.value < 0
        ? "back"
        : "move"
      : card.kind;
  const short =
    card.kind === "move" ? cardLabel(card) : card.kind === "bomb" ? "B" : "S";

  return (
    <div
      className={`card-face card-face--${tone} card-face--${size} ${className}`}
      aria-label={cardTitle(card)}
    >
      <span className="card-face__corner card-face__corner--tl">{short}</span>
      <span className="card-face__corner card-face__corner--br">{short}</span>
      <div className="card-face__center">
        {card.kind === "move" ? (
          <>
            <span className="card-face__number">
              {card.value > 0 ? `+${card.value}` : card.value}
            </span>
            <span className="card-face__tag">
              {card.value > 0 ? "STEPS" : "BACK"}
            </span>
          </>
        ) : card.kind === "bomb" ? (
          <>
            <span className="card-face__icon">
              <BombIcon />
            </span>
            <span className="card-face__tag">BOMB</span>
          </>
        ) : (
          <>
            <span className="card-face__icon">
              <SwapIcon />
            </span>
            <span className="card-face__tag">SWAP</span>
          </>
        )}
      </div>
      <span className="card-face__footer">{cardTitle(card)}</span>
    </div>
  );
}

interface DeckBackProps {
  count?: number;
  size?: "sm" | "md" | "lg";
  label?: string;
}

export function DeckBack({ count, size = "md", label }: DeckBackProps) {
  return (
    <div className={`deck-back deck-back--${size}`}>
      <span className="deck-back__pattern" aria-hidden />
      <span className="deck-back__logo">
        <SparkIcon />
        Oops
      </span>
      {typeof count === "number" && (
        <span className="deck-back__count">{count}</span>
      )}
      {label && <span className="deck-back__label">{label}</span>}
    </div>
  );
}
