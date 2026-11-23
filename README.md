# Oops! - Online Card Board Game

Yeh project reference gameplay video aur user ki confirmed explanation par based hai. UI document ke "UI ki Understanding" section ko follow karta hai. **Coding complete hai:** mobile-first online multiplayer MVP locally chal raha hai, tests/build/smoke/screenshots pass hain, aur LiveKit voice chat integrated hai. Sirf external Neon/Vercel/LiveKit connection aur real-device sign-off baaki hai (neeche status dekhein).

> **Sabse pehle yeh padhein:** "Provisional decisions" section. Wahan jo points listed hain, woh implementation mein sensible defaults ke saath kaam kar rahe hain, lekin user ne explicitly confirm nahi kiye. Inhe final rule maan kar aage nahi badhna.

---

## Voice chat (2026-11-12)

- LiveKit is the voice provider: free LiveKit Cloud tier for managed SFU/TURN, or a self-hosted LiveKit server with the same client. Voice media does not flow through Vercel functions.
- The `Voice` button in the lobby and board opens a compact call panel. Players join explicitly, can mute/unmute, see who is speaking, pick an audio output, tap to resume browser-blocked audio, and leave without leaving the game room.
- On Chromium browsers the panel routes incoming audio to any output the browser exposes (speaker, earpiece, headphones, Bluetooth) and defaults to `Automatic` so connected buds keep working. Safari/iOS does not implement `setSinkId`, so the system chooses the route there; speaker/earpiece switching follows the phone's own audio settings.
- `POST /api/rooms/[code]/voice` authenticates the existing room session and returns a short-lived, room-scoped LiveKit token. The API secret never reaches the browser, and the token route returns `503 voice_unavailable` when voice env vars are absent.
- Voice is audio-only; game state still uses the authenticated SSE + LISTEN/NOTIFY transport. No voice bundle is downloaded until a player taps join.
- Tests: token/config route plus client messaging; see `tests/voice.test.ts` and `scripts/verify-voice.mjs`.

## Reference UI rebuild and input fixes (2026-11-11)

- Sound: short low wooden knocks play only on fresh numeric pawn-movement events, with one knock per path step (a reserve release includes the start cell in its path, so it knocks once per cell it travels from there). A slide adds a soft whoosh, bomb adds a deep boom, swap adds crossing chirps, and a pawn reaching home adds a rising three-note chime. Card draw, buttons, turns, captures and winner UI stay silent. Web Audio unlocks silently on a user gesture; old events are not replayed on rejoin, hidden tabs stay silent, and audio stops on leaving the game.

- Circular track replaced with a connected square board for 2-4 players and a hexagonal board for 5-6. These are display geometries over existing engine cell indices; saved match rules/state remain compatible.
- Landing, invite page, lobby, cards, controls and result screen now use flat pastel colours. The game surface follows the current player's colour; the board has a purple interior, white track squares and coloured home lanes.
- Fixed blocking reserve-pawn interaction: reserve pawns were SVG drawings without click/tap handlers. All eligible reserve/track/lane pawns now have button hit targets. Confirm a number move with the destination or the Move pawn button.
- Fixed board colour lookup after a middle seat leaves a match; lookups now use actual seat IDs rather than array positions.
- Removed continuous decorative animation and heavy filters from the redesigned presentation.
- Added request timeouts, database-unavailable feedback and retry for initial room connection failures. Missing production DATABASE_URL now fails explicitly rather than silently creating process-local rooms.
- Turn countdown updates in a separate component so the entire board is not rerendered every second.
- Browser check: `node scripts/verify-browser.mjs http://localhost:3013` against a running development server. Covers create/join/start, real reserve taps, move confirmation, two-browser sync/reconnect, six players, middle-seat leave and responsive layouts. Screenshots use the `redesign-` prefix.
- Local game-flow testing uses the development memory store via a process-only DATABASE_URL override. Actual `.env.local` is unchanged. Live Neon calls from this execution environment fail with outbound network permission errors (EACCES/fetch failed); Vercel-to-Neon end-to-end verification remains pending deployment.
- Verification after rebuild: 33 engine/service tests and 13 SQL assertions passed; browser tests passed for 2-6 player boards, actual pawn interaction, two-browser reconnect and middle-seat leave. Full API match finished with a valid three-pawn winner after 124 actions, then rematch/host transfer/leave checks passed.

