// The week plan for the app's real profile, report and restrictions, with locks and undo.
import { useEffect, useRef, useState } from "react";
import { accept, emptyHistory, undo, undoBlocker } from "../history.js";
import { lockKey, lockOf } from "../replan.js";
import { requestPlan } from "./api.js";

export function usePlanner({
  ready,
  feed,
  days,
  city,
  profile,
  values,
  swaps,
  options,
  safety,
  flagged,
}) {
  const [history, setHistory] = useState(emptyHistory);
  // Dishes the user pinned, by date and meal.
  const [locks, setLocks] = useState({});
  const [released, setReleased] = useState([]);
  // Inputs of the plan on screen, sent back so the next one can explain its changes.
  const shown = useRef(null);
  const { diet, goal } = profile;
  const health = JSON.stringify(profile.health ?? {});
  const { budget, festival, general, prices, nutrition } = options;
  const exclude = options.exclude.join();
  const ranges = JSON.stringify(options.ranges);
  const rules = { diet, exclude: options.exclude, flagged };
  const live = ready && feed.city === city;

  useEffect(() => {
    // A forecast still loading for a new city keeps the old plan to compare with.
    if (ready && !live) return;
    if (!ready) {
      // Missing or unconfirmed inputs: nothing earlier may be shown or compared.
      shown.current = null;
      setHistory(emptyHistory);
      return;
    }
    let active = true;
    requestPlan({
      safety,
      profile: { diet, goal, city, health: profile.health },
      values,
      days,
      swaps,
      options: {
        budget,
        festival,
        // Sent only when true, so a not-yet-redeployed planner still accepts requests.
        ...(general && { general }),
        exclude: options.exclude,
        ranges: options.ranges,
      },
      device: { prices, nutrition },
      previous: shown.current,
      locks,
    })
      .then((next) => {
        if (!active) return;
        if (next.released) {
          setReleased(next.released);
          setLocks((old) => {
            const kept = { ...old };
            for (const { key } of next.released) delete kept[key];
            return kept;
          });
        }
        const entry = {
          ...next,
          city,
          inputs: next.suppressed
            ? null
            : {
                city,
                days,
                festival,
                ...(next.diff && { prices: next.diff.snapshot.prices }),
              },
          fetchedAt: feed.fetchedAt,
        };
        setHistory((old) => {
          const state = accept(old, entry, rules);
          // The next comparison starts from the plan actually on screen.
          shown.current = state.current.inputs;
          return state;
        });
      })
      .catch((error) => {
        console.warn(
          JSON.stringify({ event: "plan", stage: "failed", name: error.name }),
        );
        if (active)
          setHistory((old) => ({
            ...old,
            notice: "Could not re-plan, so your last plan is kept.",
          }));
      });
    return () => {
      active = false;
    };
  }, [
    ready,
    live,
    days,
    city,
    diet,
    goal,
    health,
    values,
    swaps,
    budget,
    festival,
    general,
    exclude,
    ranges,
    prices,
    nutrition,
    locks,
  ]);

  const current = live && history.current?.city === city && history.current;
  const blocker = current && undoBlocker(history, rules, locks, days);
  return {
    result: current || null,
    notice: history.notice,
    canUndo: Boolean(history.previous) && !blocker,
    undoHint: history.previous ? blocker : "",
    undo() {
      shown.current = history.previous.inputs;
      setHistory(undo);
    },
    locks,
    released,
    toggleLock(date, meal) {
      const key = lockKey(date, meal.key);
      setReleased([]);
      setLocks(({ [key]: found, ...rest }) =>
        found ? rest : { ...rest, [key]: lockOf(meal) },
      );
    },
  };
}
