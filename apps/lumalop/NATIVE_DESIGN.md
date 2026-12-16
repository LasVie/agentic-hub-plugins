# 绒光修图 · LumaLop v1.0.0 design

The design follows the approved workflow of editing one photograph against several references without replacing the original. [User workflow](lumalop/README.md) · [Design research](SOURCE_REVIEW.md) This App composes an original editable portrait document, measured weighted reference traits, a local WorkSwarm App-role recommendation and a locally generated pixel layer. The renderer, masks, reversible states, native landmark adapter, interface and original artwork are implemented here. A shared render path produces both preview and export. A generated branch stores its receipt and face-protection geometry. No face-recognition database is used.

The original design uses independently measured controls and a content/style neural network alongside four-step instruction-guided diffusion. Decisions about model size, distribution and licensed components are recorded in SOURCE_REVIEW.md and GENERATION_REVIEW.md. WorkSwarm owns the project and role lifecycle.