## Confirmed reserve movement update

- Any positive card releases a reserve pawn onto its start and then moves it forward by the full card value: +1 goes one square beyond start, +7 goes seven squares beyond start.
- The start is included in the animation path. Only the final landing captures or triggers a slide; passing a pawn at start does not capture it or block release.
- A friendly pawn on the final destination blocks that move. -4 cannot release a reserve pawn. Finished home pawns stay protected and cannot leave home.
- Normal forward/backward movement never captures pawns merely passed on the way. Only the exact landing square captures. An arrow sweep triggers only when the numbered move ends on the arrow bottom; it captures opponents on that strip through the top. Passing over the bottom or landing in the middle does not trigger a slide. Capture visuals wait until the moving pawn actually reaches the occupied square.
- Cross-colour arrows (confirmed 2026-11-12): moving pawn kisi bhi rival colour ke arrow par slide karta hai, chahe arrow ka colour kuch bhi ho.
- Own arrow exception (confirmed 2026-11-12): moving pawn ki apni colour ki arrow slide nahi karti. Pawn arrow bottom par ruk kar home gate/lane ki taraf continue karta hai, taaki full lap ke baad wapas start dot par na chala jaye.
- Slide end (confirmed 2026-11-12): landing on the arrow bottom now visibly travels the whole strip and stops on the **arrow owner seat's start dot**, one cell after that seat's home gate. The dot is included in the slide's block/capture path; the mid-arrow capture rule is unchanged.

## Loading and responsiveness update

- Create/join responses include the authenticated public lobby, avoiding a second blocking fetch before displaying it.
- The current tab caches public room snapshots for up to five minutes. Reload restores the board immediately after hydration, then refreshes it from the server. Expired/removed sessions clear the snapshot.
- Background updates keep the current board visible; buttons keep their labels and icons instead of swapping to spinners. Pending actions still prevent duplicate submissions, and real connection failures remain visible.
- Superseded by the live transport below: healthy connections no longer use 500ms polling, and hidden tabs disconnect entirely.
- Presence writes run only when the heartbeat is due, rather than on every poll. Server confirmation and network latency still apply to actions; the UI does not promise zero network delay.

## 1. Ab kya ban chuka hai (Status)

- 2-6 players ka online multiplayer, invite-link rooms, lobby with open slots, host "Start match".
- Server-authoritative card draw aur moves. Browser sirf apni intent bhejta hai; legal moves server calculate karta hai.
- 3 pawns per player, card instead of dice, one card/action per turn, no bonus turns.
- Deck composition: 32 cards — `+1` se `+12` ki 2-2 copies (24), `-4` ki 4, `BOMB` ki 2, aur `SWAP` ki 2. Power cards ko rare rakhne ke liye unki copies 2 kar di gayi hain.
- Reserve se release, backward shortcut, home-lane entry without exact roll, captures, arrow slides, bomb, swap, winner detection.
- Room lifecycle: leave lobby/match, host transfer, last-player win, rematch, 24h abandoned-room cleanup.
- AFK protection: poore turn ke liye 90-second timer; timeout par turn auto-skip hota hai aur UI mein countdown dikhta hai.
- Presence: online/offline player indicators; lobby host 45 seconds se offline ho to next online player host ban jaata hai.
- Mobile-first UI (portrait primary), touch-friendly pawn/destination taps, landscape aur desktop layouts, 5-6 player ke liye compact layouts.
- LiveKit audio-only voice chat in lobby aur match: join/mute/leave, active-speaker list, browser audio-resume prompt, and authenticated short-lived room tokens. Voice button config na hone par clean setup message dikhata hai.
- Reconnect-safe: session token browser ke `localStorage` mein rehta hai; page dobara kholne par match state server se resync hoti hai (`Reconnecting` indicator ke saath).
- Pending rules ke liye provisional defaults configured hain, aur woh code/comments mein clearly marked hain (jaise `lib/game/config.ts` mein deck spec, `lib/game/engine.ts` mein lane behavior).

