# V.E.C.T.O.R. Maritime

**Vessel triage over subsea cables and pipelines in the Baltic Sea**
CASSINI Hackathon, Warsaw, 27–29 November 2026 · Challenge #3: Countering transnational crime and terrorism with space data
Repository: https://github.com/knmlprz/vector_cassini

---

## Problem

Since 2023 the Baltic Sea has seen the same pattern again and again: a merchant ship drags its anchor along the seabed and cuts critical infrastructure.

| Date | Vessel | Damage | AIS |
|---|---|---|---|
| Oct 2023 | NewNew Polar Bear | Balticconnector gas pipeline and telecom cables | on |
| Nov 2024 | Yi Peng 3 | BCS (Sweden–Lithuania) and C-Lion1 (Finland–Germany) cables | off |
| Dec 2024 | Eagle S | Estlink 2 power cable and four telecom cables | on |

Two of the three vessels had AIS switched on the whole time, so hunting for "dark vessels" alone would have missed most of these incidents. The signature is **behaviour**: slowing down over shallow water near a cable while still moving, for kilometres.

Cable and pipeline operators have no tool that answers their question: *who is over my asset right now, and is it behaving like Eagle S?* After a cut, finding the responsible vessel takes days of manual work. Repairs take weeks and cost millions. On top of that, the EU **CER Directive** requires designated critical entities to complete a risk assessment within 9 months of designation (by April 2027 for entities designated in July 2026), so operators must document vessel threats over their routes.

## Solution

V.E.C.T.O.R. Maritime is a web app that looks at maritime traffic **from the cable's point of view**, not the ship's.

- **Triage mode.** For a chosen protected asset (for example C-Lion1), the app ranks vessels operating over it by a **Cable Risk Score**. Each alert card shows the score dimensions, a plain-language rationale, the evidence tier (AIS only or confirmed by Sentinel-1 radar) and **Sensor Blind Spots** (sea state, sparse AIS, unknown depth). The operator decides: Dispatch, Defer or False alarm.
- **Forensics mode (Cable Cut Forensics).** Pick a cable, a damaged segment and a time window. The app lists every vessel that crossed that segment, ranked by anchor-drag signature, and exports an evidence report. The demo replays Eagle S over C-Lion1.
- **Tactical map.** Cables and pipelines, anchor-reach zones derived from depth, normal-traffic zones (anchorages, fairways, wind farms, port approaches), a risk heat map and clickable alerts.

