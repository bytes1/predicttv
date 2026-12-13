const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

export interface ExactDecimal {
  mantissa: bigint;
  exp10: number;
}

export function parseDecimal(input: string | number): ExactDecimal {
  let raw: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw Error("Non-finite decimal");
    raw = String(input);
  } else {
    raw = input;
  }
  const match = DECIMAL_RE.exec(raw);
  if (!match) throw Error("Malformed decimal");
  const sign = match[1] === "-" ? BigInt(-1) : BigInt(1);
  const intPart = match[2];
  const fracPart = match[3] ?? "";
  const expPart = match[4] ? Number(match[4]) : 0;
  if (!Number.isSafeInteger(expPart) || Math.abs(expPart) > 100) {
    throw Error("Decimal exponent out of range");
  }
  const combined = intPart + fracPart;
  if (combined.length > 64) throw Error("Decimal precision out of range");
  let mantissa = sign * BigInt(combined);
  let exp10 = expPart - fracPart.length;
  if (mantissa === BigInt(0)) return { mantissa: BigInt(0), exp10: 0 };
  while (mantissa % BigInt(10) === BigInt(0)) {
    mantissa /= BigInt(10);
    exp10 += 1;
  }
  return { mantissa, exp10 };
}

export function compareDecimal(
  a: string | number,
  b: string | number,
): -1 | 0 | 1 {
  const da = parseDecimal(a);
  const db = parseDecimal(b);
  if (da.mantissa === BigInt(0) && db.mantissa === BigInt(0)) return 0;
  const minExp = Math.min(da.exp10, db.exp10);
  const scaleA = da.exp10 - minExp;
  const scaleB = db.exp10 - minExp;
  if (scaleA > 120 || scaleB > 120) {
    return da.mantissa < db.mantissa ? -1 : 1;
  }
  const sa = da.mantissa * BigInt(10) ** BigInt(scaleA);
  const sb = db.mantissa * BigInt(10) ** BigInt(scaleB);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function formatDecimal(mantissa: bigint, exp10: number): string {
  if (mantissa === BigInt(0)) return "0";
  const neg = mantissa < BigInt(0);
  const digits = (neg ? -mantissa : mantissa).toString();
  let text: string;
  if (exp10 >= 0) {
    text = digits + "0".repeat(exp10);
  } else {
    const split = digits.length + exp10;
    if (split > 0) {
      text = digits.slice(0, split) + "." + digits.slice(split);
    } else {
      text = "0." + "0".repeat(-split) + digits;
    }
    text = text.replace(/\.?0+$/, "");
  }
  return neg ? "-" + text : text;
}

export function fluxWattsToNanoRoundHalfUp(flux: string | number): {
  rawNano: string;
  rounded: number;
} {
  const d = parseDecimal(flux);
  if (d.mantissa <= BigInt(0) || compareDecimal(flux, "0.01") > 0) {
    throw Error("Flux out of range");
  }
  const nanoExp = d.exp10 + 9;
  const rawNano = formatDecimal(d.mantissa, nanoExp);
  let roundedBig: bigint;
  if (nanoExp >= 0) {
    roundedBig = d.mantissa * BigInt(10) ** BigInt(nanoExp);
  } else {
    const denom = BigInt(10) ** BigInt(-nanoExp);
    const q = d.mantissa / denom;
    const r = d.mantissa % denom;
    roundedBig = r * BigInt(2) >= denom ? q + BigInt(1) : q;
  }
  if (roundedBig < BigInt(1) || roundedBig > BigInt(10000000)) {
    throw Error("Rounded flux out of range");
  }
  return { rawNano, rounded: Number(roundedBig) };
}

export function compareThreshold(
  observed: string | number,
  threshold: string | number,
  comparison: ">=" | ">" | "<=" | "<",
): boolean {
  const cmp = compareDecimal(observed, threshold);
  if (comparison === ">=") return cmp >= 0;
  if (comparison === ">") return cmp > 0;
  if (comparison === "<=") return cmp <= 0;
  return cmp < 0;
}