## 2. Tech stack aur architecture

| Layer | Choice |
| --- | --- |
| Framework | Next.js 15.5 (App Router) + React 19 + TypeScript |
| Styling | Plain global CSS (`app/globals.css`), koi Tailwind nahi |
| Database | Neon Postgres (`@neondatabase/serverless`); `DATABASE_URL` set na ho to in-memory dev store |
| Hosting target | Vercel |
| Realtime | Authenticated SSE push with Postgres LISTEN/NOTIFY; no fast polling on a healthy connection. Bounded polling fallback, hidden/idle pause, server-side AFK deadlines. |
| Voice | LiveKit (Cloud free tier or self-hosted); audio-only WebRTC through an SFU; authenticated short-lived room tokens. |
| Auth | Per-room random session token; DB mein sirf SHA-256 hash. Login ya public matchmaking nahi hai. |
| Validation | Zod request bodies par; room version CAS (compare-and-swap) har mutation par |

Key files:

- `lib/game/types.ts` - game/room types.
- `lib/game/config.ts` - deck composition, board lengths, colours, constants (`AUTO_PASS_MS`, `TURN_TIMEOUT_MS`, presence/host-idle thresholds, player limits).
- `lib/game/engine.ts` - authoritative rules: legal moves, capture, slide, bomb, swap, winner, turn advance, leave/timeout handling.
- `lib/game/view.ts` - public (client-safe) room view; deck/token kabhi client ko nahi bhejta.
- `lib/server/service.ts` - rooms, sessions, actions, auto-pass, AFK skip, leave/rematch, host transfer, version CAS.
- `lib/server/store.ts` - memory + Neon stores, roster updates, presence heartbeat, cleanup.
- `db/schema.sql` - Neon tables; `db/migrations/001_room_lifecycle.sql` purane DB ke liye.
- `app/api/rooms/...` - HTTP API.
- `lib/server/voice.ts`, `app/api/rooms/[code]/voice/route.ts` - LiveKit config and authenticated voice-token route.
- `lib/client/use-voice-chat.ts`, `components/VoiceControl.tsx`, `app/voice.css` - voice lifecycle, mic controls, speaking indicators and styling.
- `components/HomeClient.tsx`, `RoomClient.tsx`, `Lobby.tsx`, `GameScreen.tsx`, `Board.tsx` - UI.
- `tests/engine.test.ts`, `tests/service.test.ts`, `tests/voice.test.ts`, `tests/voice-playback.test.ts` - 66 rule/lifecycle/voice tests.
- `scripts/db-check.mjs` - PGlite par schema/migration/Neon store SQL verification (13 assertions).
- `scripts/smoke.mjs`, `scripts/screenshots.mjs` - end-to-end verification.

## 3. Local development

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # engine + room lifecycle tests
npm run test:db      # schema + Neon SQL statements in PGlite (local Postgres)
npm run typecheck    # tsc --noEmit
npm run build        # production build
npm start            # production server (build ke baad)
```

**Note:** Bina `DATABASE_URL` ke app in-memory store use karta hai. Woh sirf ek hi server process mein chalta hai; restart par rooms gayab ho jaate hain. Do machine/process par test karne ke liye Neon setup karein.

### Voice chat setup (free)

1. [LiveKit Cloud](https://cloud.livekit.io/) par free project banayein (5,000 participant-minutes/month, no credit card). Self-hosting bhi possible hai; same three env vars use honge.
2. Project settings se `LIVEKIT_URL`, `LIVEKIT_API_KEY` aur `LIVEKIT_API_SECRET` copy karein.
3. `.env.local` (`.env.example` copy karein) mein add karein:

```bash
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your-api-key
LIVEKIT_API_SECRET=your-api-secret
```

4. Server restart karein. Lobby/game header ka **Voice** button ab join/mute/leave controls dikhayega. Env vars missing hon to game normal chalega, sirf voice panel setup message dikhayega.

Local LiveKit server use karna ho to `LIVEKIT_URL=ws://localhost:7880`, dev key/secret, aur LiveKit server ko `--dev` mode mein chalayein. Production mein HTTPS/wss use karein; browser microphone permission ke liye secure context zaroori hai (localhost exempt hai). Two-browser verification ke liye `npm run verify:voice:live` use kar sakte hain (details section 10 mein).

