#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
RESOLUTION="${SCREEN_RESOLUTION:-1280x720x24}"
NOVNC_PORT="${NOVNC_PORT:-6080}"

# 1. Start virtual X11 framebuffer
Xvfb "${DISPLAY}" -screen 0 "${RESOLUTION}" -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 &

# Wait briefly for X display socket
for _ in $(seq 1 20); do
  if [ -e "/tmp/.X11-unix/X${DISPLAY#:}" ]; then
    break
  fi
  sleep 0.2
done

# 2. Start lightweight window manager
fluxbox >/tmp/fluxbox.log 2>&1 &

# 3. Start VNC server bound strictly to loopback (proxied via websockify)
x11vnc -display "${DISPLAY}" -localhost -forever -shared -nopw -rfbport 5900 >/tmp/x11vnc.log 2>&1 &

# 4. Bridge VNC to HTML5 noVNC WebSocket client on :6080
websockify --web=/usr/share/novnc "${NOVNC_PORT}" 127.0.0.1:5900 >/tmp/websockify.log 2>&1 &

echo "[OmniRunner Sandbox] Display ${DISPLAY} (${RESOLUTION}) + noVNC ready on :${NOVNC_PORT}"
exec "${@:-/bin/bash}"
