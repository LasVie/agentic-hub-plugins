"use strict";
const pictograms = {
  folder: "M3 6h6l2 2h10v11H3z",
  save: "M4 3h13l3 3v15H4z M8 3v6h8V3 M8 20v-7h8v7",
  export: "M12 15V3m-4 4 4-4 4 4 M4 14v6h16v-6",
  panels: "M3 4h18v16H3z M3 9h18 M15 9v11",
  photo: "M3 4h18v16H3z M4 17l6-6 4 4 2-2 4 4 M16 8h.01",
  layers: "m12 3 9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  clock: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z M12 7v5l3 2",
  settings:
    "m9 3 1 2h4l1-2 3 2-1 2 2 3h2v4h-2l-2 3 1 2-3 2-1-2h-4l-1 2-3-2 1-2-2-3H3v-4h2l2-3-1-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  undo: "m8 5-5 5 5 5 M4 10h9a6 6 0 0 1 6 6v2",
  redo: "m16 5 5 5-5 5 M20 10h-9a6 6 0 0 0-6 6v2",
  compare: "M3 4h18v16H3z M12 2v20",
  zoom: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0 M15 15l6 6",
  plus: "M12 5v14 M5 12h14",
  sliders: "M4 6h9m4 0h3 M4 12h3m4 0h9 M4 18h9m4 0h3 M13 3v6 M7 9v6 M13 15v6",
  message: "M3 4h18v13H9l-5 4v-4H3z M7 9h9m-9 4h6",
  spark:
    "m12 3 2.2 6.7L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.3z M19 2v4m-2-2h4",
  right: "m9 5 7 7-7 7",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
  close: "m6 6 12 12 M18 6 6 18",
  check: "m4 12 5 5 11-11",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  tune: "M4 18c8 0 6-12 16-12 M4 4v16h16",
  drop: "M12 2S5 10 5 15a7 7 0 0 0 14 0c0-5-7-13-7-13z",
  face: "M4 4h16v11c-2 5-5 7-8 7s-6-2-8-7z M8 10h1m6 0h1m-6 6h4",
  brush: "m10 14 8-11 3 2-8 11 M12 16c-5-5-7 0-7 2 0 1-1 2-2 3 5 0 10 0 9-5z",
  crop: "M5 2v17h17 M2 5h17v17",
  minus: "M5 12h14",
  bin: "M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15",
  more: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  palette:
    "M12 3a9 9 0 1 0 0 18c4 0 1-4 4-5h2c6-1 3-13-6-13z M7 11h.1m2-4h.1m5 0h.1m3 4h.1",
};
function paintIcons(root = document) {
  for (const holder of root.querySelectorAll("i[data-icon]")) {
    if (holder.firstChild) continue;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
      p = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    p.setAttribute("d", pictograms[holder.dataset.icon] || pictograms.sliders);
    svg.append(p);
    holder.append(svg);
  }
}
paintIcons();
