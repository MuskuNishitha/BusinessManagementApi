# Business Manager API

Use the [project README](../README.md) for Atlas setup, initial administrator creation, and the end-to-end checklist.

From this directory in PowerShell:

```powershell
npm.cmd ci
npm.cmd run dev
```

The server initializes MongoDB models and indexes before listening on port 5000. Set `MONGO_URI`, `JWT_SECRET`, and optionally `PORT` in the ignored `.env`. The variables are listed in `.env.example`.

Check startup with `Invoke-RestMethod http://localhost:5000/api/health`. Request logs are in `logs/access.log`.

```powershell
npm.cmd run lint
npm.cmd test
```

Set `$env:BM_ATLAS_TEST = '1'` to also test the HTTP server against Atlas using temporary accounts and businesses. See [API.md](docs/API.md) for the endpoint contract.

## Deploy to Vercel

Set the Vercel project's Root Directory to `bm-backend` and use the Express framework preset. Add `MONGO_URI` and `JWT_SECRET` to the deployment environment, then deploy the commit containing `app.js`. Vercel loads the exported Express app, which logs to stdout and reuses the MongoDB connection within each function instance.

Open `/api/health` on the deployment URL. A `200` confirms the API initialized its MongoDB connection. A `503` with `Database unavailable.` means MongoDB initialization failed. Check the function logs and confirm the Atlas connection URI, database user, and Atlas network access for the deployment.
