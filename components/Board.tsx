"use client";

import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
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

// Four-sided reference board for 2-4 seats; a pentagon for 5, a hexagon for 6.
// Geometry only: engine cell indices and saved matches stay unchanged.
function geometry(game: PublicGame) {
  const sides = game.board.starts.length > 4 && game.board.starts.length <= 5 ? 5 : game.board.starts.length > 5 ? 6 : 4;
  const vertices: Point[] = sides === 4
    ? [{ x: 960, y: 960 }, { x: 40, y: 960 }, { x: 40, y: 40 }, { x: 960, y: 40 }]
    : Array.from({ length: sides }, (_, i) => {
      const start = sides === 5 ? -90 : 30;
      const step = sides === 5 ? 72 : 60;
      const a = (start + i * step) * Math.PI / 180;
      return { x: 500 + Math.cos(a) * 465, y: 500 + Math.sin(a) * 465 };
    });
  const length = game.board.trackLength;
  const edge = Math.hypot(vertices[1].x-vertices[0].x,vertices[1].y-vertices[0].y);
  const cellSize = edge / (length / sides);
  const trackOffset = 5;
  const inset = 0;
  // Three seats still use a square. Keep the first two seats where they are,
  // but place the third gate on the top edge instead of beside its corner.
  // Warp the whole track continuously so arrows, cells and pawns stay aligned.
  const trackPhase = (cell: number) => {
    const shifted = ((cell + trackOffset) % length + length) % length;
    if (game.board.starts.length !== 3) return shifted * sides / length;
    const secondGate = (entryCell(game.board, 1) + trackOffset) % length;
    const thirdGate = (entryCell(game.board, 2) + trackOffset) % length;
    const target = secondGate + length / sides;
    const mapped = shifted <= secondGate ? shifted
      : shifted <= thirdGate
        ? secondGate + (shifted - secondGate) * (target - secondGate) / (thirdGate - secondGate)
        : target + (shifted - thirdGate) * (length - target) / (length - thirdGate);
    return mapped * sides / length;
  };
  const position = (cell: number) => {
    const t = trackPhase(cell);
    const side = Math.floor(t), f = t - side;
    const a = vertices[side], b = vertices[(side + 1) % sides];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    const ux = dx / d, uy = dy / d;
    const along = inset + (d - 2 * inset) * f;
    return { x: a.x + ux * along, y: a.y + uy * along, tx: ux, ty: uy, nx: -uy, ny: ux };
  };
  // Shared miter boundaries tile the corners instead of overlapping rotated squares.
  const edgePoint = (t: number, distance: number): Point => {
    const wrapped=((t%sides)+sides)%sides;
    const side=Math.floor(wrapped), f=wrapped-side;
    const offsetVertex=(index:number)=>{
      const v=vertices[index%sides], r=Math.hypot(v.x-500,v.y-500);
      const extension=distance/Math.cos(Math.PI/sides);
      return {x:v.x+(v.x-500)/r*extension,y:v.y+(v.y-500)/r*extension};
    };
    if(f<1e-9)return offsetVertex(side);
    const a=vertices[side],b=vertices[(side+1)%sides];
    const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
    let nx=-dy/d,ny=dx/d;
    if(nx*(500-a.x)+ny*(500-a.y)>0){nx=-nx;ny=-ny;}
    return {x:a.x+dx*f+nx*distance,y:a.y+dy*f+ny*distance};
  };
  const cellPolygon=(cell:number)=>{
    const t = trackPhase(cell);
    let lo = trackPhase(cell - .5), hi = trackPhase(cell + .5);
    if (lo > t) lo -= sides;
    if (hi < t) hi += sides;
    const cuts=[lo];
    for(let corner=Math.floor(lo)+1;corner<hi;corner++)cuts.push(corner);
    cuts.push(hi);
    const points=[...cuts.map(s=>edgePoint(s,cellSize/2)),...[...cuts].reverse().map(s=>edgePoint(s,-cellSize/2))];
    const p=position(cell);
    return points.map(q=>`${(q.x-p.x)*p.tx+(q.y-p.y)*p.ty},${-(q.x-p.x)*p.ty+(q.y-p.y)*p.tx}`).join(' ');
  };
  const cellWidth = (cell: number) => {
    const span = (trackPhase(cell + .5) - trackPhase(cell - .5) + sides) % sides;
    return edge * span;
  };
  // Choose the inward normal independently of polygon winding.
  const gate = (seat: number) => {
    const p = position(entryCell(game.board, seat));
    const sign = p.nx * (500 - p.x) + p.ny * (500 - p.y) > 0 ? 1 : -1;
    return { ...p, nx: p.nx * sign, ny: p.ny * sign };
  };
  const laneSpacing = sides === 4 ? 50 : 30;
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
  return { sides, vertices, position, gate, location, cellSize, laneSpacing, cellPolygon, cellWidth };
}

