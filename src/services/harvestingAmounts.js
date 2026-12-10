import ApiError from "../utils/ApiError.js";
import { dateValue, dayKey } from "../utils/ledgerDate.js";
import { paise } from "./workAmounts.js";

export function sessionTiming(input) {
  const date = dateValue(input.date);
  if (!date || input.date !== dayKey(date))
    throw new ApiError(422, "Select a valid work date.");
  let startedAt = null;
  let endedAt = null;
  let minutes = input.minutes;
  if (input.startedAt != null || input.endedAt != null) {
    startedAt = dateValue(input.startedAt);
    endedAt = dateValue(input.endedAt);
    if (!startedAt || !endedAt || dayKey(startedAt) !== input.date)
      throw new ApiError(
        422,
        "Enter both times. The start must fall on the work date.",
      );
    minutes = (endedAt - startedAt) / 60000;
    if (startedAt.valueOf() % 60000 || endedAt.valueOf() % 60000)
      throw new ApiError(422, "Use whole-minute times.");
  }
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 44640)
    throw new ApiError(
      422,
      "Enter a positive duration of up to 31 days in whole minutes.",
    );
  return { date, startedAt, endedAt, minutes };
}

export function hourlyAmount(minutes, rate) {
  return paise(
    Number((BigInt(minutes) * BigInt(rate) + 30n) / 60n),
    "Calculated amount",
  );
}

function apportioned(amount, position, total) {
  return Number(BigInt(amount) * BigInt(position) / BigInt(total));
}

export function sessionAmountsInRange(entry, start, end) {
  const elapsed = value => Math.min(entry.minutes, Math.max(0,
    Math.ceil((value - entry.startedAt) / 60000),
  ));
  const from = entry.startedAt ? elapsed(start) : 0;
  const to = entry.startedAt ? elapsed(end) : entry.minutes;
  const portion = amount =>
    apportioned(amount ?? 0, to, entry.minutes) -
    apportioned(amount ?? 0, from, entry.minutes);
  return {
    minutes: to - from,
    revenue: portion(entry.amount),
    commission: portion(entry.commission),
    wages: entry.wageType === 'hourly' ? portion(entry.wage) :
      entry.date >= start && entry.date <= end ? (entry.wage ?? 0) : 0,
  };
}

export function allocateMachineAmount(amount, machineId, primaryMachine, entries) {
  if (!machineId || !amount) return amount;
  const weights = new Map();
  for (const entry of entries) {
    const machine = String(entry.machineId);
    weights.set(machine, (weights.get(machine) ?? 0n) + BigInt(entry.amount));
  }
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0n);
  if (!total) return String(machineId) === String(primaryMachine) ? amount : 0;
  let position = 0n;
  for (const [machine, weight] of [...weights].sort(([a], [b]) => a.localeCompare(b))) {
    if (machine === String(machineId)) {
      return apportioned(amount, position + weight, total) - apportioned(amount, position, total);
    }
    position += weight;
  }
  return 0;
}