### Smoke test (running server ke against)

```bash
node scripts/smoke.mjs http://localhost:3000
```

Yeh 3-player room banata hai, poora match khelta hai, aur verify karta hai ki koi deck/token leakage nahi hui. Uske baad rematch, mid-match leave, host transfer, last-player finish, rematch guard aur lobby host-transfer-start bhi test karta hai.

### Screenshots (visual verification)

```bash
npm run build
npx next start -p 3001
node scripts/screenshots.mjs http://localhost:3001
```

Yeh `screenshots/` mein home, join, lobby, 3-player game (AFK countdown ke saath), selected-pawn, desktop, landscape, small-phone (320x568), 6-player table aur winner screen (Rematch + Leave room actions) generate karta hai. Playwright system Chrome use karta hai (`CHROME_PATH` env se override ho sakta hai).

## 4. Neon Postgres setup

1. Neon project banayein (free tier chalega).
2. Neon SQL editor (ya `psql`) mein `db/schema.sql` run karein. Tables: `rooms`, `players`; `code` unique, `(room_id, seat)` **deferrable** unique constraint, `players.room_id` foreign key, `last_seen_at` presence column, aur `rooms.updated_at` index.
   - Agar aapne pehle purana schema apply kiya tha, to `db/migrations/001_room_lifecycle.sql` run karein.
3. Connection string copy karein (pooled connection recommended):
   `postgresql://user:password@host/db?sslmode=require`
4. `.env.local` banayein (`.env.example` copy karein):

```bash
DATABASE_URL=postgresql://...
```

5. Server restart karein. Ab rooms Neon mein persist honge aur multiple Vercel instances ke saath shareable rahenge.

**Neon setup completed (2026-11-11):** dedicated project `oops-game` (`long-block-16065312`), region `aws-ap-southeast-1`, production branch aur database `oops_game` create ho gaye hain. Live database par `rooms`, `players`, indexes aur deferrable seat constraint apply aur verify ho gaye hain. Local `.env.local` mein actual `DATABASE_URL` save hai; yeh gitignored hai. Secrets README mein nahi hain.

**Verification limit:** Neon connector se live SQL verification successful hai. Local Node driver se connection check is environment ke outbound network restriction (`fetch failed`) ke kaaran complete nahi hua. App se room create/join aur persistence ka live end-to-end test deployment ke baad karna baaki hai.

Room cleanup automatic hai: naya room create karte waqt 24 ghante se purane abandoned rooms delete ho jaate hain (`ROOM_TTL_MS`). `db/schema.sql` mein `rooms.updated_at` index isi query ke liye hai.

## 5. Vercel deployment

1. Repo ko GitHub par push karein (local folder already ek git repo hai).
2. Vercel par import karein; framework auto-detect Next.js hoga.
3. Project settings > Environment Variables mein `DATABASE_URL` add karein (Production + Preview).
4. Voice enabled karna ho to `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` bhi same environments mein add karein.
5. Deploy karein. `db/schema.sql` deploy se pehle Neon par run ho chuka hona chahiye.
6. Deploy ke baad ek room create karke do alag browsers/devices se invite link test karein; voice ke liye mic permission allow karke join/mute/leave check karein.

**Vercel deployment user karega.** Neon setup complete hai. Vercel ke Production aur Preview environments mein `.env.local` wali `DATABASE_URL` privately add karni hai; local env file upload/source commit nahi karna. Deploy ke baad cross-instance SSE/persistence ka live test baaki hai.

### Transport note

