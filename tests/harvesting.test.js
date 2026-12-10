import { expect, test } from "@jest/globals";
import {
  allocateMachineAmount,
  hourlyAmount,
  sessionAmountsInRange,
  sessionTiming,
} from "../src/services/harvestingAmounts.js";
import { renderHarvestingBill } from "../src/services/harvestingBill.js";

const date = "2026-12-03";
const timed = (start, end) =>
  sessionTiming({
    date,
    startedAt: date + "T" + start + ":00+05:30",
    endedAt: date + "T" + end + ":00+05:30",
  });

test("charges each session by integer minutes and excludes the break", () => {
  const sessions = [timed("10:00", "13:00"), timed("13:30", "16:00")];
  expect(sessions.map((item) => item.minutes)).toEqual([180, 150]);
  expect(
    sessions.reduce(
      (total, item) => total + hourlyAmount(item.minutes, 250000),
      0,
    ),
  ).toBe(1375000);
  expect(hourlyAmount(1, 30)).toBe(1);
  expect(hourlyAmount(1, 29)).toBe(0);
});

test("reconciles the two farmers and the machine's invoiced revenue", () => {
  const farmerA = [timed("10:00", "13:00"), timed("13:30", "16:00")];
  const farmerB = timed("16:00", "18:00");
  const rate = 250000;
  const initialPayment = 100000;
  const totalA = farmerA.reduce((sum, entry) => sum + hourlyAmount(entry.minutes, rate), 0);
  const totalB = hourlyAmount(farmerB.minutes, rate);
  expect(totalA).toBe(1375000);
  expect(totalA - initialPayment).toBe(1275000);
  expect(totalB).toBe(500000);
  expect([...farmerA, farmerB].reduce((sum, entry) => sum + entry.minutes, 0)).toBe(450);
  expect(totalA + totalB).toBe(1875000);
});

test("splits overnight activity at local midnight and preserves whole paise", () => {
  const midnight = new Date("2026-12-04T00:00:00+05:30");
  const entry = {
    ...sessionTiming({
      date,
      startedAt: date + "T23:00:00+05:30",
      endedAt: "2026-12-04T01:00:00+05:30",
    }),
    amount: 101,
    commission: 25,
    wageType: "daily",
    wage: 100,
  };
  expect(sessionAmountsInRange(entry, entry.date, new Date(midnight - 1)))
    .toEqual({ minutes: 60, revenue: 50, commission: 12, wages: 100 });
  expect(sessionAmountsInRange(entry, midnight, entry.endedAt))
    .toEqual({ minutes: 60, revenue: 51, commission: 13, wages: 0 });
});

test("allocates cash, bill adjustments and balances by billed machine without losing paise", () => {
  const entries = [{ machineId: "a", amount: 300 }, { machineId: "b", amount: 200 }];
  for (const total of [101, 508, -51]) {
    const a = allocateMachineAmount(total, "a", "a", entries);
    const b = allocateMachineAmount(total, "b", "a", entries);
    expect(a + b).toBe(total);
    expect(b).not.toBe(0);
  }
  expect(allocateMachineAmount(100, "a", "a", [])).toBe(100);
  expect(allocateMachineAmount(100, "b", "a", [])).toBe(0);
});

test("allows crossing midnight and retains direct duration without inferred times", () => {
  expect(
    sessionTiming({
      date,
      startedAt: date + "T23:00:00+05:30",
      endedAt: "2026-12-04T01:15:00+05:30",
    }).minutes,
  ).toBe(135);
  expect(sessionTiming({ date, minutes: 150 })).toMatchObject({
    minutes: 150,
    startedAt: null,
    endedAt: null,
  });
});

test.each([0, -1, 1.5, "60", null])(
  "rejects invalid direct duration %s",
  (minutes) => {
    expect(() => sessionTiming({ date, minutes })).toThrow("positive duration");
  },
);

test("rejects backwards sessions and start dates outside the selected day", () => {
  expect(() => timed("13:00", "10:00")).toThrow("positive duration");
  expect(() =>
    sessionTiming({
      date,
      startedAt: "2026-12-04T00:00:00+05:30",
      endedAt: "2026-12-04T01:15:00+05:30",
    }),
  ).toThrow("work date");
});

test("renders a customer-only bill in either language and escapes record text", () => {
  const invoice = {
    number: "H-1",
    date,
    business: "<script>attack</script>",
    profile: {
      proprietor: "Example proprietor",
      address: "Example village",
      phone: "9000000000",
      devotionalHeading: "<Example heading>",
      acknowledgmentEn: "Example acknowledgment",
    },
    customer: "Farmer",
    minutes: 60,
    sessions: [
      {
        date,
        minutes: 60,
        rate: 250000,
        amount: 250000,
        commission: 50000,
        agent: "Private Name",
      },
    ],
    charges: 250000,
    total: 250000,
    discount: 0,
    additionalCharges: 0,
    advance: 100000,
    paid: 100000,
    pending: 150000,
  };
  const english = renderHarvestingBill(invoice);
  expect(english).toContain("Direct duration");
  expect(english).toContain("&lt;script&gt;attack&lt;/script&gt;");
  expect(english).toContain("&lt;Example heading&gt;");
  expect(english).toContain("Example proprietor");
  expect(english).toContain("Example acknowledgment");
  expect(english).not.toContain("Private Name");
  expect(renderHarvestingBill(invoice, "te", true)).toContain("రద్దు చేయబడింది");
});
