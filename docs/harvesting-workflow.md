# Harvesting Management walkthrough

## Run locally

Use a transaction-capable MongoDB replica set. In `bm-backend/.env`, set `MONGO_URI` to your development database and set a random `JWT_SECRET` of at least 32 characters. Omit `PORT` to use port 5000.

| Directory | Commands |
| --- | --- |
| `bm-backend` | `npm.cmd ci`, then `npm.cmd run dev` |
| `BmApp` | `npm.cmd ci`, then `npm.cmd start`. In another terminal, run `npm.cmd run android` with the emulator running. On macOS, use `npm run ios` with the iOS native prerequisites installed. |
| `bm-admin` | `npm.cmd ci`, then `npm.cmd run dev`. Open the URL printed by Vite and sign in as a platform admin. |

Check `http://localhost:5000/api/health`. The Android emulator uses `http://10.0.2.2:5000/api` in debug builds, the iOS simulator uses `http://localhost:5000/api`, and admin defaults to `http://localhost:5000/api`. If Vite needs another API origin, set `VITE_API_URL` before starting it. The mobile app needs a native rebuild after changes to printing or PDF sharing. For admin sign-in, use the existing local admin account or seed one in the development database with `npm.cmd run seed:admin` and the admin variables from the backend environment example.

For HTTP integration tests, set `BM_ATLAS_TEST=1` and `BM_TEST_MONGO_URI` to a separate, disposable test replica-set database. Run `npm.cmd test` from `bm-backend`. Both the test HTTP server and admin seed subprocess use that database.

## Screens and acceptance example

1. **More → Work Management settings.** As owner, turn on Work Management and Harvesting Management. Add the business address, proprietor, and phone under **Farmer bill details**. Add a devotional heading or acknowledgment if desired. Save settings.
2. **More → Works → Harvesting.** Select a date and add a machine at ₹2,500/hour. Select the machine and choose **Add customer work**.
3. **Add farmer work.** Search for an existing farmer or enter a new farmer's name, village, and phone. Check the default hourly rate. Choose **Remember farmer rate** to reuse it for future jobs. Tap **Save work**.
4. **Farmer work.** Tap **Add session**, set the date, and select the AM/PM start and end times. For Farmer A, save 10:00 AM–1:00 PM and 1:30 PM–4:00 PM as separate sessions. For duration-only jobs, use **Direct duration** and enter hours and minutes. Enter agent commission or operator wages on the session when applicable.
5. **Payment and bill.** Tap **Record payment or advance** and enter ₹1,000 for Farmer A using a drawer and income category. Confirm ₹13,750 total, ₹1,000 received, and ₹12,750 pending. Tap **Generate bill**, then open the preview in English or Telugu. Use **Print or save as PDF** to print or choose Save as PDF where the print service offers it. Use **Share PDF** to pass a PDF attachment to the system share sheet. On iOS the sheet can also save it to Files.
6. **Next customer.** Return to the selected date and machine, add Farmer B, and save 4:00 PM–6:00 PM. Issue Farmer B's separate bill for ₹5,000. The daily summary should show two farmers, 7h 30m, and ₹18,750 in revenue. The 30-minute break is excluded. A timed session starting exactly when another ends is valid.
7. **Farmer balance and payments.** Open this from a farmer's work. Check the current outstanding across jobs and the payment history. Collect later payments from the relevant work. The issued bill keeps its issue-date balance.
8. **Machine expenses and reports.** Record diesel, repairs, maintenance, or driver food once from the machine screen. Review the daily summary for that machine or all machines. Open **Works → Harvesting reports** in admin to review the same records and printed bills.

## Sample farmer bills

These printable HTML samples use fictional business and farmer details.

| Farmer | English | Telugu |
| --- | --- | --- |
| A | [English bill](samples/farmer-a.en.html) | [Telugu bill](samples/farmer-a.te.html) |
| B | [English bill](samples/farmer-b.en.html) | [Telugu bill](samples/farmer-b.te.html) |