Vercel instances coordinate through committed Postgres `LISTEN/NOTIFY`, not shared process memory. A room trigger publishes only its code after a version/status mutation; the authenticated SSE endpoint reads and pushes that viewer's public snapshot. One direct Neon session per function instance serves its subscribed rooms and closes when the last stream ends. No logical replication, Redis, extra credentials, or new dependencies are needed. Normal actions still use the existing authenticated HTTP endpoints and server-side version checks; pawns move only after confirmation.

- Apply `db/migrations/002_room_notifications.sql` to existing databases before deploying. Fresh installs get the same trigger from `db/schema.sql`. Notifications are transactional and contain no deck, session token or private room state. Membership is rechecked before every pushed snapshot.
- `/api/ping` returns an uncached 204 without importing the database. The connection badge shows measured HTTP network RTT, not move-confirmation latency; it never invents ping values. Stream heartbeats also issue no SQL.
- Healthy streams replace fast polling. Presence refresh is at most roughly once every 30-45 seconds without room activity; active game deadlines trigger an exact-time refresh for auto-pass/AFK. Presence indicators allow a 60-second grace period.
- Hidden tabs disconnect. After four minutes without local interaction or real game actions, the client pauses all requests; finished matches pause after one minute. A visible badge offers reconnection, and a tap, key press or tab return resumes with a fresh authoritative snapshot. An idle lobby may need that tap before receiving later changes.
- Streams rotate before the Vercel timeout and reconnect with backoff. If streaming is unavailable, fallback reads are no faster than every 2 seconds during a game or 5 seconds otherwise. Hidden/idle safeguards apply to fallback too. Active matches still consume Neon compute time; this does not guarantee an unlimited free tier.
- Verification: `node scripts/verify-live.mjs` checks two-client push, auth/origin rejection, ping/heartbeat isolation, no fast polling, hidden-tab resume and a simulated ten-minute idle pause. `node scripts/verify-room-notifications.mjs` validates commit-only notifications and rerunnable migration in PGlite.

## 6. Implemented rules (confirmed)

### Players, turns, cards

- Har player ki 3 pawns; match shuru hone par sab reserve mein.
- Dice nahi; active player ek card reveal karta hai.
- Ek turn mein ek card/action. Number ko do pawns mein split nahi karte.
- Kisi bhi capture, slide, bomb ya swap par bonus turn nahi.
- Positive movement `+1` se `+12` tak; sirf negative movement `-4`.
- Deck: `+1` se `+12` ki 2-2 copies (24), `-4` ki 4, `BOMB` ki 2, aur `SWAP` ki 2 - total 32 cards.
- Number card se sirf ek pawn move hota hai. `+11` ka koi numeric swap option nahi; swap alag card hai.

### Reserve se release

- Kisi bhi positive card se reserve ki pawn start cell par aati hai aur phir poora card value start se aage move karti hai (`+1` start ke ek ghar aage, `+7` saat ghar aage).
- Release ke liye 1, 2 ya 6 ka wait karne wala rule nahi.
- Start cell animation path mein include hota hai; sirf final landing capture/slide trigger karti hai.
- Player choose karta hai: reserve pawn release kare ya active pawn move kare. `-4` reserve pawn ko release nahi kar sakta.

### Forward, backward, home shortcut

- Outer track par movement clockwise.
- `-4` pawn ko opposite direction mein 4 steps le jaata hai.
- Home entry ke liye poora lap compulsory nahi: backward movement se home gate ke peeche pahunch kar shortcut allowed hai.
- Home lane mein pahunchne ke baad movement apne colour ke home ki taraf hota hai.
- Home finish ke liye exact number zaroori nahi; overshoot bhi valid hai.

### Capture aur own occupancy

- Opponent ke occupied square par land karne se opponent pawn reserve mein wapas.
- Apni hi pawn wali track cell par doosri apni pawn land nahi sakti ("Can't move to a space you already occupy!").
- Capture par extra turn nahi.
- Teen pawns home pahunch sakti hain; occupied-track restriction finished pawns par lagu nahi hoti.

### Arrow / slide

