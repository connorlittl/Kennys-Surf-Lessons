# Smoke tests

Drives the real app in a headless browser against a running backend. Not a
substitute for unit tests — this is the "does it actually work end to end"
check, which for a UI is the one that catches layout and wiring bugs.

```bash
# 1. backend
cd ../../tonight && npm run reset && PORT=3111 npm start

# 2. web bundle
cd ../mobile && npm run export:web
python3 -m http.server 4400 --directory dist

# 3. drive it
cd ../ && node mobile/e2e/smoke.mjs /tmp/shots     # sign-in -> tabs
node mobile/e2e/chat.mjs /tmp/shots                # room -> send a message
```

Note: the backend holds its SQLite file open, so re-seeding requires a server
restart — otherwise it keeps reading the old, unlinked database and you will
chase phantom "no data" bugs.
