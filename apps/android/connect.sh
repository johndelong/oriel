#!/usr/bin/env bash
# Reconnects adb to a paired device over Wi-Fi. Wireless debugging picks a new
# port at every boot, so try mDNS discovery first, then scan the device's
# ephemeral port range for the one that answers as adb.
#
#   ./connect.sh <device-ip>
set -euo pipefail

host="${1:?usage: connect.sh <device-ip>}"
adb="${ADB:-$(command -v adb || echo "${ANDROID_HOME:-}/platform-tools/adb")}"

if "$adb" devices | grep -q "^$host:[0-9]*[[:space:]]*device$"; then
  "$adb" devices | grep "^$host:"
  exit 0
fi

service=$("$adb" mdns services | awk -v h="$host" '$0 ~ /_adb-tls-connect/ && index($0, h":") { print $NF; exit }')
if [[ -n "$service" ]]; then
  "$adb" connect "$service"
  exit 0
fi

echo "mDNS found nothing; scanning $host for the adb port..."
open_ports=$(seq 32768 60999 | xargs -P 256 -I{} sh -c "nc -z -w 1 $host {} 2>/dev/null && echo {}" || true)
for port in $open_ports; do
  "$adb" connect "$host:$port" >/dev/null 2>&1 || true
  # Other services also accept the TCP connection; only adb comes up as "device".
  sleep 1
  if [[ "$("$adb" -s "$host:$port" get-state 2>/dev/null)" == "device" ]]; then
    echo "connected to $host:$port"
    exit 0
  fi
  "$adb" disconnect "$host:$port" >/dev/null 2>&1 || true
done

echo "No adb port found. Check that Wireless debugging is on." >&2
exit 1