- Slide ke starting/bottom cell par land karne par slide trigger hoti hai.
- Moving pawn kisi bhi rival colour ke arrow par slide karta hai; arrow ka colour moving pawn ke liye restriction nahi hai.
- Moving pawn ki apni colour ki arrow par slide nahi hoti: pawn arrow bottom par ruk kar home gate/lane ki taraf continue karta hai.
- Pawn pehle arrow bottom par dikhti hai, phir poora arrow strip slide karke arrow owner seat ke start dot par rukti hai.
- Slide trail (start dot included) mein opponent pawn ho to woh capture hota hai.
- Beech ke normal cell par land karne se slide trigger nahi hoti.
- Slide capture par extra turn nahi.

### Bomb

- Alag `BOMB` card: pehle apni active pawn choose karo, phir opponent ki target pawn.
- Apni pawn target ki position le leti hai; target reserve mein chala jaata hai.
- Home lane ke andar ki pawns bomb se protected hain.
- Bomb ke baad extra turn nahi.

### Swap

- Alag `SWAP` card: apni selected pawn aur opponent ki selected pawn ki positions exchange.
- Home lane ke andar ki pawns swap nahi hotin; protection dono pawns par lagu.
- Swap ke baad extra turn nahi.

### Winner

- Jo pehle apni teeno pawns home finish kare, wahi winner.
- Teesri pawn finish hote hi match turant khatam; next turn nahi.
- Match ke baad koi second/third place continuation nahi.

### Online room flow

- Room create karke invite link share hota hai; guests link se lobby join karte hain.
- 2 players minimum, 6 maximum. 6 par naya player join nahi kar sakta.
- Host match start karta hai jab kam se kam 2 players hon.
- Match shuru hone ke baad naye players join nahi kar sakte.
- Lobby mein joined players, colours, host marker aur open slots dikhte hain.
- Har player apne device se apni turn khelta hai; same-device card rotation online UI par apply nahi hoti.
- Lobby leave: player turant remove hota hai, seats compact hote hain, aur host chala jaye to next player host ban jaata hai.
- Match leave: pawns board se hat jaate hain; agar turn usi player ka tha to turn next remaining player par chala jaata hai; aakhri bacha player match jeet jaata hai.
- Host idle: lobby host 45 seconds se offline ho to sabse low-seat online guest host ban jaata hai (presence heartbeat se pata chalta hai).
- AFK turn: har turn ka 90-second deadline hota hai; timeout par card discard hota hai aur turn aage badh jaata hai. UI action panel mein countdown dikhta hai.
- Rematch: koi bhi room member finished match ke baad "Rematch" start kar sakta hai; same players ke saath seats/colours compact karke fresh match shuru hota hai.
- Abandoned rooms: 24 ghante baad automatic cleanup.

## 7. Provisional decisions - in par confirmation baaki hai

Yeh points implementation mein default ke saath live hain, lekin **confirmed rules nahi hain**. Inhe product decisions ke roop mein sign off karna hai. Sab constants/config ek jagah hain taaki change karna aasan ho.

Slide ownership/own-arrow exception, reserve release counting aur deck composition ab section 6 mein confirmed hain.

1. **Slide ke end par opponent:** slide path (start dot sameth) par opponent ho to capture hota hai. Slide trail ke beech ke opponent bhi capture hote hain. Yeh video observation se reasonable default hai, explicit rule nahi.
2. **Bomb/swap reserve eligibility:** source aur target dono sirf active track pawns ho sakte hain. Reserve/lane/home pawns bomb ya swap mein involve nahi hote. User ne reserve eligibility pending batayi thi.
3. **Home lane mein `-4`:** lane ke andar backward move agar lane se bahar nikal jaye to pawn apne home gate (track entry cell) par chali jaati hai. Yeh provisional hai.
4. **Board geometry (2-6 players):** outer track lengths `{2: 36, 3: 42, 4: 48, 5: 50, 6: 48}` cells, har player ke liye 5-cell home lane. Starts equally spaced hain. 5th/6th player colours violet/orange hain. Yeh fair default hai, final geometry user confirmation ke baad lock hogi.
5. **Turn order / starting player:** host seat 0 se shuru karta hai, turn seat order mein chalta hai. Coin toss ya random first player abhi nahi hai.
6. **Room policies (implemented defaults):** join-after-start blocked hai; explicit leave par player remove hota hai aur host transfer hota hai; lobby host 45s offline rehne par next online player host ban jaata hai; aakhri bacha player abandoned match jeet jaata hai; koi bhi member finished match ke baad rematch start kar sakta hai; turn 90s tak AFK rehne par auto-skip hota hai; 24h purane rooms automatic delete hote hain. Yeh sab code mein live hain, lekin user ne individually confirm nahi kiya - values `lib/game/config.ts` mein change ho sakti hain.
7. **Reconnect:** same browser mein token save rehne se reconnect hota hai. Cross-device session transfer ya "claim seat" flow nahi hai.

