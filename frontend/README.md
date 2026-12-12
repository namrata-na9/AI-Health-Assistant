# Front-end (her side of the app)

Mobile web prototype (~390px wide), React + TypeScript + Vite, styled with the Coinbase Design System (CDS). Runs on mock data; the check-in can also talk to the FastAPI backend (live voice).

## Run it

```bash
cd frontend
npm install
npm run dev
```

Then open the address it prints (usually http://localhost:5173). In the browser's dev tools, switch to a phone size to see it as intended.

## Where things are

| What | Where |
|---|---|
| Mock data (Maya, a made-up persona) | `src/data/maya.json` |
| Data shape (the engineer's agent should match it) | `src/data/types.ts` |
| Check the mock data follows our rules | `npm run check:data` |
| When Home suggests "worth mentioning to your doctor" **[needs clinician check]** | `src/config/insightRules.ts` |
| Theme (colors, fonts, sizes) | `src/theme.ts` |
| Fake API (swap for the real agent later) | `src/services/health.ts` |
| Screens | `src/screens/` |

## Notes

- Needs Node.js 22+ (Vite 8). React is pinned to 18 because CDS and framer-motion 10 require it.
- Live voice needs the backend and the repo-root `.env`; without them the check-in plays a recorded replay. See the root [README](../README.md).
- Never put API keys in front-end code. Calls to AI providers belong on the server.
