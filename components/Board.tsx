"use client";

import type { CSSProperties, ReactNode } from "react";
import {
  COLORS,
  entryCell,
  pawnKey,
  slideStartCell,
} from "@/lib/game/config";
import type { NumberMove, PawnLocation } from "@/lib/game/types";
import type { PublicGame, PublicPlayer } from "@/lib/game/view";

const CX = 500;
const CY = 500;
const RING_RADIUS = 390;
const LANE_OUTER = 345;
const LANE_INNER = 173;
const HOME_RADIUS = 128;
const RESERVE_RADIUS = 452;
const ARROW_RADIUS = 409;

interface Point {
  x: number;
  y: number;
}

function polar(radius: number, angleDegrees: number): Point {
  const radians = (angleDegrees * Math.PI) / 180;
  return {
    x: CX + radius * Math.cos(radians),
    y: CY + radius * Math.sin(radians),
  };
}

function angleFor(index: number, trackLength: number): number {
  return -90 + (index * 360) / trackLength;
}

function tangentFor(angleDegrees: number): Point {
  const radians = (angleDegrees * Math.PI) / 180;
  return { x: -Math.sin(radians), y: Math.cos(radians) };
}

function laneRadius(step: number, laneLength: number): number {
  if (laneLength <= 1) return LANE_OUTER;
  return (
    LANE_OUTER -
    ((LANE_OUTER - LANE_INNER) * step) / (laneLength - 1)
  );
}

function locationPoint(
  location: PawnLocation,
  player: PublicPlayer,
  game: PublicGame,
): Point | null {
  const angle = angleFor(entryCell(game.board, player.seat), game.board.trackLength);
  if (location.zone === "track") {
    return polar(
      RING_RADIUS,
      angleFor(location.cell, game.board.trackLength),
    );
  }
  if (location.zone === "lane") {
    return polar(laneRadius(location.step, game.board.laneLength), angle);
  }
  if (location.zone === "home") {
    return polar(HOME_RADIUS, angle);
  }
  return null;
}

interface BoardProps {
  game: PublicGame;
  players: PublicPlayer[];
  selectedPawn: number | null;
  selectableOwn: number[];
  targetKeys: string[];
  destination: NumberMove | null;
  busy: boolean;
  center: ReactNode;
  onPawnTap: (playerId: string, pawnIndex: number) => void;
  onDestinationTap: () => void;
}

