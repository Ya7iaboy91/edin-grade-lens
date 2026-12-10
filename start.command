#!/bin/bash
# Double-click on a Mac: starts the dashboard in the background and opens the page.
# The server writes to server.log. Double-click stop.command to stop it.
cd "$(dirname "$0")" || exit 1
echo "Student Dashboard - starting"
echo

pause_exit () {
  echo
  read -n 1 -s -r -p "Press any key to close this window."
  echo
  exit 1
}
opener () { if command -v open >/dev/null 2>&1; then open "$1"; else xdg-open "$1" 2>/dev/null; fi; }
up () { lsof -nP -iTCP:5173 -sTCP:LISTEN >/dev/null 2>&1; }

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 was not found on this computer. Install it from https://nodejs.org/ then double-click this file again."
  pause_exit
fi
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null)
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 22 ]; then
  echo "This needs Node.js 22 or newer, and this computer has $(node -v). Install Node 22 from https://nodejs.org/ then double-click this file again."
  pause_exit
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm was not found next to Node. Reinstall Node 22 from https://nodejs.org/ (it includes npm) then double-click this file again."
  pause_exit
fi

if up; then
  opener "http://localhost:5173"
  echo "The dashboard was already running. Opened it in your browser. To stop it, double-click stop.command."
  sleep 3; exit 0
fi

if [ ! -d node_modules ]; then
  echo "First run: installing the packages. This takes a minute and needs the internet once."
  npm install || { echo "npm install failed. Read the message above."; pause_exit; }
  echo
fi

echo "Reading the course files in data/courses ..."
npm run data || { echo "The course files in data/courses/ could not be read. The message above says which file and why."; pause_exit; }
echo

rm -f server.log
nohup npm run dev > server.log 2>&1 < /dev/null &
disown 2>/dev/null
for i in $(seq 1 40); do
  up && break
  sleep 1
done
if up; then
  opener "http://localhost:5173"
  echo "The dashboard is open in your browser. To stop it, double-click stop.command."
  sleep 3
  exit 0
fi
echo "The dashboard did not start. The details are in the file server.log in this folder (last lines below)."
echo
tail -n 15 server.log 2>/dev/null
pause_exit
