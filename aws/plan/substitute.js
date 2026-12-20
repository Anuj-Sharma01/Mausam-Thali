// Swap one food. Rules pick the safe candidates; the model only chooses among them.
import { foods } from "./core/src/data.js";
import { getCity } from "./core/src/planning/cities.js";
import { seasonOf } from "./core/src/planning/regionalFoods.js";
import { substituteRules } from "./core/src/planning/substituteRules.js";
import { callTool, modelId } from "./bedrock.js";
import { sharedCache } from "./cache.js";
import {
  eligible,
  recipeSchema,
  safeRecipe,
  safeText,
  textRules,
} from "./guard.js";

export async function substitute({
  food,
  pantry,
  diet,
  banned,
  city,
  bedrock,
  cache = sharedCache,
  now = Date.now(),
}) {
  const {
    date,
    candidates,
    result: rules,
  } = substituteRules({ food, pantry, diet, banned, city, now });
  if (!candidates.length) return rules;
  const ingredients = Object.keys(foods).filter((n) =>
    eligible(n, diet, banned),
  );
  const place = getCity(city)?.name ?? "India";
  const prompt = [
    "Replace " +
      food +
      " in a home-cooked Indian meal in " +
      place +
      ", " +
      seasonOf(date) +
      " season, for a " +
      diet +
      " eater.",
    "Choose the best substitute from: " + candidates.join(", ") + ".",
    "Give a one-sentence reason and a short practical recipe using it. Ingredient list: " +
      ingredients.join(", ") +
      ".",
    textRules,
  ].join("\n");
  const schema = {
    type: "object",
    properties: {
      substitute: { type: "string", enum: candidates },
      reason: { type: "string" },
      ...recipeSchema(ingredients),
    },
    required: ["substitute", "reason", "ingredients", "steps", "prepMinutes"],
  };
  function check(value) {
    const recipe = safeRecipe(value, diet, banned);
    if (
      !recipe ||
      !candidates.includes(value.substitute) ||
      !recipe.ingredients.includes(value.substitute) ||
      // The reason may name the food being replaced.
      !safeText(value.reason, 200, [...recipe.ingredients, food])
    )
      return null;
    return {
      substitute: value.substitute,
      recipe,
      reason: value.reason,
      source: "model",
      modelId: modelId(),
    };
  }
  let modelError;
  const result = await cache(
    // The model sees what is excluded (through the ingredient list), so it is part of the key.
    [
      "sub",
      food,
      place,
      seasonOf(date),
      diet,
      ...candidates,
      "not",
      ...[...banned].sort(),
    ].join("#"),
    () =>
      callTool(prompt, schema, {
        ...bedrock,
        onError: (name) => (modelError = name),
      }),
    check,
    { now },
  );
  return (
    result ?? {
      ...rules,
      source: "fallback-rules",
      modelError: modelError ?? "UnusableOrCoolingDown",
    }
  );
}
