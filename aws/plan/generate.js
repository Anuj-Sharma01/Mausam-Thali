// Seasonal foods and a festive recipe from Nova Lite. Sends only city, season, festival and diet.
import { foods } from "./core/src/data.js";
import { getCity } from "./core/src/planning/cities.js";
import {
  allowedFestivals,
  festivalMenus,
} from "./core/src/planning/festivals.js";
import { regionFoods } from "./core/src/planning/regionalFoods.js";
import { callTool, modelId } from "./bedrock.js";
import { sharedCache } from "./cache.js";
import {
  eligible,
  recipeSchema,
  safeRecipe,
  safeText,
  textRules,
} from "./guard.js";

const produce = Object.keys(foods).filter((n) =>
  ["Vegetables", "Fruit"].includes(foods[n].category),
);
// A date inside each season, to read the rules table.
const sampleDate = {
  winter: "2026-01-15",
  summer: "2026-04-15",
  monsoon: "2026-07-15",
  transitional: "2026-10-15",
};

export async function generateRegionalAndFestive({
  city,
  season,
  festivalId = "",
  diet,
  exclude = [],
  blockedFoods = [],
  bedrock,
  cache = sharedCache,
  now,
}) {
  const place = getCity(city);
  const banned = new Set([...exclude, ...blockedFoods]);
  const table = regionFoods(city, sampleDate[season]);
  const fallback = {
    available: null,
    inSeason: table
      ? produce.filter((n) => table.available.includes(n) && !banned.has(n))
      : [],
    festival: null,
    source: "fallback-rules",
  };
  if (!table) return fallback;
  const festival = allowedFestivals(city).includes(festivalId)
    ? festivalId
    : "";
  const pantry = Object.keys(foods).filter((n) => eligible(n, diet, new Set()));
  const prompt = [
    "City: " + place.name + ", India. Season: " + season + ".",
    "List the vegetables and fruits from this list that are in season and easy to buy there: " +
      produce.join(", ") +
      ".",
    festival &&
      "Also give one small traditional " +
        festivalMenus[festival].label +
        " dish for a " +
        diet +
        " eater, as cooked there, with a short recipe and a one-line nutrition note. Ingredient list: " +
        pantry.join(", ") +
        ". " +
        textRules,
  ]
    .filter(Boolean)
    .join("\n");
  const schema = {
    type: "object",
    properties: {
      inSeason: { type: "array", items: { type: "string", enum: produce } },
      ...(festival && {
        dish: {
          type: "object",
          properties: {
            name: { type: "string" },
            nutritionNote: { type: "string" },
            ...recipeSchema(pantry),
          },
          required: [
            "name",
            "ingredients",
            "steps",
            "prepMinutes",
            "nutritionNote",
          ],
        },
      }),
    },
    required: festival ? ["inSeason", "dish"] : ["inSeason"],
  };
  function check(value, avoid = banned) {
    const list = value?.inSeason;
    if (
      !Array.isArray(list) ||
      list.length < 8 ||
      !list.every((n) => produce.includes(n))
    )
      return null;
    const available = [...new Set(list)];
    let safe = null;
    if (festival) {
      const dish = value.dish;
      const recipe = safeRecipe(dish, diet, avoid);
      if (
        !recipe ||
        !safeText(dish.name, 60, recipe.ingredients) ||
        !safeText(dish.nutritionNote, 200, recipe.ingredients)
      )
        return null;
      safe = {
        name: dish.name,
        ...recipe,
        nutritionNote: dish.nutritionNote,
      };
    }
    return {
      available,
      inSeason: available.filter((n) => !avoid.has(n)),
      festival: safe,
      source: "model",
      modelId: modelId(),
    };
  }
  // Stays unset when a recent failure or rejected answer is being waited out.
  let modelError;
  const result = await cache(
    ["gen", city.toLowerCase(), season, festival, diet].join("#"),
    () =>
      callTool(prompt, schema, {
        ...bedrock,
        onError: (name) => (modelError = name),
      }),
    check,
    { now, storable: (value) => check(value, new Set()) },
  );
  return (
    result ?? { ...fallback, modelError: modelError ?? "UnusableOrCoolingDown" }
  );
}
