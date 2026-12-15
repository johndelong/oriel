#!/usr/bin/env bash
# Reconnects adb to a paired device over Wi-Fi. Wireless debugging picks a new
# port at every boot, so try mDNS discovery first, then scan the device's
# ephemeral port range for the one that answers as adb.
#
#   ./connect.sh 192.168.1.185
set -euo pipefail

host="${1:?usage: connect.sh <device-ip>}"
adb="${ADB:-$(command -v adb || echo /opt/homebrew/share/android-commandlinetools/platform-tools/adb)}"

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
open_ports=$(seq 30000 50000 | xargs -P 256 -I{} sh -c "nc -z -G 1 $host {} 2>/dev/null && echo {}" || true)
for port in $open_ports; do
  if "$adb" connect "$host:$port" 2>&1 | grep -q "^connected"; then
    echo "connected to $host:$port"
    exit 0
  fi
done

echo "No adb port found. Check that Wireless debugging is on." >&2
exit 1
