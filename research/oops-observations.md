# Oops reference video observations

Source: user-provided WhatsApp Video 2026-11-11 at 5.31.39 PM.mp4. Duration 142.35 seconds; 384 x 850. Inspected frames at one-second intervals. No implementation requested yet.

## Visible UI
- Portrait display, square central dark-purple board; coral/red, yellow, blue, green players.
- Three pawns per colour in a separate starting reserve. Outer square shared track, own-colour inward home lanes and circular home endpoints.
- Central face-down Oops card deck; tap reveals movement/special card. Card rotates to face active local player.
- Background and board outline indicate active colour. Your turn! animation and contextual hints.
- Eligible pawns have animated dashed selection rings. Selected pawn and available destination get bright rings; other areas dim.
- Top-left X exit. Oops collision animation; SWAPPING exchange animation.

## Directly observed
- Turn sequence red -> yellow -> blue -> green -> red.
- Positive movement cards visible: +1, +2, +3, +5, +7, +10, +11, +12. Backward card -4.
- Ordinary forward direction follows board arrows clockwise: top right, right down, bottom left, left up.
- Forward cards can select pawns from starting reserve; green +3 at 9 s and blue +12 at 76 s show reserve selection. Do not assume a six/one/two-only release rule.
- -4 moves an active pawn backward (green around 20-22 s). Yellow could not use -4 when all its pawns were in reserve (2-3 and 14-15 s).
- Can't move to a space you already occupy! hint at 43-46 s. Own pawns cannot end a move stacked together.
- Number-card capture: blue +7 captures yellow around 110-112 s, yellow returns toward reserve.
- Bomb/impact special: choose own pawn, then an opponent target; red attacks green at 96-100 s and replaces green on its square; green returns to reserve. Red already had active pawns selected. Do not assume classic Sorry! reserve-only special rule.
- Separate two-pawn circular-arrows special swaps blue and yellow positions around 127-134 s. Not the same as numeric +11.
- Numeric +11 green move enters its own inner lane around 53-56 s.
- Unusable card shows You can't use this card! and turn passes.
- Hints prompt Choose one of your pawns to move! when player delays.

## Still requires clarification
- Winning condition inferred to be getting all three pawns home; video does not show a completed match.
- Exact count needed at home, and home/safe-area capture or swap restrictions.
- Exact reserve release counting; which positive/special cards allow it.
- Arrow-to-circle coloured outer-track areas appear to be slides; exact activation, ownership and capture rules not established.
- Whether +7 can split, +10 has alternate movement, or numeric +11 has choices. None established by this video.
- Full deck contents, frequencies, reshuffle, extra-turn rules.

Await user's corrections/explanation before implementing game rules.
