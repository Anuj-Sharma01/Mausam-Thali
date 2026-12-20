import { forecast } from "../aws/weather/provider.mjs";
import { labs } from "./data.js";
const configured = import.meta.env?.VITE_API_BASE || "";
export const API_BASE =
  globalThis.location?.protocol !== "file:" &&
  /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(?:\/|$)/.test(
    configured,
  )
    ? configured
    : "";
("use strict");

// AWS API Gateway + Lambda, backed by weather and air-quality feeds.

function sampleWeather() {
  return [
    [18, 62],
    [19, 73],
    [15, 212],
    [20, 55],
    [17, 86],
    [13, 90],
    [18, 68],
  ].map(([temp, aqi]) => ({
    temp,
    aqi,
    sunrise: "07:00",
    sunset: "18:00",
    hours: Array.from({ length: 24 }, (_, h) => ({
      temp:
        temp +
        [
          -3, -3, -4, -4, -4, -4, -4, -3, -2, -1, 0, 2, 4, 6, 7, 6, 4, 3, 2, 1,
          0, -1, -2, -3,
        ][h],
      code: 0,
      aqi: aqi + (h < 9 ? 10 : h > 18 ? 12 : 0),
    })),
  }));
}
// AWS API Gateway + Lambda with DynamoDB clinic records.

async function findDoctors() {
  return [
    "Deccan Family Care",
    "Kothrud Endocrine Centre",
    "Aundh Heart Clinic",
    "Baner Diabetes Care",
    "Model Colony Nutrition",
    "Shivajinagar Physio",
  ].map((name, i) => ({
    name,
    type: [
      "General physician",
      "Endocrinologist",
      "Cardiologist",
      "Diabetologist",
      "Clinical dietitian",
      "Physiotherapist",
    ][i],
    km: [3.2, 5.1, 4.3, 7.2, 2.4, 3.6][i],
  }));
}
// AWS API Gateway + Lambda issuing a 24-hour S3 presigned URL after consent.

async function shareReport() {
  return {
    link: "https://mausam.invalid/r/" + Math.random().toString(36).slice(2),
    expires: new Date(Date.now() + 86400000),
  };
}

// Strict three-column format. Reject unknown names, units, partial rows and duplicates.
// No network request, file persistence or formula evaluation.
function parseReportCSV(text) {
  const rows = text.trim().split(/\r?\n/);
  if (
    rows.shift().trim().toLowerCase() !== "test,value,unit" ||
    rows.length < 1 ||
    rows.length > labs.length
  ) {
    throw Error("Use the CSV template with one header and one to six results.");
  }
  const results = new Array(labs.length).fill(null);
  rows.forEach((row, index) => {
    const cells = row.split(",").map((cell) => cell.trim());
    const [name, raw, unit] = cells;
    const i = labs.findIndex(
      (test) => test[0].toLowerCase() === name.toLowerCase(),
    );
    if (
      cells.length !== 3 ||
      i < 0 ||
      results[i] !== null ||
      unit !== labs[i][1]
    ) {
      throw Error(
        "Check the test name, unit or duplicate on line " + (index + 2) + ".",
      );
    }
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) {
      throw Error("Enter a non-negative number on line " + (index + 2) + ".");
    }
    results[i] = Number(raw);
  });
  return results;
}

// AWS API Gateway -> Lambda -> DynamoDB. Only public Pune weather crosses this boundary.
async function getWeather(
  base = API_BASE,
  request = globalThis.fetch,
  now = Date.now(),
) {
  const offline = {
    days: sampleWeather(),
    source: "Sample",
    updated: "",
    error: "",
  };
  if (!base) return offline;
  let timer;
  try {
    let payload;
    if (base === "direct") payload = await forecast(now, request);
    else {
      const url = new URL(base.replace(/\/+$/, "") + "/weather");
      if (
        url.protocol !== "https:" &&
        !["localhost", "127.0.0.1"].includes(url.hostname)
      )
        throw Error();
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 8500);
      const response = await request(url.href, {
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      payload = await response.json();
    }
    const { days, fetchedAt, city, scale } = payload;
    const age = now - Date.parse(fetchedAt);
    if (
      !Number.isFinite(age) ||
      age < -300000 ||
      age > 10800000 ||
      city !== "Pune" ||
      scale !== "US AQI" ||
      !Array.isArray(days) ||
      days.length !== 7
    )
      throw Error();
    const clean = days.map(({ date, temp, aqi, hours, sunrise, sunset }, i) => {
      const expected = new Date(now + 19800000 + i * 86400000)
        .toISOString()
        .slice(0, 10);
      if (
        date !== expected ||
        !Number.isFinite(temp) ||
        temp < -50 ||
        temp > 60 ||
        (aqi !== null && (!Number.isFinite(aqi) || aqi < 0 || aqi > 1000))
      )
        throw Error();
      const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (
        !clock.test(sunrise) ||
        !clock.test(sunset) ||
        sunrise >= sunset ||
        !Array.isArray(hours) ||
        hours.length !== 24 ||
        hours.some(
          (h) =>
            !Number.isFinite(h.temp) ||
            h.temp < -50 ||
            h.temp > 60 ||
            !Number.isInteger(h.code) ||
            h.code < 0 ||
            h.code > 99 ||
            (h.aqi !== null &&
              (!Number.isFinite(h.aqi) || h.aqi < 0 || h.aqi > 1000)),
        )
      )
        throw Error();
      return { date, temp, aqi, hours, sunrise, sunset };
    });
    return {
      days: clean,
      source: "Open-Meteo",
      updated: new Date(fetchedAt).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
      }),
      error: "",
    };
  } catch {
    return {
      ...offline,
      error:
        "Could not verify the forecast. Showing sample weather and example routines.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export { getWeather, sampleWeather, shareReport, parseReportCSV, findDoctors };

export function priceOptions(data, now = Date.now()) {
  const { prices, status, source, expiresAt } = data;
  if (!(Date.parse(expiresAt) > now)) throw Error("Expired snapshot");
  if (status === "estimate") return { prices: {}, priceStatus: status };
  if (
    source !== "Agmarknet" ||
    !["live", "cached"].includes(status) ||
    !Object.keys(prices).length ||
    !Object.values(prices).every((p) => {
      const age = now - Date.parse(p.date + "T00:00:00+05:30");
      return (
        Number.isFinite(p.rate) &&
        p.rate > 0 &&
        p.rate < 10000 &&
        age >= 0 &&
        age < 72 * 3600000 &&
        Number.isInteger(p.marketCount) &&
        p.marketCount > 0
      );
    })
  )
    throw Error("Invalid snapshot");
  return { prices, priceStatus: status };
}

export function priceLabel(quote, status) {
  if (!quote) return "Estimated · catalogue rate";
  return (
    (status === "cached" ? "Cached" : "Live") +
    " Agmarknet wholesale · ₹" +
    quote.rate +
    "/kg · " +
    quote.date +
    " · " +
    quote.marketCount +
    (quote.marketCount === 1 ? " market" : " markets") +
    (quote.unitAssumed ? " · assumes ₹/quintal" : "") +
    " · retail margin added"
  );
}
