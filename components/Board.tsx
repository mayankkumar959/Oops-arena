"use client";

import { memo, type CSSProperties, type ReactNode } from "react";
import { COLORS, entryCell, pawnKey, slideStartCell } from "@/lib/game/config";
import type { NumberMove, PawnLocation } from "@/lib/game/types";
import type { PublicGame, PublicPlayer } from "@/lib/game/view";

type Point = { x: number; y: number };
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

// Four-sided reference board for 2-4 seats; a connected hexagon for 5-6.
// Geometry only: engine cell indices and saved matches stay unchanged.
function geometry(game: PublicGame) {
  const sides = game.board.starts.length > 4 ? 6 : 4;
  const vertices: Point[] = sides === 4
    ? [{ x: 960, y: 960 }, { x: 40, y: 960 }, { x: 40, y: 40 }, { x: 960, y: 40 }]
    : Array.from({ length: 6 }, (_, i) => {
      const a = (30 + i * 60) * Math.PI / 180;
      return { x: 500 + Math.cos(a) * 465, y: 500 + Math.sin(a) * 465 };
    });
  const length = game.board.trackLength;
  const cellSize = sides === 4 ? 920 / (length / 4) : 465 / (length / 6);
  const position = (cell: number) => {
    const t = (((cell + 3) % length + length) % length) * sides / length;
    const side = Math.floor(t), f = t - side;
    const a = vertices[side], b = vertices[(side + 1) % sides];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    return { x: a.x + dx * f, y: a.y + dy * f, tx: dx / d, ty: dy / d, nx: -dy / d, ny: dx / d };
  };
  // Choose the inward normal independently of polygon winding.
  const gate = (seat: number) => {
    const p = position(entryCell(game.board, seat));
    const sign = p.nx * (500 - p.x) + p.ny * (500 - p.y) > 0 ? 1 : -1;
    return { ...p, nx: p.nx * sign, ny: p.ny * sign };
  };
  const laneSpacing = sides === 4 ? 50 : 38;
  const location = (loc: PawnLocation, player: PublicPlayer, index = 0): Point => {
    if (loc.zone === "track") return position(loc.cell);
    const g = gate(player.seat);
    if (loc.zone === "reserve") {
      const offsets = [{ t: 115, n: 125 }, { t: 85, n: 170 }, { t: 145, n: 170 }];
      const o = offsets[index];
      return { x: g.x + g.tx * o.t + g.nx * o.n, y: g.y + g.ty * o.t + g.ny * o.n };
    }
    const depth = loc.zone === "lane" ? (loc.step + 1) * laneSpacing : (game.board.laneLength + 1) * laneSpacing;
    const offset = loc.zone === "home" ? (index - 1) * 19 : 0;
    return { x: g.x + g.nx * depth + g.tx * offset, y: g.y + g.ny * depth + g.ty * offset };
  };
  return { sides, vertices, position, gate, location, cellSize, laneSpacing };
}

