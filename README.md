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