export function Board({
  game,
  players,
  selectedPawn,
  selectableOwn,
  targetKeys,
  destination,
  busy,
  center,
  onPawnTap,
  onDestinationTap,
}: BoardProps) {
  const { board } = game;
  const orderedPlayers = [...players].sort((a, b) => a.seat - b.seat);
  const turnPlayer =
    orderedPlayers.find((player) => player.seat === game.turnSeat) ??
    orderedPlayers[0];
  const activeColor = COLORS[turnPlayer?.color ?? "coral"];

  const startSeatByCell = new Map<number, number>();
  const slideSeatByCell = new Map<number, number>();
  for (const player of orderedPlayers) {
    startSeatByCell.set(board.starts[player.seat], player.seat);
    const start = slideStartCell(board, player.seat);
    for (let offset = 0; offset < board.slideLength; offset++) {
      slideSeatByCell.set(
        (start + offset) % board.trackLength,
        player.seat,
      );
    }
  }

  const doomedKeys = new Set(
    (destination?.captures ?? []).map((capture) =>
      pawnKey(capture.playerId, capture.pawnIndex),
    ),
  );

  const destinationPoint = destination
    ? locationPoint(destination.to, turnPlayer, game)
    : null;

  const boardStyle = {
    "--active-color": activeColor.hex,
    "--active-glow": activeColor.glow,
  } as CSSProperties;

  return (
    <div className="board" style={boardStyle} role="group" aria-label="Oops game board">
      <svg
        className="board__svg"
        viewBox="0 0 1000 1000"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <radialGradient id="board-bg" cx="50%" cy="45%" r="72%">
            <stop offset="0%" stopColor="#2f2749" />
            <stop offset="70%" stopColor="#241e3a" />
            <stop offset="100%" stopColor="#1b162d" />
          </radialGradient>
          <radialGradient id="board-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={activeColor.hex} stopOpacity="0.15" />
            <stop offset="100%" stopColor={activeColor.hex} stopOpacity="0" />
          </radialGradient>
          <filter id="board-shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="12" stdDeviation="18" floodColor="#08050f" floodOpacity="0.45" />
          </filter>
          {Object.values(COLORS).map((color) => (
            <marker
              key={color.id}
              id={`slide-arrow-${color.id}`}
              viewBox="0 0 14 14"
              refX="10"
              refY="7"
              markerWidth="14"
              markerHeight="14"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M0 1 L14 7 L0 13 L3.5 7 Z" fill={color.hex} />
            </marker>
          ))}
        </defs>

        <rect
          x="8"
          y="8"
          width="984"
          height="984"
          rx="62"
          fill="url(#board-bg)"
          stroke="#493d69"
          strokeWidth="2"
        />
        <rect
          x="8"
          y="8"
          width="984"
          height="984"
          rx="62"
          fill="url(#board-glow)"
        />

        <circle
          cx={CX}
          cy={CY}
          r="472"
          fill="none"
          stroke="#77669e"
          strokeOpacity="0.18"
          strokeWidth="1.5"
          strokeDasharray="2 10"
        />
        <circle
          cx={CX}
          cy={CY}
          r="424"
          fill="none"
          stroke={activeColor.hex}
          strokeOpacity="0.2"
          strokeWidth="10"
        />

        {orderedPlayers.map((player) => {
          const color = COLORS[player.color];
          const gateAngle = angleFor(
            entryCell(board, player.seat),
            board.trackLength,
          );
          const from = polar(155, gateAngle);
          const to = polar(374, gateAngle);
          return (
            <line
              key={`spoke-${player.id}`}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={color.hex}
              strokeOpacity="0.07"
              strokeWidth="20"
              strokeLinecap="round"
            />
          );
        })}

        {Array.from({ length: board.trackLength }, (_, cell) => {
          const angle = angleFor(cell, board.trackLength);
          const point = polar(RING_RADIUS, angle);
          const startSeat = startSeatByCell.get(cell);
          const slideSeat = slideSeatByCell.get(cell);
          const startColor =
            startSeat === undefined ? null : COLORS[orderedPlayers[startSeat].color];
          const slideColor =
            slideSeat === undefined ? null : COLORS[orderedPlayers[slideSeat].color];
          const color = startColor ?? slideColor;

          return (
            <g
              key={`cell-${cell}`}
              transform={`translate(${point.x} ${point.y}) rotate(${angle + 90})`}
            >
              <rect
                x="-18"
                y="-13"
                width="36"
                height="26"
                rx="7"
                fill={
                  startColor
                    ? startColor.hex
                    : slideColor
                      ? slideColor.hex
                      : "#352c52"
                }
                fillOpacity={startColor ? 0.28 : slideColor ? 0.17 : 1}
                stroke={color ? color.hex : "#4b3f6b"}
                strokeOpacity={startColor ? 0.95 : slideColor ? 0.62 : 0.9}
                strokeWidth={startColor ? 2.2 : 1.1}
              />
              {startColor && (
                <circle r="3.8" fill={startColor.hex} fillOpacity="0.95" />
              )}
            </g>
          );
        })}

        {orderedPlayers.map((player) => {
          const color = COLORS[player.color];
          const startAngle = angleFor(
            slideStartCell(board, player.seat),
            board.trackLength,
          );
          const endAngle = angleFor(
            entryCell(board, player.seat),
            board.trackLength,
          );
          const from = polar(ARROW_RADIUS, startAngle + 0.4);
          const to = polar(ARROW_RADIUS, endAngle);
          const largeArc = 0;
          return (
            <path
              key={`slide-${player.id}`}
              d={`M ${from.x} ${from.y} A ${ARROW_RADIUS} ${ARROW_RADIUS} 0 ${largeArc} 1 ${to.x} ${to.y}`}
              fill="none"
              stroke={color.hex}
              strokeOpacity="0.55"
              strokeWidth="3.5"
              strokeLinecap="round"
              markerEnd={`url(#slide-arrow-${color.id})`}
            />
          );
        })}

        {orderedPlayers.map((player) => {
          const color = COLORS[player.color];
          const gateAngle = angleFor(
            entryCell(board, player.seat),
            board.trackLength,
          );

          return (
            <g key={`lane-${player.id}`}>
              <line
                x1={polar(RING_RADIUS - 17, gateAngle).x}
                y1={polar(RING_RADIUS - 17, gateAngle).y}
                x2={polar(laneRadius(0, board.laneLength) + 17, gateAngle).x}
                y2={polar(laneRadius(0, board.laneLength) + 17, gateAngle).y}
                stroke={color.hex}
                strokeOpacity="0.6"
                strokeWidth="3"
                strokeLinecap="round"
              />
              {Array.from({ length: board.laneLength }, (_, step) => {
                const point = polar(
                  laneRadius(step, board.laneLength),
                  gateAngle,
                );
                return (
                  <g
                    key={`lane-cell-${player.id}-${step}`}
                    transform={`translate(${point.x} ${point.y}) rotate(${gateAngle + 90})`}
                  >
                    <rect
                      x="-15"
                      y="-16"
                      width="30"
                      height="32"
                      rx="9"
                      fill={color.hex}
                      fillOpacity={0.1 + step * 0.055}
                      stroke={color.hex}
                      strokeOpacity={0.45 + step * 0.06}
                      strokeWidth="1.4"
                    />
                    <circle
                      r="2.6"
                      fill={color.hex}
                      fillOpacity={0.65}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {orderedPlayers.map((player) => {
          const color = COLORS[player.color];
          const startAngle = angleFor(board.starts[player.seat], board.trackLength);
          const center = polar(RESERVE_RADIUS, startAngle);
          const tangent = tangentFor(startAngle);
          const pawns = game.pawns[player.id] ?? [];
          const connectorFrom = polar(RESERVE_RADIUS - 28, startAngle);
          const connectorTo = polar(RING_RADIUS + 18, startAngle);

          return (
            <g key={`reserve-${player.id}`}>
              <line
                x1={connectorFrom.x}
                y1={connectorFrom.y}
                x2={connectorTo.x}
                y2={connectorTo.y}
                stroke={color.hex}
                strokeOpacity="0.28"
                strokeWidth="2"
                strokeDasharray="3 5"
              />
              <g
                transform={`translate(${center.x} ${center.y}) rotate(${startAngle + 90})`}
              >
                <rect
                  x="-50"
                  y="-28"
                  width="100"
                  height="56"
                  rx="18"
                  fill={color.hex}
                  fillOpacity="0.09"
                  stroke={color.hex}
                  strokeOpacity="0.35"
                  strokeWidth="1.5"
                />
              </g>
              {pawns.map((location, index) => {
                const offset = (index - 1) * 29;
                const slot = {
                  x: center.x + tangent.x * offset,
                  y: center.y + tangent.y * offset,
                };
                const isReserve = location.zone === "reserve";
                return (
                  <g key={`reserve-pawn-${player.id}-${index}`}>
                    {isReserve ? (
                      <>
                        <circle
                          cx={slot.x}
                          cy={slot.y}
                          r="10.5"
                          fill={color.hex}
                          stroke={color.deep}
                          strokeWidth="1.6"
                        />
                        <circle
                          cx={slot.x - 3}
                          cy={slot.y - 3}
                          r="2.4"
                          fill="#ffffff"
                          fillOpacity="0.55"
                        />
                      </>
                    ) : (
                      <circle
                        cx={slot.x}
                        cy={slot.y}
                        r="9.5"
                        fill="none"
                        stroke={color.hex}
                        strokeOpacity="0.22"
                        strokeWidth="1.4"
                        strokeDasharray="2 3"
                      />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}

        {orderedPlayers.map((player) => {
          const color = COLORS[player.color];
          const gateAngle = angleFor(
            entryCell(board, player.seat),
            board.trackLength,
          );
          const center = polar(HOME_RADIUS, gateAngle);
          const tangent = tangentFor(gateAngle);
          const pawns = game.pawns[player.id] ?? [];

          return (
            <g key={`home-${player.id}`}>
              <circle
                cx={center.x}
                cy={center.y}
                r="25"
                fill={color.hex}
                fillOpacity="0.13"
                stroke={color.hex}
                strokeOpacity="0.85"
                strokeWidth="2"
              />
              <circle
                cx={center.x}
                cy={center.y}
                r="18"
                fill="none"
                stroke={color.hex}
                strokeOpacity="0.3"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
              {pawns.map((location, index) => {
                const offset = (index - 1) * 14;
                const slot = {
                  x: center.x + tangent.x * offset,
                  y: center.y + tangent.y * offset,
                };
                const isHome = location.zone === "home";
                return (
                  <circle
                    key={`home-pip-${player.id}-${index}`}
                    cx={slot.x}
                    cy={slot.y}
                    r="5"
                    fill={isHome ? color.hex : "none"}
                    stroke={color.hex}
                    strokeOpacity={isHome ? 1 : 0.35}
                    strokeWidth="1.2"
                  />
                );
              })}
            </g>
          );
        })}

        <circle
          cx={CX}
          cy={CY}
          r="94"
          fill="#171226"
          fillOpacity="0.72"
          stroke="#5a4b83"
          strokeOpacity="0.4"
          strokeWidth="1.5"
        />
      </svg>

      {orderedPlayers.map((player) => {
        const color = COLORS[player.color];
        const pawns = game.pawns[player.id] ?? [];
        return pawns.map((location, pawnIndex) => {
          if (location.zone === "reserve" || location.zone === "home") {
            return null;
          }
          const point = locationPoint(location, player, game);
          if (!point) return null;
          const key = pawnKey(player.id, pawnIndex);
          const eligible =
            player.id === game.turnPlayerId &&
            selectableOwn.includes(pawnIndex);
          const targetable = targetKeys.includes(key);
          const selected =
            player.id === game.turnPlayerId && selectedPawn === pawnIndex;
          const doomed = doomedKeys.has(key);
          const interactive = eligible || targetable;

          return (
            <button
              key={`pawn-${key}`}
              type="button"
              className={[
                "board-pawn",
                eligible ? "is-eligible" : "",
                targetable ? "is-target" : "",
                selected ? "is-selected" : "",
                doomed ? "is-doomed" : "",
                interactive ? "is-interactive" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{
                left: `${point.x / 10}%`,
                top: `${point.y / 10}%`,
                "--pawn-color": color.hex,
                "--pawn-deep": color.deep,
                "--pawn-soft": color.soft,
              } as CSSProperties}
              onClick={() => onPawnTap(player.id, pawnIndex)}
              disabled={!interactive || busy}
              aria-label={`${player.name}, pawn ${pawnIndex + 1} on ${location.zone === "track" ? `track ${location.cell}` : `home lane`}`}
              aria-pressed={selected}
            >
              <span className="board-pawn__ring" aria-hidden />
              <span className="board-pawn__body" aria-hidden>
                <span className="board-pawn__shine" />
                <span className="board-pawn__num">{pawnIndex + 1}</span>
              </span>
            </button>
          );
        });
      })}

      {destinationPoint && (
        <button
          type="button"
          className={`board-dest${destination?.captures.length ? " has-capture" : ""}${destination?.finishes ? " is-home" : ""}`}
          style={{
            left: `${destinationPoint.x / 10}%`,
            top: `${destinationPoint.y / 10}%`,
          }}
          onClick={onDestinationTap}
          disabled={busy}
          aria-label={
            destination?.finishes
              ? "Move pawn home"
              : destination?.captures.length
                ? "Move here and capture"
                : "Move here"
          }
        >
          <span className="board-dest__pulse" aria-hidden />
          <span className="board-dest__core" aria-hidden>
            {destination?.finishes
              ? "★"
              : destination?.captures.length
                ? "!"
                : "GO"}
          </span>
        </button>
      )}

      <div className="board__center">{center}</div>
    </div>
  );
}
