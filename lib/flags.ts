/** Bandery: nazwa do UI i MID (pierwsze 3 cyfry MMSI) do generatora danych przykładowych. */
export const FLAGS: Record<string, { name: string; mid: number }> = {
  PL: { name: "Poland", mid: 261 }, DE: { name: "Germany", mid: 211 }, DK: { name: "Denmark", mid: 219 },
  SE: { name: "Sweden", mid: 265 }, FI: { name: "Finland", mid: 230 }, EE: { name: "Estonia", mid: 276 },
  LV: { name: "Latvia", mid: 275 }, LT: { name: "Lithuania", mid: 277 }, NL: { name: "Netherlands", mid: 244 },
  MT: { name: "Malta", mid: 248 }, PA: { name: "Panama", mid: 352 }, LR: { name: "Liberia", mid: 636 },
  MH: { name: "Marshall Islands", mid: 538 }, CY: { name: "Cyprus", mid: 209 }, AG: { name: "Antigua and Barbuda", mid: 305 },
  PT: { name: "Portugal", mid: 263 }, NO: { name: "Norway", mid: 257 }, BS: { name: "Bahamas", mid: 311 },
  CK: { name: "Cook Islands", mid: 518 }, TG: { name: "Togo", mid: 671 }, KM: { name: "Comoros", mid: 616 },
  GA: { name: "Gabon", mid: 626 },
};
