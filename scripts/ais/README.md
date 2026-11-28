# Rejestrator AIS na Raspberry Pi

aisstream.io nie przechowuje historii: mamy tylko to, co sami nagramy. Rejestrator działa na Pi jako usługa systemd, więc wznawia się po zerwaniu połączenia, po awarii procesu i po restarcie Pi.

## 1. Klucz
Załóż konto na https://aisstream.io i wygeneruj klucz API.

## 2. Wgranie na Pi
Z laptopa, w katalogu repo (zamień `pi@raspberrypi.local` na swój adres):

```bash
ssh pi@raspberrypi.local 'mkdir -p ~/vector_cassini/scripts'
rsync -a scripts/ais pi@raspberrypi.local:~/vector_cassini/scripts/
```

Na Pi:

```bash
cd ~/vector_cassini
echo 'AISSTREAM_API_KEY=twój_klucz' > .env.local
bash scripts/ais/install_raspi.sh
```

## 3. Sprawdzenie
```bash
journalctl -u ais-recorder -f          # co 5 min: msg/s, liczba statków, wolne miejsce
cat ~/vector_cassini/data/ais/raw/status.json
```
Jeśli w logu po minucie nie widać wiadomości, sprawdź klucz (`aisstream error: ...`).

Szybki test bez usługi: `.venv/bin/python scripts/ais/record_ais.py --duration 60`.

## 4. Pliki
```
data/ais/raw/2026-11-28/ais_20261128T13.jsonl.part   bieżąca godzina (UTC)
data/ais/raw/2026-11-28/ais_20261128T12.jsonl.gz     zamknięte godziny
data/ais/raw/status.json
```
Każda linia to `{"rx": czas odbioru UTC, "msg": surowa wiadomość aisstream}`. Zapis jest bezstratny, a filtrowanie i czyszczenie robi dopiero pipeline.

## 5. Ściąganie danych na laptopa
```bash
rsync -av --exclude '*.part' --exclude '*.tmp' \
  pi@raspberrypi.local:~/vector_cassini/data/ais/raw/ data/ais/raw/
```
Polecenie można powtarzać: za każdym razem dociąga tylko nowe, zamknięte godziny.

## Uwagi
- **Zegar:** Pi nie ma baterii RTC, a czas odbioru `rx` pochodzi z zegara systemowego. Instalator włącza NTP; sprawdź wynik poleceniem `timedatectl`.
- **Karta SD:** zapis jest buforowany i trafia na dysk co 5 s. Przy dłuższym nagrywaniu lepiej użyć dysku USB, np. ustawiając w usłudze `--out /mnt/usb/ais`.
- **Miejsce:** zapotrzebowanie oszacuj ze `status.json` (msg/s × ok. 400 B, a gzip zmniejsza to ok. 8–10 razy). Gdy zostaje mniej niż 500 MB, w logu pojawia się ostrzeżenie.
- **Zasięg:** aisstream.io zbiera dane z naziemnych odbiorników wolontariuszy, więc pokrycie Bałtyku jest nierówne. Pełny ruch w danym miejscu nie jest gwarantowany.
- **Dostępność:** usługa jest darmowa i bez gwarancji, więc przerwy się zdarzają. Liczbę rozłączeń pokazuje `status.json` (`disconnects`); przerwy są widoczne w danych jako luki w `rx`.