Agar inme se koi decision badalna ho to primarily `lib/game/config.ts` aur `lib/game/engine.ts` change honge; server/view/UI ko mostly chhune ki zaroorat nahi padegi.

## 8. Board, colours aur deck details

- Seats/colours: coral, yellow, blue, green, violet, orange.
- Current player ka colour board glow, outline aur player chip mein highlight hota hai.
- Har seat ka reserve area uske start cell ke bahar, home lane andar ki taraf, aur home endpoint centre ke paas hai.
- 6-player mode mein player chip bar 3-column grid use karta hai taaki naam readable rahein.
- Board `viewBox="0 0 1000 1000"` par SVG se banta hai; pawns HTML buttons hain taaki touch targets aur accessibility theek rahe.
- Legal pawns par dashed glowing ring, selected pawn par solid dark+gold pulsing ring aur check badge, home par star-burst + chime, destination par `GO`/capture/`home` marker.
- Animations `prefers-reduced-motion` par minimize ho jaati hain.

## 9. API surface

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/rooms` | Room create + host session |
| `POST` | `/api/rooms/[code]/join` | Guest join + session |
| `GET` | `/api/rooms/[code]/peek` | Public lobby summary (invite page) |
| `GET` | `/api/rooms/[code]` | Authoritative room view (session required) |
| `POST` | `/api/rooms/[code]/start` | Host starts match |
| `POST` | `/api/rooms/[code]/reveal` | Current player reveals a card |
| `POST` | `/api/rooms/[code]/action` | Move / bomb / swap |
| `POST` | `/api/rooms/[code]/leave` | Player leaves (lobby, match, or finished room) |
| `POST` | `/api/rooms/[code]/rematch` | Any room member starts a fresh match after a finished one |
| `POST` | `/api/rooms/[code]/voice` | Authenticated short-lived LiveKit voice token (503 if voice is unconfigured) |

- Session headers: `x-player-id` aur `x-player-token`.
- Har mutation expected room version par CAS karta hai; stale request `409` leta hai.
- Client ko kabhi full deck order, discard order ya token hash nahi milta.
- Auto-pass: `awaitingPass` phase mein server `AUTO_PASS_MS` (2.8s) ke baad turn aage badha deta hai; koi bhi player request auto-pass trigger kar sakta hai, isliye ek band tab bhi match ko block nahi karta.
- AFK skip: koi bhi player request `TURN_TIMEOUT_MS` (90s) ke baad current turn ko discard karke aage badha deta hai.
- Polling `GET /api/rooms/[code]` har player ka `last_seen_at` heartbeat bhi update karta hai (10s throttle), jisse online/offline indicator aur lobby host auto-transfer chalta hai.

## 10. Verification

- `npm test` - 66 Vitest tests pass (48 engine + 8 room lifecycle + 8 voice + 2 voice playback): release, `-4` shortcut, home overshoot, stacking, capture, cross-colour slides, own-arrow pass-through, slides ending on the arrow owner's start dot/blocking, bomb/swap protection and frequency, winner, no bonus turns, unusable cards, reshuffle, 2-6 player setups, AFK skip, leave/turn advance, last-player win, host transfer, rematch, idle-host promotion, and authenticated room-scoped LiveKit tokens.
- `npm run test:db` - 13 assertions pass in PGlite/Postgres: schema + migration idempotency, deferrable seat constraint, roster/color compaction without transient unique violations, heartbeat CTE, join lock/seat claim, join-after-start block, 24h cleanup.
- `npx tsc --noEmit` - pass.
- `npm run build` - pass (Next.js production build).
- `node scripts/smoke.mjs` - full 3-player match API test pass; uske baad rematch, mid-match leave, host transfer, last-player finish, rematch guard, lobby host transfer + start bhi pass; no deck/token leakage.
- `node scripts/verify-slide-dot.mjs http://localhost:3013` - browser fixture check: a pawn slides on a rival colour's arrow and visibly stops on the arrow owner's start dot, a pawn on its own arrow stops on the bottom instead of sliding home, captures the rival on the strip, swap/bomb/slide/home sounds play, and the selected pawn shows its gold ring + check badge.
- `node scripts/verify-voice.mjs http://localhost:3013` - browser check for the voice entry points: lobby/game button, control panel, join controls, clear unconfigured message, and no mobile overflow. A real two-device audio call requires LiveKit credentials and mic permission.
- `node scripts/verify-voice-live.mjs http://localhost:3013` - real two-browser check against a local LiveKit dev server: both participants join, mute/unmute propagates, remote speech is detected, voice survives lobby-to-game, and leaving updates the other side. Start with `livekit-server --dev --bind 127.0.0.1`, and run the app with `LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret`.
- `node scripts/screenshots.mjs` - screenshots generated aur manually inspect kiye gaye: mobile home/join/lobby, 3p game with AFK countdown + selected destination, desktop, landscape (844x390), small phone (320x568), 6p mobile/desktop/landscape, winner overlay with Rematch/Leave room.

