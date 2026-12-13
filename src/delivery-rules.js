export const RATES = [
  { z: "A", d: "0.1–4 km", r: 703 }, { z: "B", d: "4.1–8 km", r: 818 }, { z: "C", d: "8.1–12 km", r: 934 },
  { z: "D", d: "12.1–16 km", r: 1052 }, { z: "E", d: "16.1–20 km", r: 1170 }, { z: "F", d: "20.1–24 km", r: 1285 },
  { z: "G", d: "24.1–28 km", r: 1401 }, { z: "H", d: "28.1–32 km", r: 1516 }, { z: "I", d: "32.1–36 km", r: 1632 },
  { z: "J", d: "36.1–40 km", r: 1747 }, { z: "K", d: "Above 40 km", r: 1747 },
];

export function workerRateForTonnes(tonnes) {
  return tonnes < 6 ? 0 : tonnes < 10 ? 160 : 190;
}

export function deliveryTotals(tonnes, fuel, rate, workerRate = workerRateForTonnes(tonnes)) {
  const workers = tonnes * workerRate;
  const income = tonnes * rate;
  const expense = workers + fuel;
  return { rate, tonnes, workerRate, workers, fuel, income, expense, profit: income - expense };
}