export const Board = memo(function Board({ game, players, selectedPawn, selectableOwn, targetKeys, destination, busy, center, onPawnTap, onDestinationTap }: BoardProps) {
  const geo = geometry(game);
  const turn = players.find(p => p.seat === game.turnSeat) ?? players[0];
  const active = COLORS[turn?.color ?? "coral"];
  const owner = (seat: number) => players.find(p => p.seat === seat);
  const cellColors = new Map<number, string>();
  // Use original board seats even if someone leaves mid-match.
  for (let seat = 0; seat < game.board.starts.length; seat++) {
    const player = owner(seat);
    if (!player) continue;
    for (let i = 0; i < game.board.slideLength; i++) cellColors.set((slideStartCell(game.board, seat) + i) % game.board.trackLength, COLORS[player.color].hex);
  }
  const point = destination ? geo.location(destination.to, turn) : null;
  return (
    <div className={`board board--${geo.sides}`} style={{ "--active-color": active.hex } as CSSProperties} role="group" aria-label="Oops game board">
      <svg className="board__svg" viewBox="0 0 1000 1000" aria-hidden="true">
        <rect width="1000" height="1000" fill="#50465c" />
        <polygon points={geo.vertices.map(p => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#dcd7d0" strokeWidth={geo.cellSize} strokeLinejoin="miter" />
        {Array.from({ length: game.board.trackLength }, (_, cell) => {
          const p = geo.position(cell), color = cellColors.get(cell);
          const startPlayer = players.find(player => game.board.starts[player.seat] === cell);
          const slideStart = players.find(player => slideStartCell(game.board, player.seat) === cell);
          return <g key={cell} transform={`translate(${p.x} ${p.y}) rotate(${Math.atan2(p.ty, p.tx) * 180 / Math.PI})`}>
            <rect x={-geo.cellSize / 2} y={-geo.cellSize / 2} width={geo.cellSize} height={geo.cellSize} fill="#fffdf5" stroke="#c1b9b0" strokeWidth="3" />
            {color && <rect x={-geo.cellSize / 2} y={-geo.cellSize * .16} width={geo.cellSize} height={geo.cellSize * .32} fill={color} opacity=".5" />}
            {startPlayer && <circle r={geo.cellSize * .29} fill={COLORS[startPlayer.color].hex} />}
            {slideStart && <path d="M -12 -18 L 7 0 L -12 18 M 4 -18 L 23 0 L 4 18" fill="none" stroke={COLORS[slideStart.color].hex} strokeWidth="10" />}
          </g>;
        })}
        {players.map(player => {
          const g = geo.gate(player.seat), color = COLORS[player.color];
          const angle = Math.atan2(g.ny, g.nx) * 180 / Math.PI;
          const home = geo.location({ zone: "home" }, player, 1);
          const reserve = geo.location({ zone: "reserve" }, player, 1);
          return <g key={player.id}>
            <circle cx={home.x} cy={home.y} r="49" fill={color.hex} />
            {Array.from({ length: game.board.laneLength }, (_, step) => {
              const p = geo.location({ zone: "lane", step }, player);
              return <rect key={step} x={-geo.laneSpacing / 2} y="-27" width={geo.laneSpacing} height="54" transform={`translate(${p.x} ${p.y}) rotate(${angle})`} fill={color.hex} stroke="#50465c" strokeWidth="3" />;
            })}
            <path d={`M ${home.x - g.nx * 28 - g.tx * 22} ${home.y - g.ny * 28 - g.ty * 22} L ${home.x + g.nx * 12} ${home.y + g.ny * 12} L ${home.x - g.nx * 28 + g.tx * 22} ${home.y - g.ny * 28 + g.ty * 22}`} fill="#fffdf5" />
            <circle cx={reserve.x + g.tx * 30} cy={reserve.y + g.ty * 30 - g.ny * 15} r="65" fill={color.hex} opacity=".35" />
            {[0,1,2].map(i => { const p=geo.location({zone:"reserve"},player,i);return <circle key={i} cx={p.x} cy={p.y} r="25" fill={color.hex} opacity=".35"/>;})}
          </g>;
        })}
      </svg>
      {players.flatMap(player => (game.pawns[player.id] ?? []).map((loc, index) => {
        const p = geo.location(loc, player, index), color = COLORS[player.color];
        const eligible = player.id === game.turnPlayerId && selectableOwn.includes(index);
        const target = targetKeys.includes(pawnKey(player.id, index));
        const selected = player.id === game.turnPlayerId && selectedPawn === index;
        return <button key={`${player.id}-${index}`} type="button" className={`flat-pawn${eligible ? " is-eligible" : ""}${target ? " is-target" : ""}${selected ? " is-selected" : ""}${loc.zone === "home" ? " is-home" : ""}`} style={{left:`${p.x/10}%`,top:`${p.y/10}%`,"--pawn-color":color.hex,"--pawn-deep":color.deep} as CSSProperties} disabled={busy || !(eligible || target)} onClick={()=>onPawnTap(player.id,index)} aria-label={`${player.name}, pawn ${index+1} in ${loc.zone}`} aria-pressed={selected}>
          <span className="flat-pawn__disc"><span /></span>
        </button>;
      }))}
      {point && <button type="button" className="flat-destination" style={{left:`${point.x/10}%`,top:`${point.y/10}%`}} disabled={busy} onClick={onDestinationTap} aria-label={destination?.finishes ? "Move pawn home" : "Move here"}>✓</button>}
      <div className="board__center">{center}</div>
    </div>
  );
});
