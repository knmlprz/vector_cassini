#!/usr/bin/env bash
# Instaluje rejestrator AIS jako usługę systemd na Raspberry Pi (Raspberry Pi OS / Debian).
# Uruchom z katalogu repo:  bash scripts/ais/install_raspi.sh
set -euo pipefail

DIR="$(cd "$(dirname "$0")/../.." && pwd)"
USER_NAME="$(id -un)"
cd "$DIR"

if [ ! -f .env.local ] || ! grep -q '^AISSTREAM_API_KEY=.\+' .env.local; then
  echo "Brak klucza. Utwórz $DIR/.env.local z linią:  AISSTREAM_API_KEY=twój_klucz" >&2
  exit 1
fi
chmod 600 .env.local

sudo apt-get update -qq
sudo apt-get install -y -qq python3-venv
python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q "websockets>=13"

# zegar UTC musi być poprawny (Pi nie ma baterii RTC)
sudo timedatectl set-ntp true || true

sed -e "s#__USER__#${USER_NAME}#g" -e "s#__DIR__#${DIR}#g" scripts/ais/ais-recorder.service \
  | sudo tee /etc/systemd/system/ais-recorder.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now ais-recorder.service

echo
echo "Gotowe. Sprawdzenie:"
echo "  systemctl status ais-recorder"
echo "  journalctl -u ais-recorder -f"
echo "  cat $DIR/data/ais/raw/status.json"
