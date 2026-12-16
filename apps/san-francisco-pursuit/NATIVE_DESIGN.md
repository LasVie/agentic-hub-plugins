# Native design

Approved scope is recorded in Main 2.0 on 2026-12-10. 旧金山追缉 · San Francisco Pursuit, previously 锈湾追缉 · Rustbay Pursuit, is an illustrated arcade sandbox set in a scaled San Francisco. Geographic references guide the city layout. The game uses authored actor states, mission rules, and fictional pursuit and restricted areas. Landmark art, icon, dialogue, motion and game code were created for the App. The public games below were consulted for their broad gameplay and visual patterns.

- American Fugitive and Retro City Rampage DX demonstrate a readable overhead world with on-foot and vehicle play and short missions.
- Streets of Rogue suggests keeping interactive NPCs under one consistent world ruleset.
- The Hong Kong Massacre and art of rally inform overhead silhouette and movement readability.

The main state authority is the local simulation. It commits only current offers from its own choice registry. Renderer, input, collisions, stars, NPC reactions, vehicles and checkpointing have no dependency on a model round trip. A host-approved role may choose an eligible fictional game action and write a brief in-character Chinese line. WorkSwarm executes the role and owns model access.
