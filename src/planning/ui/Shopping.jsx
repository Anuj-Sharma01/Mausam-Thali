import { foods } from "../../data.js";
import { changeQuantity, shoppingList } from "../shoppingQuantities.js";
import { priceLabel } from "../../services.js";
import { downloadPlan } from "../../shopping.js";
import { ASSUMPTIONS } from "../../pricing.js";

export default function Shopping({
  plan,
  cart,
  setCart,
  prices,
  budget,
  source,
}) {
  const { quantities, pantry, purchased } = cart;
  const list = shoppingList(plan, {
    quantities,
    pantry,
    purchased,
    prices: prices.prices,
  });
  const items = list.groups.flatMap((g) => g.items);
  const bought = items.filter((x) => x.purchased).length;
  const set = (change) => setCart((c) => ({ ...c, ...change }));
  const change = (item, how) =>
    set({
      quantities: changeQuantity(quantities, item.name, item.grams, how),
    });
  return (
    <div className="stack">
      <section className="card stack" aria-live="polite">
        <h2>
          Total ≈ ₹<span data-total>{list.total}</span>
        </h2>
        <p>Still to buy ≈ ₹{list.remaining}</p>
        {budget > 0 && (
          <>
            <progress
              aria-label="Budget used"
              max={budget}
              value={Math.min(list.total, budget)}
            />
            <small>
              {list.total > budget
                ? "₹" + (list.total - budget) + " over your ₹" + budget
                : "₹" + (budget - list.total) + " left of ₹" + budget}
            </small>
          </>
        )}
        <p>Includes ₹{list.staples} of oil, salt and spices.</p>
        <small>
          {Object.keys(prices.prices).length
            ? Object.keys(prices.prices).length +
              " items use " +
              prices.source +
              " mandi prices; the rest are estimates."
            : "All prices are estimates. " + (prices.reason || "")}{" "}
          {ASSUMPTIONS}
        </small>
        <progress
          aria-label="Groceries collected"
          max={items.length || 1}
          value={bought}
        />
        <small>
          {bought} of {items.length} items bought
        </small>
        {Object.keys(quantities).length > 0 && (
          <button type="button" onClick={() => set({ quantities: {} })}>
            Restore planned quantities
          </button>
        )}
        <button
          type="button"
          onClick={() => downloadPlan(plan, new Set(), source, quantities)}
        >
          Download weekly plan ↓
        </button>
      </section>
      {list.groups.map((g) => (
        <section className="card stack" key={g.category}>
          <h3>{g.category}</h3>
          {g.items.map((item) => (
            <div className="pitem" key={item.name}>
              <label className="pinline">
                <input
                  type="checkbox"
                  checked={item.purchased}
                  onChange={(e) =>
                    set({
                      purchased: e.target.checked
                        ? [...purchased, item.name]
                        : purchased.filter((n) => n !== item.name),
                    })
                  }
                />
                <span>
                  {item.name}
                  <br />
                  <small lang="hi">{foods[item.name]?.hi}</small>
                  {foods[item.name] &&
                    foods[item.name].hi !== foods[item.name].mr && (
                      <small lang="mr"> · {foods[item.name].mr}</small>
                    )}
                </span>
              </label>
              <span className="pstep">
                <button
                  type="button"
                  aria-label={"Less " + item.name}
                  onClick={() => change(item, { addUnits: -1 })}
                >
                  −
                </button>
                <input
                  type="number"
                  min="0"
                  aria-label={item.name + " grams to buy"}
                  value={item.grams}
                  onChange={(e) =>
                    change(item, { grams: Number(e.target.value) })
                  }
                />
                <button
                  type="button"
                  aria-label={"More " + item.name}
                  onClick={() => change(item, { addUnits: 1 })}
                >
                  +
                </button>
              </span>
              <label className="pinline have">
                Have (g)
                <input
                  type="number"
                  min="0"
                  value={pantry[item.name] ?? ""}
                  onChange={(e) => {
                    // The pantry drives the amount again, so drop a typed quantity.
                    const { [item.name]: _, ...rest } = quantities;
                    set({
                      quantities: rest,
                      pantry: {
                        ...pantry,
                        [item.name]: Number(e.target.value),
                      },
                    });
                  }}
                />
              </label>
              <span>
                ≈ ₹{item.cost}
                <br />
                <small>
                  {priceLabel(prices.prices[item.name], prices.priceStatus)}
                </small>
              </span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