export const Board = memo(function Board({ game, players, selectedPawn, selectableOwn, targetKeys, destination, busy, center, onPawnTap, onDestinationTap }: BoardProps) {
  const geo = geometry(game);
  const previous = useRef(game);
  const animationTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [animated, setAnimated] = useState<Record<string, PawnLocation>>({});
  const [effects, setEffects] = useState<Array<{key:string; x:number; y:number; home:boolean}>>([]);
  const [special, setSpecial] = useState<{kind:'bomb'|'swap'; actor:string; rival:string} | null>(null);
  useEffect(()=>()=>{animationTimers.current.forEach(clearTimeout);},[]);
  useEffect(() => {
    const old = previous.current;
    previous.current = game;
    if(old.startedAt !== game.startedAt || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { animationTimers.current.forEach(clearTimeout); setAnimated({}); setEffects([]); setSpecial(null); return; }
    const latest = old.events.at(-1)?.id ?? 0;
    if(!game.events.some(e=>e.id>latest && Date.now()-e.at<3000 && ['move','bomb','swap'].includes(e.type))) return;
    animationTimers.current.forEach(clearTimeout);
    setAnimated({}); setEffects([]); setSpecial(null);
    const timers: ReturnType<typeof setTimeout>[]=[];
    animationTimers.current=timers;
    const action=game.events.findLast(e=>e.id>latest && (e.type==='bomb'||e.type==='swap'));
    if(action && (action.type==='bomb'||action.type==='swap')) {
      const actor=players.find(p=>p.id===action.playerId);
      const rival=players.find(p=>p.id!==action.playerId && old.pawns[p.id]?.some((loc,i)=>JSON.stringify(loc)!==JSON.stringify(game.pawns[p.id]?.[i])));
      setSpecial({kind:action.type,actor:COLORS[actor?.color??'coral'].hex,rival:COLORS[rival?.color??'blue'].hex});
      timers.push(setTimeout(()=>setSpecial(null),1500));
    }
    const frames: Record<string,PawnLocation>={};
    const numberEvent = game.events.findLast(e => e.id > latest && e.type === 'move');
    const movingIndex = numberEvent?.playerId ? old.pawns[numberEvent.playerId]?.findIndex((loc, i) => JSON.stringify(loc) !== JSON.stringify(game.pawns[numberEvent.playerId!]?.[i])) : -1;
    const numberedMove = old.legalMoves.find(move => move.kind === 'number' && move.pawnIndex === movingIndex);
    for(const player of players) for(let i=0;i<3;i++) {
      const from=old.pawns[player.id]?.[i], to=game.pawns[player.id]?.[i];
      if(!from || !to || JSON.stringify(from)===JSON.stringify(to)) continue;
      const key=pawnKey(player.id,i);
      const legal=old.legalMoves.find(m=>m.kind==='number' && m.pawnIndex===i && old.turnPlayerId===player.id);
      const path: PawnLocation[]=legal?.kind==='number' ? [...legal.path,to] : [to];
      frames[key]=from;
      // Keep captured pawns on their squares until the moving pawn reaches them.
      const captured = to.zone === 'reserve' && from.zone === 'track';
      const collisionStep = captured && numberedMove?.kind === 'number'
        ? numberedMove.path.findIndex(loc => loc.zone === 'track' && loc.cell === from.cell) : -1;
      const captureDelay = 70 + Math.max(0, collisionStep) * 110;
      const launch=action ? (to.zone==='reserve'?650:350) : captured ? captureDelay : 70;
      const interval=action ? 650 : 110;
      path.forEach((location,step)=>timers.push(setTimeout(()=>setAnimated(current=>({...current,[key]:location})),launch+step*interval)));
      const duration=launch+path.length*interval;
      timers.push(setTimeout(()=>setAnimated(current=>{const next={...current};delete next[key];return next;}),duration));
      if(to.zone==='home' || (to.zone==='reserve' && from.zone!=='reserve')) {
        const p=geo.location(to.zone==='home'?to:from,player,i);
        const burst={key,x:p.x,y:p.y,home:to.zone==='home'};
        timers.push(setTimeout(()=>setEffects(current=>[...current,burst]),to.zone==='home'?duration:action?650:captureDelay));
      }
    }
    setAnimated(frames);
    timers.push(setTimeout(()=>setEffects([]),2400));
  },[game]);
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
  // Chevron colours follow each side's lane owner, like the reference board.
  const sideOf = (cell: number) =>
    Math.floor(((((cell + 3) % game.board.trackLength) + game.board.trackLength) % game.board.trackLength) * geo.sides / game.board.trackLength) % geo.sides;
  const sideColor = Array.from({ length: geo.sides }, () => "#c4b8a8");
  for (const player of players) {
    sideColor[sideOf(game.board.starts[player.seat])] = COLORS[player.color].hex;
  }
  return (
    <div className={`board board--${geo.sides}${special?(special.kind==='swap'?' is-swapping':' is-bombing'):''}`} style={{ "--active-color": active.hex } as CSSProperties} role="group" aria-label="Oops game board">
      <svg className="board__svg" viewBox="0 0 1000 1000" aria-hidden="true">
        <defs>
          <radialGradient id="boardGlow" cx="50%" cy="44%" r="78%">
            <stop offset="0%" stopColor="#564366" />
            <stop offset="100%" stopColor="#453151" />
          </radialGradient>
        </defs>
        <rect width="1000" height="1000" fill="#51465c" />
        <g fill="#392b46" opacity=".10" transform="translate(500 500) scale(.35) translate(-500 -500)">
          {Array.from({ length: 8 }, (_, i) => {
            const a = i * Math.PI / 4 + Math.PI / 24;
            const b = a + Math.PI / 12;
            const r = 900;
            const pt = (ang: number) => `${500 + Math.cos(ang) * r},${500 + Math.sin(ang) * r}`;
            return <polygon key={i} points={`500,500 ${pt(a)} ${pt(b)}`} />;
          })}
        </g>
        <polygon points={geo.vertices.map(p => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#fffdf5" strokeWidth={geo.cellSize} strokeLinejoin="miter" />
        {Array.from({ length: game.board.trackLength }, (_, cell) => {
          const p = geo.position(cell), color = cellColors.get(cell);
          const cellWidth = geo.cellWidth(cell);
          const arrowSize = Math.min(geo.cellSize, cellWidth);
          const startPlayer = players.find(player => game.board.starts[player.seat] === cell);
          const entryPlayer = players.find(player => game.board.starts[player.seat] !== undefined && entryCell(game.board, player.seat) === cell);
          const slideStart = players.find(player => slideStartCell(game.board, player.seat) === cell);
          const outward = p.nx * (500 - p.x) + p.ny * (500 - p.y) > 0 ? -1 : 1;
          const chevron = sideColor[sideOf(cell)];
          return <g key={cell} transform={`translate(${p.x} ${p.y}) rotate(${Math.atan2(p.ty, p.tx) * 180 / Math.PI})`}>
            <polygon data-track-cell={cell} points={geo.cellPolygon(cell)} fill="#fffdf5" stroke="#c9b7ac" strokeWidth="3" />
            {color && <rect x={-cellWidth / 2} y={-geo.cellSize * .18} width={cellWidth} height={geo.cellSize * .36} fill={color} opacity=".45" />}
            {startPlayer && <circle r={geo.cellSize * .36} fill={COLORS[startPlayer.color].hex} stroke="#faf2e2" strokeWidth="6" />}
            {/* Direction arrow: chevron pointing forward along the track. */}
            {slideStart && <>
              <rect x={-arrowSize*.46} y={-geo.cellSize*.46} width={arrowSize*.92} height={geo.cellSize*.92} rx="4" fill="#faf2e2" />
              {/* White halo behind the chevron so it pops on the tint band, like the reference art. */}
              <path d="M -.7 -.85 L .15 0 L -.7 .85 L -.1 .85 L .75 0 L -.1 -.85 Z" transform={`scale(${arrowSize*.62} ${geo.cellSize*.62})`} fill="#faf2e2" />
              <path d="M -.7 -.85 L .15 0 L -.7 .85 L -.1 .85 L .75 0 L -.1 -.85 Z" transform={`scale(${arrowSize*.47} ${geo.cellSize*.47})`} fill={COLORS[slideStart.color].hex} />
            </>}
          </g>;
        })}
        {players.map(player => {
          const g = geo.gate(player.seat), color = COLORS[player.color];
          const angle = Math.atan2(g.ny, g.nx) * 180 / Math.PI;
          const home = geo.location({ zone: "home" }, player, 1);
          const reservePoint = (t: number, n: number) => `${g.x + g.tx*t + g.nx*n} ${g.y + g.ty*t + g.ny*n}`;
          return <g key={player.id}>
            <g transform={`translate(${home.x} ${home.y}) rotate(${angle})`}>
              <circle r="60" fill={color.hex} />
              {[0,90,180,270].map(rotation => <path key={rotation} d="M -14 -47 L 14 -47 L 0 -27 Z" transform={`rotate(${rotation})`} fill="#faf2e2" />)}
              <circle r="27" fill="#51465c" />
            </g>
            {Array.from({ length: game.board.laneLength }, (_, step) => {
              const p = geo.location({ zone: "lane", step }, player);
              return <rect key={step} x={-geo.laneSpacing / 2} y="-29" width={geo.laneSpacing} height="58" transform={`translate(${p.x} ${p.y}) rotate(${angle})`} fill={color.hex} stroke="#51465c" strokeWidth="3" />;
            })}
            {/* Gate arrow: white chevron with nested colored chevron pointing into the lane, like the reference board. */}
            {(() => {
              const p0 = geo.location({ zone: "lane", step: 0 }, player);
              const chevron = "M -.62 -.78 L .22 0 L -.62 .78 L 0 .78 L .84 0 L 0 -.78 Z";
              return <g transform={`translate(${p0.x} ${p0.y}) rotate(${angle})`}>
                <path d={chevron} transform={`scale(${geo.laneSpacing * .5})`} fill="#fffdf5" />
                <path d={chevron} transform={`scale(${geo.laneSpacing * .3})`} fill={color.hex} />
              </g>;
            })()}
            <path d={`M ${reservePoint(105,86)} Q ${reservePoint(115,67)} ${reservePoint(125,86)} L ${reservePoint(178,185)} Q ${reservePoint(188,207)} ${reservePoint(165,207)} L ${reservePoint(65,207)} Q ${reservePoint(42,207)} ${reservePoint(52,185)} Z`} fill={color.deep} opacity=".85" />
            {[0,1,2].map(i => { const p=geo.location({zone:"reserve"},player,i);return <circle key={i} cx={p.x} cy={p.y} r="24" fill="#241a2e" opacity=".5"/>;})}
          </g>;
        })}
      </svg>
      {players.flatMap(player => (game.pawns[player.id] ?? []).map((loc, index) => {
        const displayLocation=animated[pawnKey(player.id,index)] ?? loc;
        const p = geo.location(displayLocation, player, index), color = COLORS[player.color];
        const eligible = player.id === game.turnPlayerId && selectableOwn.includes(index);
        const target = targetKeys.includes(pawnKey(player.id, index));
        const selected = player.id === game.turnPlayerId && selectedPawn === index;
        return <button key={`${player.id}-${index}`} type="button" className={`flat-pawn${eligible ? " is-eligible" : ""}${target ? " is-target" : ""}${selected ? " is-selected" : ""}${loc.zone === "home" ? " is-home" : ""}`} style={{left:`${p.x/10}%`,top:`${p.y/10}%`,"--pawn-color":color.hex,"--pawn-deep":color.deep} as CSSProperties} disabled={busy || !(eligible || target)} onClick={()=>onPawnTap(player.id,index)} aria-label={`${player.name}, pawn ${index+1} in ${loc.zone}`} aria-pressed={selected}>
          <span className="flat-pawn__disc"><span /></span>
        </button>;
      }))}
      {point && <button type="button" className="flat-destination" style={{left:`${point.x/10}%`,top:`${point.y/10}%`}} disabled={busy} onClick={onDestinationTap} aria-label={destination?.finishes ? "Move pawn home" : "Move here"}>✓</button>}
      <div className="board__center">{center}</div>
      {special && <div className={`board-special board-special--${special.kind}`} aria-hidden="true">
        <strong>{special.kind==='swap'?'SWAPPING':'Oops!'}</strong>
        <svg viewBox="0 0 300 220">
          {special.kind==='swap'?<>
            <path d="M60 65 Q150 -10 240 65 M220 36 L245 68 L208 70 M240 165 Q150 240 60 165 M80 194 L55 162 L92 160" fill="none" stroke="#fff7dc" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round"/>
            {[special.actor,special.rival].map((color,i)=><g key={i} className={`special-swap-pawn special-swap-pawn--${i}`}><g transform={`translate(${i?210:90} 110)`}><path d="M-10 -7 Q-12 18 -29 37 Q0 50 29 37 Q12 18 10 -7" fill={color} stroke="#302936" strokeWidth="3"/><circle cy="-19" r="20" fill={color} stroke="#302936" strokeWidth="3"/></g></g>)}
          </>:<>
            <path className="special-impact" d="M150 20 L166 61 L205 40 L197 82 L247 91 L210 121 L246 157 L195 157 L187 207 L152 173 L120 205 L112 159 L63 165 L88 125 L51 94 L101 83 L92 38 L133 61 Z" fill="#ffd137"/>
            <g className="special-bomb"><circle cx="120" cy="112" r="46" fill="#393144" stroke="#fff7dc" strokeWidth="4"/><path d="M143 73 Q158 27 180 50" stroke="#393144" strokeWidth="8" fill="none"/><path d="M176 34 L182 49 L198 47 M182 49 L194 63" stroke="#ff6553" strokeWidth="6" fill="none"/><ellipse cx="106" cy="97" rx="12" ry="8" fill="#fff" opacity=".25"/></g>
            <g className="special-victim" transform="translate(211 127)"><path d="M-9 -3 Q-11 20 -27 34 Q0 46 27 34 Q11 20 9 -3" fill={special.rival} stroke="#302936" strokeWidth="3"/><circle cy="-15" r="18" fill={special.rival} stroke="#302936" strokeWidth="3"/></g>
          </>}
        </svg>
      </div>}
      {effects.map(effect=><div key={effect.key} className={`pawn-burst ${effect.home?'pawn-burst--home':'pawn-burst--capture'}`} style={{left:`${effect.x/10}%`,top:`${effect.y/10}%`}} aria-hidden="true">{effect.home?<>{[0,1,2,3,4].map(i=><span key={i} style={{'--star':i} as CSSProperties}>★</span>)}</>:<span>Oops!</span>}</div>)}
    </div>
  );
});
