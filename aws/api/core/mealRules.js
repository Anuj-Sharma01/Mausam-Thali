import { mealTotal } from "./pricing.js";
import { kind } from "./conditions.js";
import { foods } from "./data.js";

export const slots = [
  ["Breakfast", 8, "8 AM"],
  ["Lunch", 13, "1 PM"],
  ["Snack", 16, "4 PM"],
  ["Dinner", 19, "7 PM"],
];
// Comfort preferences for the demo. These are not clinical thresholds.
const weatherNames = { cold: "Cold", rain: "Rain", hot: "Hot", mild: "Mild" };
function forecastAt(day, hour) {
  const f = day.hours?.[hour] ?? day;
  const condition = kind(f.code);
  const mode = ["rain", "storm"].includes(condition)
    ? "rain"
    : condition === "snow" || f.temp < 14
      ? "cold"
      : f.temp >= 26
        ? "hot"
        : "mild";
  return { mode, temp: f.temp, weather: weatherNames[mode] };
}

// Each row supplies three preparations. The same nutrition constraints apply to every swap.
const menu = {
  Breakfast: {
    cold: [
      ["ginger porridge", "Ginger", "Carrot"],
      ["methi chilla", "Methi", "Ginger"],
      ["masala upma", "Peas", "Onion"],
    ],
    rain: [
      ["steamed dhokla", "Ginger", "Curd"],
      ["tomato uttapam", "Tomato", "Onion"],
      ["carrot chilla", "Carrot", "Ginger"],
    ],
    hot: [
      ["curd bowl", "Curd", "Carrot"],
      ["lemon chaat", "Lemon", "Tomato"],
      ["raita bowl", "Curd", "Beetroot"],
    ],
    mild: [
      ["vegetable upma", "Carrot", "Peas"],
      ["methi thalipeeth", "Methi", "Onion"],
      ["tomato chilla", "Tomato", "Ginger"],
    ],
  },
  Lunch: {
    cold: [
      ["khichdi", "Moong", "Ginger"],
      ["dal bowl", "Masoor", "Carrot"],
      ["palak pulao", "Spinach", "Peas"],
    ],
    rain: [
      ["masala khichdi", "Moong", "Tomato"],
      ["vegetable pulao", "Peas", "Carrot"],
      ["usal bowl", "Chana", "Onion"],
    ],
    hot: [
      ["koshimbir bowl", "Curd", "Carrot"],
      ["chaat bowl", "Tomato", "Onion"],
      ["beet raita bowl", "Curd", "Beetroot"],
    ],
    mild: [
      ["thali", "Tomato", "Masoor"],
      ["pulao", "Peas", "Carrot"],
      ["mixed dal bowl", "Moong", "Masoor"],
    ],
  },
  Snack: {
    cold: [
      ["Roasted chana", "Chana"],
      ["Warm til toast", "Til", "Bajra"],
      ["Roasted peanuts", "Peanuts"],
    ],
    rain: [
      ["Steamed moong bites", "Moong", "Ginger"],
      ["Masala corn", "Corn", "Lemon"],
      ["Hot chana chaat", "Chana", "Tomato"],
    ],
    hot: [
      ["Mint fruit chaat", "Mint", "Lemon"],
      ["Cucumber koshimbir", "Cucumber", "Curd"],
      ["Plain curd bowl", "Curd"],
    ],
    mild: [
      ["Peanuts", "Peanuts"],
      ["Roasted chana", "Chana"],
      ["Almonds", "Almonds"],
    ],
  },
  Dinner: {
    cold: [
      ["ginger stew", "Ginger", "Carrot", "Moong"],
      ["palak curry", "Spinach", "Jowar"],
      ["pepper rasam bowl", "Tomato", "Rice", "Pepper"],
    ],
    rain: [
      ["tomato shorba", "Tomato", "Masoor"],
      ["masala stew", "Ginger", "Peas", "Rice"],
      ["vegetable soup", "Carrot", "Cabbage", "Moong"],
    ],
    hot: [
      ["mint rice bowl", "Mint", "Rice", "Curd"],
      ["lemon millet bowl", "Lemon", "Jowar", "Peas"],
      ["kachumber bowl", "Cucumber", "Tomato", "Chana"],
    ],
    mild: [
      ["moong soup", "Moong", "Carrot"],
      ["methi curry", "Methi", "Rice"],
      ["vegetable stir-fry", "Peas", "Cauliflower", "Jowar"],
    ],
  },
};
const grains = ["Bajra", "Jowar", "Rice"];
const portion = {
  Jaggery: 10,
  Ginger: 6,
  Flax: 10,
  Til: 12,
  Lemon: 20,
  Mint: 6,
  Pepper: 2,
  Peanuts: 25,
  Almonds: 20,
  Amla: 30,
  Onion: 40,
  Methi: 50,
  Spinach: 60,
  Curd: 100,
  Chana: 45,
  Moong: 45,
  Masoor: 45,
  Peas: 50,
  Eggs: 110,
};
export function gramsFor(item) {
  return (
    portion[item] ?? (foods[item].category === "Grains & pulses" ? 65 : 100)
  );
}

