# DARK TORRENTS

> **Status: work in progress.** Built with `/create-location`. Open points are listed at the bottom. Convert to `dark-torrents.yaml` once the features are final.

***Tier 2 Traversal***
*A torrent under the dark night. Crossing into darkness.*
**Impulses:** Sweep the unwary into the mist, hold travellers on the islands, offer what the mist swept in

> **Difficulty:** 15
> **Modifiers:** Unstable, Routes(2)
> **Potential Adversaries:** Mist creatures (e.g. Ghost Fish, Makara, Mist Octopus, Mist Spirit)

## CONCEPT

A deep, fast river that comes out of the mist on one side and runs back into it on the other. It is always night here. The party crosses either by swimming straight over or by detouring via one of two islands in the middle of the river. Anyone swept away is carried into the mist and begins off-Path travel (see `offPathTravel` in `mechanics/path-mechanics.yaml`).

## LAYOUT

```
              Near bank          Far bank
               col 1    col 2     col 3
 Row 3 (up)   Torrent  Upstream   Torrent    <- river comes out of the mist
                        Island
 Row 2        Torrent    Calm     Torrent
                         Area
 Row 1 (down) Torrent Downstream  Torrent
                        Island
               |   into the mist   |
```

- Columns 1 and 3 are torrent: deep, fast water.
- Column 2 is the middle line: Upstream Island (2,3), calm area (2,2), Downstream Island (2,1).
- Below row 1, the river runs into the mist.

## FEATURES

***The Torrent - Passive:*** The river is laid out as a 3×3 grid. The middle column holds, from upstream to downstream, the Upstream Island, a calm area, and the Downstream Island. On either side of it runs a strip of deep, fast torrent. Past the bottom row, the river runs into the mist.

Swimming one torrent strip takes a Strength roll (Difficulty 15). On a success, the swimmer reaches the next column in the same row. On a failure, they are swept one row downstream, still in the torrent, and roll again. A swimmer who fails in the bottom row is carried into the mist and begins off-Path travel.

A full crossing is two strips: from the near bank to the middle column, then from the middle column to the far bank. Where a swimmer goes in decides where they land in the middle and how many failures they can survive.

  *What can you hear over the water? What did the last person who tried this leave behind on the bank?*

***Ferry Line - Action (draft, to be reworked):*** At the dock, a rope line spans the river with a flat ferry raft tethered to it. The line is broken. To repair it, someone has to cross the river by swimming at least once (see The Torrent) and tie the rope off on the far side. When the party arrives, there is a 50/50 chance the raft is on their side of the river.

  *Who built the ferry, and why did they stop maintaining it?*

***Dead Tree - (to be developed):*** A dead tree lies in the water and catches things the river carries out of the mist. When the party arrives, there is a 50/50 chance the tree is on their side of the river. *(Impulse: offer what the mist swept in)*

***Downstream Island - (to be developed):*** A light glows on the island while the NPC is still there. The NPC is one of the researchers who studied a PC's mushroom witch-coven (which is connected to the mist) and were swallowed by the mist along with that PC. *Details pending: the existing lore isn't pushed to this machine yet.*

***Upstream Island - (open):*** Not decided yet.

## DECISIONS SO FAR

- Always night and dark.
- The river runs from the mist into the mist (visible at both ends).
- Swept away = off-Path travel.
- Mist-Touched is not a starting modifier. The GM can still spend Fear to add it during play.
- Inhabited is not a starting modifier, so whether the downstream light is still lit stays open.
- Endless darkness is folded into the other features rather than being its own feature.

## OPEN POINTS

1. In the middle column, can a swimmer walk between the islands and the calm area, or do they have to swim again to switch rows?
2. Where does the Dead Tree sit on the grid (e.g. torrent at row 3, column 1 or column 3 depending on the 50/50)?
3. Ferry Line: rework later (what repair involves, what the 50/50 raft position changes, crossing once repaired, GM Fear spend).
4. Downstream Island NPC: fill in from the researcher lore.
5. Upstream Island: decide its content.
6. Tarot card, feature questions, YAML conversion, webapp integration.
