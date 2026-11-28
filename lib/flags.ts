/** Bandery: nazwa do UI i MID (pierwsze 3 cyfry MMSI) do generatora danych przykładowych. */
export const FLAGS: Record<string, { name: string; mid: number }> = {
  PL: { name: "Polska", mid: 261 }, DE: { name: "Niemcy", mid: 211 }, DK: { name: "Dania", mid: 219 },
  SE: { name: "Szwecja", mid: 265 }, FI: { name: "Finlandia", mid: 230 }, EE: { name: "Estonia", mid: 276 },
  LV: { name: "Łotwa", mid: 275 }, LT: { name: "Litwa", mid: 277 }, NL: { name: "Holandia", mid: 244 },
  MT: { name: "Malta", mid: 248 }, PA: { name: "Panama", mid: 352 }, LR: { name: "Liberia", mid: 636 },
  MH: { name: "Wyspy Marshalla", mid: 538 }, CY: { name: "Cypr", mid: 209 }, AG: { name: "Antigua i Barbuda", mid: 305 },
  PT: { name: "Portugalia", mid: 263 }, NO: { name: "Norwegia", mid: 257 }, BS: { name: "Bahamy", mid: 311 },
  CK: { name: "Wyspy Cooka", mid: 518 }, TG: { name: "Togo", mid: 671 }, KM: { name: "Komory", mid: 616 },
  GA: { name: "Gabon", mid: 626 },
};