export function chooseMeal(
  profile,
  status,
  day,
  dayIndex,
  slotIndex,
  swap = 0,
) {
  const [key, hour, label] = slots[slotIndex];
  const forecast = forecastAt(day, hour);
  const { mode } = forecast;
  const index = (dayIndex + swap) % 3;
  const [dish, ...extras] = menu[key][mode][index];
  // Rotate side dishes separately from the main dish across the week.
  const rotation = Math.floor(dayIndex / 3);
  const { diet, goal } = profile;
  const hb = status.Hemoglobin === "Low",
    ldl = status.LDL === "High",
    glucose = status["Fasting glucose"] === "High";
  const b12 = status["Vitamin B12"] === "Low",
    vitD = status["Vitamin D"] === "Low";
  let base = [],
    name,
    why;
  if (key === "Breakfast") {
    const oats = ldl || goal === "Manage cholesterol";
    const grain = oats
      ? "Oats"
      : glucose
        ? "Moong"
        : ["Ragi", "Jowar", "Moong"][dayIndex % 3];
    base = [grain];
    if (oats) base.push("Flax");
    if (glucose) base.push("Moong");
    name = grain + " " + dish;
    if (rotation) {
      const side = rotation === 1 ? "Til" : "Peanuts";
      extras.push(side);
      name += " with " + side.toLowerCase();
    }
    why = oats
      ? (ldl ? "High LDL" : "Cholesterol goal") +
        " · Oats add soluble fibre. Mix in ground flax."
      : glucose
        ? "High glucose · Moong adds protein and fibre."
        : "Pair the grain or pulses with seasonal produce.";
  } else if (key === "Lunch") {
    const grain = grains[(dayIndex + (mode === "hot" ? 2 : 0)) % 3];
    const side = hb
      ? ["Methi", "Spinach", "Chana"][(index + rotation) % 3]
      : ["Rajma", "Moong", "Masoor"][(index + rotation) % 3];
    base = [grain, side];
    if (hb) base.push("Lemon");
    if (goal === "Lose weight") base.push("Cabbage");
    if (
      ![side, ...extras].some((x) =>
        ["Chana", "Moong", "Masoor", "Rajma"].includes(x),
      )
    )
      base.push("Moong");
    name = grain + " " + dish;
    if (rotation) {
      const side = rotation === 1 ? "Til" : "Peanuts";
      extras.push(side);
      name += " with " + side.toLowerCase();
    }
    why = hb
      ? "Low Hb · Squeeze lemon over the meal to help absorb plant iron."
      : status.Hemoglobin === "Missing"
        ? "Pulses provide protein and plant iron."
        : "Hb " +
          status.Hemoglobin.toLowerCase() +
          " · Pulses provide protein and plant iron.";
  } else if (key === "Snack") {
    const fruit = (
      hb ? ["Amla", "Orange", "Guava"] : ["Guava", "Orange", "Pomegranate"]
    )[(index + rotation) % 3];
    base = [fruit];
    if (b12 || goal === "Build muscle") base.push("Curd");
    if (hb || glucose)
      if (
        !extras.some((x) =>
          ["Chana", "Moong", "Peanuts", "Almonds", "Til"].includes(x),
        )
      )
        base.push("Peanuts");
    name = dish + " with " + fruit.toLowerCase();
    why = b12
      ? "Low B12 · Plain curd adds some vitamin B12."
      : glucose
        ? "High glucose · Choose whole fruit with an unsweetened side."
        : hb
          ? "Low Hb · Pair vitamin C with plant iron."
          : "Whole fruit keeps its fibre.";
  } else {
    const protein =
      diet === "Non-veg"
        ? vitD || dayIndex % 2 === 0
          ? "Fish"
          : "Chicken"
        : diet === "Eggs"
          ? "Eggs"
          : "Paneer";
    const main = vitD && diet === "Veg" ? "Mushrooms" : protein;
    base = [main];
    if (main !== protein && (dayIndex === 0 || b12 || goal === "Build muscle"))
      base.push(protein);
    name = ({ Eggs: "Egg", Mushrooms: "Mushroom" }[main] || main) + " " + dish;
    if (rotation) {
      const side = rotation === 1 ? "Bajra" : "Jowar";
      extras.push(side);
      name += " with " + side.toLowerCase() + " bhakri";
    }
    why = vitD
      ? "Low vitamin D · " +
        { Eggs: "Egg yolks", Fish: "Fish", Mushrooms: "UV-exposed mushrooms" }[
          main
        ] +
        " can supply vitamin D."
      : status["Vitamin B12"] === "Missing"
        ? protein + " provides protein."
        : "B12 " +
          status["Vitamin B12"].toLowerCase() +
          " · " +
          protein +
          " supplies protein and B12.";
  }
  const items = [...new Set([...base, ...extras])];
  const cost = mealTotal(
    items.map((x) => Math.ceil((foods[x].price * gramsFor(x)) / 1000)),
    key,
  );
  return { key, hour, label, name, why, items, cost, swap, ...forecast };
}
