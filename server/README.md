# Reweave team server

An optional small program that keeps one fabric library (pictures, codes and **stock status**) in step between several computers, and tells every connected Reweave app the moment something changes. No outside packages: it needs only **Node.js 18 or newer**.

## Run it

```bash
cd server
TEAM_TOKEN="a-long-secret-you-invent" DATA_DIR=./data PORT=8787 node server.mjs
```

| Setting | Meaning | Default |
| --- | --- | --- |
| `TEAM_TOKEN` | The secret every computer must send. At least 8 characters. **Required.** | — |
| `DATA_DIR` | Where the library is stored. Back this folder up. | `./data` |
| `PORT` | Port to listen on. | `8787` |
| `HOST` | Address to listen on. | `0.0.0.0` |
| `MAX_UPLOAD_MB` | Largest single upload. | `40` |

In each Reweave app: **Settings → Team sharing**, tick *Share my fabric library through a team server*, enter the server address and the token, press **Test connection**.

## Put it on the internet safely

- Serve it over **HTTPS** (put it behind a reverse proxy such as Caddy or nginx, or use a host that provides HTTPS). The team token travels in every request.
- Use a long random token, and change it if a person leaves the team. Computers with the old token stop syncing.
- Keep the `DATA_DIR` outside any public web folder.
- Keep it running with a process manager (for example `pm2 start server.mjs --name reweave` or a systemd service), or a Node.js app host.

## How it works

- Every change gets a revision number from the server, so everyone ends in the same state even if two people change a fabric at the same moment (the last change to arrive wins).
- Apps keep a local copy of the library, push their own changes, then fetch what others changed. Offline changes are sent later.
- If two people add a fabric with the same code, the server keeps the first one.
- A live event stream (`/api/v1/events`) tells apps to refresh immediately; apps also check once a minute.

## API (for the curious)

All requests except `GET /api/v1/health` need `Authorization: Bearer <token>`.

| Request | Purpose |
| --- | --- |
| `GET /api/v1/health` | Is the server running |
| `GET /api/v1/changes?since=N` | Fabrics and deletions after revision N |
| `PUT /api/v1/fabrics/:id` | Add or replace a fabric (JSON with base64 pictures) |
| `PATCH /api/v1/fabrics/:id` | Rename or change stock |
| `DELETE /api/v1/fabrics/:id` | Remove a fabric |
| `GET /api/v1/fabrics/:id/image` or `/thumb` | The pictures |
| `GET /api/v1/events` | Live change notifications (server-sent events) |