The **score is transparent and reproducible**. Features are computed from AIS (speed drop against the vessel's own or the fleet baseline, distance travelled slowly over the cable buffer, heading divergence, speed jitter) and combined with anchor reach from bathymetry. Missing data is marked as missing, never set to zero. Thresholds live in a config that is **frozen and committed before validation runs**; the commit hash is visible in the app.

The app is a **static build with no backend**. The same build runs on Vercel for the demo and fully offline inside a client's network (navy, coast guard), with zero requests to the internet.

**Validation (config v1.1, frozen):**
- Scores are consistent with **2 of 3** documented incidents (reconstructed tracks): Eagle S scores 0.93 over C-Lion1, NewNew Polar Bear 0.91 over Balticconnector. Yi Peng 3 stays below the threshold (0.32), and we report that instead of tuning thresholds to fit it.
- In 20 hours of real recorded normal traffic (4,046 vessels, 18,423 episodes over assets), 5.3% of episodes cross the alert threshold. We treat all of them as false alarms (upper bound). We also report alerts per 100 km of cable per day for each asset.
- In a causal replay, 3 of 6 damaged-asset episodes trigger an alert 4–9 minutes before the reported failure. Today this is a forensics tool first, early warning second.
- Monte Carlo sensitivity (200 runs, weights ±25%, thresholds ±15%): Eagle S and NewNew Polar Bear stay consistent in 100% of runs.

The demo snapshot is **real AIS traffic**: our own aisstream.io recording of 29 November 2026, 02:00–07:00 UTC, with 3,114 vessels (AIS Class A and B) across 11 registry assets plus all other mapped Baltic cables and pipelines. Benchmark tracks are reconstructed from public reporting and labelled as such.

**Customers:** (1) cable and pipeline operators (TSOs, gas transmission, telecom, offshore wind export cables): continuous triage per protected kilometre and input for their CER risk assessment; (2) insurers and law firms: a reproducible forensic report after each cut; (3) navies, coast guards and maritime offices: an offline, EU-data-based deployment.

## Link to Challenge #3

Anchor-drag sabotage of subsea infrastructure is a textbook case of **hybrid, transnational threats**: deniable, carried out by commercial vessels under flags of convenience, in international waters, with responsibility that is hard to prove. V.E.C.T.O.R. Maritime supports the people who have to counter it:

- **Detection:** it flags vessels whose behaviour over critical assets matches past incidents, including vessels with AIS on.
- **Attribution:** after a cut it narrows down the suspects and produces evidence that is reproducible (frozen thresholds, data checksums, commit hash), suitable for investigators, insurers and courts.
- **AIS integrity:** Sentinel-1 radar is an independent check on AIS. It confirms reported positions and reveals ships that are present but not transmitting (dark vessels).
- **Sovereignty:** it runs on European open data and works offline, so sensitive data (for example as-laid cable routes) stays with the client.

The system does not prove intent and does not stop ships. It tells the operator or the authorities whom to check, with the evidence attached. Outside territorial waters, the recommended actions are: track, hail by radio, report.

## Space data used

| Data | Use in the product |
|---|---|
| **Copernicus Sentinel-1** IW GRD (CDSE catalogue; pixels from Microsoft Planetary Computer COG) | Ship-echo detection (CA-CFAR on calibrated VV backscatter with land and fixed-structure masks), matched to AIS at acquisition time. 6 scenes processed (5 from the demo days over the Gulf of Finland and the Gulf of Gdańsk, 1 from the Yi Peng 3 incident, 17.11.2024): 37 vessels confirmed by radar, 1 dark-vessel candidate for review. Radar chips appear on vessel cards. |
| **Copernicus Sentinel-2** L2A | Post-incident optical context in Forensics: an object of about 234 m, 300 m from Yi Peng 3's reported Kattegat anchorage (27.11.2024). Never used in the score. |
| **Copernicus Marine Service**, Baltic wave model | Sea state as a Sensor Blind Spot: storms mimic anchor-drag behaviour and degrade radar detection. |
| **EMODnet Bathymetry** (DTM 2024, about 115 m grid) | Anchor reach: where an anchor of a given vessel size can touch the seabed. Also the bathymetry basemap. |
| **EMODnet Human Activities** | Cable and pipeline routes; wind farms, platforms and ports as normal-traffic zones. |
| **Sentinel-2 cloudless by EOX** | Satellite basemap (online demo only, non-commercial license). |
| **Galileo OSNMA** | Target architecture: response units navigate with authenticated Galileo, so they are resistant to the GNSS spoofing the system flags in others. Not computed in the demo. |

Other sources: AIS from aisstream.io (recorded by us), HELCOM (Polish Maritime Office permits), OpenStreetMap / OpenSeaMap (anchorages, fairways, Estlink 2), TeleGeography Submarine Cable Map (schematic telecom routes, non-commercial license, demo only), Natural Earth. Full list with licenses: README.md, section "Sources".

## Libraries and tools

- **Frontend:** Next.js 16 (static export), React 19, TypeScript, Tailwind CSS 4, Leaflet; Vitest for data contract tests.
- **Data pipeline (Python):** GeoPandas, Shapely, rasterio, pyproj, NumPy, SciPy, Pillow, requests, copernicusmarine.
- **Standards and reference data:** ITU-R M.1371 (AIS codes), ITU MARS MID table (flag from MMSI).
- **Fonts:** IBM Plex Sans, JetBrains Mono (SIL OFL 1.1).

## Team

| Name | Role and contribution |
|---|---|
| Krystian Figiela | _role_ |
| _name_ | _role_ |
| _name_ | _role_ |

We are staying with the project after the hackathon. The next step is a pilot with one operator using its as-laid cable route.

## Links

- Repository: https://github.com/knmlprz/vector_cassini
- Full technical outline (Polish): `docs/VECTOR_MARITIME_zarys.md`
- Scoring engine: `docs/SCORING.md` · Validation report: `docs/VALIDATION_REPORT.md`

*Contains modified Copernicus Sentinel data (2024, 2026). E.U. Copernicus Marine Service Information.*
