#!/bin/bash
# Double-click on a Mac to stop the dashboard.
cd "$(dirname "$0")" || exit 1
PIDS=$(lsof -nP -tiTCP:5173 -sTCP:LISTEN 2>/dev/null)
if [ -n "$PIDS" ]; then
  kill $PIDS 2>/dev/null
  sleep 1
  echo "The dashboard has been stopped."
else
  echo "The dashboard was not running."
fi
sleep 3