**Actual device testing:** Android/iPhone par real-device run abhi nahi hua. Chrome DevTools/Playwright viewports se responsive behavior verify kiya gaya hai; iOS Safari safe-area aur address-bar behavior deploy ke baad device par check karna hoga.

## 11. Known limitations / external setup pending

- Neon project aur live schema provision/verify ho gaye hain; Vercel deployment user karega.
- App-to-Neon room operations/persistence ka end-to-end test pending hai; local outbound network restriction ke kaaran Node connection test `fetch failed` hua. Connector se live database/schema verification pass hai.
- Real Android/iPhone testing pending; Playwright/Chrome viewports se responsive behavior verify hua hai. Voice UI browser-verified hai, lekin real two-device audio call LiveKit credentials aur microphone permission ke baad hi verify ho sakta hai.
- Spectator mode, text chat/emotes, public matchmaking, login, aur room-code manual entry (sirf invite link) intentionally scope se bahar hain - yeh confirmed requirements nahi the. Audio voice chat ab included hai.
- Turn timer/host-idle thresholds product defaults hain; final values user sign-off ke baad change ho sakti hain.
- In-memory mode single process hai; production mein `DATABASE_URL` zaroori hai.
- 5-6 player layout visually verify hua hai, lekin final board geometry pending sign-off ke saath badal sakti hai.

## 12. Reference video observations (historical)

- Video mein 4 colours aur turn order red -> yellow -> blue -> green dikhta hai.
- Visible positive cards: `+1`, `+2`, `+3`, `+5`, `+7`, `+10`, `+11`, `+12`; maximum `+12` confirmed.
- `-4`, bomb/impact aur separate swap card dikhe.
- Own occupied position par invalid-move hint, bomb capture, `+7` capture aur swap animation video mein observe hue.
- Reference local game mein card active player ki taraf rotate hota hai; online multiplayer mein har player apne device par card dekhta hai.

## 13. Next steps

1. User se section 7 ke provisional decisions confirm karwana (priority: slide behavior, bomb/swap reserve eligibility, `-4` in lane, room-policy thresholds).
2. Neon project/schema ready hai. User Vercel par `DATABASE_URL` configure karke deploy kare, phir do-device live test (room create/join/action/poll/leave/rematch).
3. Real Android/iPhone browser testing (safe areas, touch targets, background/resume, AFK timer behavior).
4. Product sign-off ke baad thresholds/geometry ek hi config file mein update karke tests/build/screenshots rerun karna.
