# Economy Atlas — Phase 0 · Data Audit

**Audit date:** 2026-12-07. **Method:** every endpoint probed live this day (curl + official pages/release notes). Claims marked ✓ were observed directly; secondary claims cite their source. No version, year, or license below is assumed — each was checked.

## Verdict summary

| Layer | Source | Status | Latest vintage | Data years | Access | License | Role |
|---|---|---|---|---|---|---|---|
| Macro | World Bank WDI | ✓ live | updated 2026-11-11 | GDP/pop 1960–2024/25 | open API, no key | free, attribution (WB data T&U) | **Primary**: GDP, population, sector VA |
| Macro | IMF WEO | ✓ live | Oct 2026 ed. (2026-10-13) | history + forecasts to 2031 | open datamapper API | free, attribution | cross-checks + forecast layer |
| Trade | UN Comtrade | ✓ live | API v1 | — | public preview no key; full API free key; Premium paid | UN terms | verification + code lists |
| Trade | **BACI (CEPII)** | ✓ live | **v202601** (2026-01-22) | 1995–2024 | bulk CSV zips, no registration | **Etalab Open Licence 2.0** (any use, attribution) | **Primary trade source** |
| Trade-in-VA | OECD TiVA / ICIO | ✓ live | TiVA 2026 ed.; ICIO 2025 ed. | 1995–2024 (84 economies, 50 activities) | Data Explorer / bulk | OECD T&C (free; verify commercial) | supply-chain semantics, IO cross-check |
| IO | **EXIOBASE** | ✓ live | **v3.11.2** (2026-09-30) | 1995–2024 files | Zenodo bulk | **v3.9+: CC-BY-SA-NC derivative (non-commercial)**; v3.8: CC BY-SA 4.0; commercial licenses "in development" | **Primary global IO — license decision needed** |
| IO | Eora2 | ✓ live | 20261108T201533 (Nov 2026) | national tables to 2024 | storefront purchase | paid for web/app; academic = papers only, ≤200 raw points, no redistribution | **excluded from MVP** (license); optional paid cross-check |
| IO (hist.) | WIOD | discontinued | 2016 release (final) | 2000–2014, 43 countries, 56 industries | GGDC/Dataverse | academic | historical reference only |
| IO (nat.) | BEA / Eurostat / ONS | ✓ live | — | national, annual | BEA API free key; Eurostat/ONS bulk | public stats terms | L3 refinement (US/EU/UK) |
| Labor | ILOSTAT | ✓ live (API moved) | ILOEST methodology Jan 2026 | modelled est. to 2025 | sdmx.ilo.org/rest + rplumber.ilo.org | free, attribution | **Primary labor layer** |
| Occupations | O*NET | ✓ live | **31.0** (production) | ~1,000 occupations (O*NET-SOC 2019) | free download | free (USDOL/ETA), attribution | US detail: tasks, skills, wages |
| Occupations | ESCO | ✓ live | **v1.2.1** (2025-12-22) | 3,039 occupations, ISCO-08-based | free EU download | EU reuse rules, attribution | EU taxonomy + official ISCO crosswalk |
| Firms | GLEIF LEI | ✓ live | golden copy 2026-12-06 (daily) | 3,518,728 records; **3,247,498 ACTIVE** ✓ | open API no key + golden copy | free, attribution | entity graph + Level-2 ownership; **no sector field** |
| Finance (Ph4) | BIS / COFER / UNCTAD / WB remittances | ✓ bis → data.bis.org | — | — | portals | various | Phase 4 |

## 1. Macro & national accounts

### World Bank WDI — primary (GDP, population, sector value added)
- Live ✓: `api.worldbank.org/v2`, HTTP 200; `NY.GDP.MKTP.CD` 2024: **266 reporting entities** (incl. aggregates), `lastupdated 2026-11-11` ✓; `per_page=300` single-page OK ✓. Intermittent 30s timeouts observed on multi-page fetches → pipeline must cache + retry.
- 2024 baselines observed ✓: **World (WLD) = $111.67 trn**; USA = $29.298 trn; CHN = $18.730 trn; DEU = $4.686 trn; JPN = $4.190 trn; IND = $3.761 trn. Population 2024: 265/266 entities non-null ✓. (Exact country-vs-aggregate split to be pinned via WDI country metadata in the adapter.)
- Sector value added (current US$) confirmed live ✓: `NV.AGR.TOTL.CD`, `NV.IND.MANF.CD`, `NV.SRV.TOTL.CD` return data for CHN/DEU/IND 2022–2023 (e.g. DEU manufacturing 2023 = $864.09 bn; CHN agriculture 2023 = $1.259 trn; IND services 2023 = $1.666 trn). Data360 lists `NV.AGR.TOTL.CD` at 1960–2025, 206 economies.
- **Gap observed ✓:** USA returns `null` for NV.* sector series 2022–2023 → US sector detail must come from BEA tables, not WDI.
- PPP conversion factors: WDI `PA.NUS.*` series (codes pinned in adapter; not re-verified this audit).
- License: World Bank data terms of use — free with attribution; API keyless, rate-limited.

### IMF WEO — cross-checks + forecasts
- WEO **October 2026** edition published 2026-10-13 ✓ ("Resilience Under Strain, Urgent Choices"). Datamapper API live ✓: `NGDPD` = 229 entities, series to **2031** (history + projections), nominal USD bn (USA 2030 = $38.6 trn projection ✓).
- Use: published world/country totals for acceptance checks (mission §9.1), growth rates, forecast layer (visually flagged as projections, never mixed with history).
- License: IMF — free with attribution.

## 2. Trade

### BACI (CEPII) — primary trade source
- **v202601**, released 2026-01-22 ✓; updated every January ✓; data through **2024** in all HS revisions ✓ (HS92: 1995–2024; HS96: 1996–2024; HS02: 2002–2024; HS07: 2007–2024; HS12: 2012–2024; HS17: 2017–2024; HS22: 2022–2024).
- Coverage ✓: ~200 countries, ~5,000 HS 6-digit products; values in thousands of current USD + quantities in metric tons; **only strictly positive flows recorded**.
- Download confirmed ✓: `https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_HS17_V202601.zip` → HTTP 200, 794,583,540 bytes; all 7 revision zips linked from the CEPII page ✓. No registration.
- License: **Etalab Open Licence 2.0** — any use authorized with source attribution ✓. Compatible with public deployment.
- Caveats (CEPII FAQ ✓): country codes inherited from Comtrade (mapping file provided; e.g. 490 "Asia n.e.s." ≈ TW proxy); CIF→FOB harmonization applied (reconciled exports/imports); **2024 is provisional** and may be revised; do not mix BACI versions within a time series.

### UN Comtrade — raw source / verification
- Public preview endpoint live **without a key** ✓ (`/public/v1/preview/C/A/HS` returned 2023 US data; observed ~500-record cap).
- Full API: free registration → subscription key (`Ocp-Apim-Subscription-Key`) ✓; Premium (paid) for bulk downloads/large queries ✓.
- Role: verify BACI against published totals; commodity code lists. Pipeline consumes BACI (cleaned, reconciled) per brief.

### OECD TiVA / ICIO — trade in value added
- **TiVA 2026 edition** ✓: 84 economies, 50 economic activities (ISIC-based), **1995–2024** (OECD country notes PDF). Access via OECD Data Explorer (.Stat SDMX) + bulk files.
- **ICIO** (Inter-Country Input-Output) tables: 2025 edition exists ✓ — independent IO cross-check against EXIOBASE.
- License: OECD Terms & Conditions (page live ✓) — datasets freely downloadable with attribution; **commercial redistribution terms to be verified before public deployment**.

## 3. Supply chains / input-output

### EXIOBASE — primary global IO (license decision needed)
- **v3.11.2** published 2026-09-30 ✓ (Zenodo record 23039074); annual updates now produced by the consortium + XIO Sustainability Analytics ✓; prior vintages: 3.10.2 (2026-05-13), 3.9.6 (2025-06-18).
- Coverage ✓ (Zenodo description): **44 countries (EU27 + 17 major economies) + 5 rest-of-world regions = 49 regions**; EXIOBASE-3 classification ≈ **163 industries / ~200 products** (Stadler et al. 2018; exact counts to be verified in adapter). Annual IOT files present for **1995–2024** in the v3.11.2 record ✓ (63 files; `ixi`/`pxp` price formats) — **latest years need provisionality verification** in the pipeline.
- **License (critical finding ✓):** v3.9+ is "a customized derivative of the CC-BY-SA-NC license" — **non-commercial/academic use only**; commercial licenses "under development". v3.8 was CC BY-SA 4.0. Share-alike applies to derived databases.
  → If Economy Atlas stays non-commercial: use v3.11.2 with attribution + share-alike on derived data. If commercial ambitions: pin v3.8.2 (CC BY-SA 4.0, older years) or await/negotiate the commercial license. **Decision needed.**

### Eora2 — excluded (license), optional paid cross-check
- New home `eora.org` ✓; version **20261108T201533** (Nov 2026) ✓; built from enterprise-level data (Katafuchi et al. 2025, *Nature Communications*, doi 10.1038/s41467-025-66083-2 ✓).
- Structure ✓: CIOT / IIOT / SUT tables; **common 25-sector classification** (the old Eora26 model's 26 sectors is legacy); national classifications where available (e.g. ARG 107/223, AUS 114, AUT 64, BGD 35); national tables include 2024 ✓. (`latest.json` returned empty on probe — version taken from the metadata page.)
- **License blocks our use ✓:** storefront licenses; web/app/report use requires the standard (**paid**) license; academic license limited to peer-reviewed journal papers, **≤200 raw data points per publication**, no bulk redistribution. A public interactive map would violate both.
- → Excluded from MVP. Revisit only if a standard license is budgeted.

### WIOD — discontinued
- Final release **2016** ✓ (Nov 2016): 43 countries (EU28 + 15), 56 industries, **2000–2014**; project closed; Long-run WIOD v1.1 (Mar 2022) is historical. → Historical reference only; not in the pipeline.

### National IO tables — L3 refinement
- **US BEA**: API root live ✓ (`apps.bea.gov/api/data` — free UserID key required); Use/Make tables, 400+ industries.
- **Eurostat** (NATIO, NACE Rev.2, 64 activities): portal live ✓; bulk downloads.
- **UK ONS** supply-use: portal live ✓.
- Role: refine EXIOBASE for US/EU/UK at L3 (ISIC 3–4 digit); each with its own provenance row + refresh cadence (national tables lag 2–5 years).

## 4. Labor & occupations

### ILOSTAT — primary labor layer
- **Access moved**: legacy `sdmx.ilo.int` DNS is dead ✗; current endpoints ✓: `sdmx.ilo.org/rest` (NSI Web Service v8.19.6, SDMX) + `rplumber.ilo.org` gateway (OpenAPI live ✓ — "direct access to ILOSTAT data", CSV/JSON/SDMX formats).
- `ilostat.ilo.org` returns HTTP 403 to scripted clients ✓ (bot protection) → use Rilostat/pyilostat or the rplumber gateway, not raw curl.
- Datasets ✓: **ILOEST** (ILO modelled estimates — methodological overview January 2026); sectoral employment modelled estimates **1991–2025** (ISIC sections, country × sex); **PROFILES** database with ISCO-08/ISIC detail — countries reporting only coarse ISCO/ISIC get imputed shares from income-group peers (must be flagged modelled).
- Occupation-detail reality (brief §11 confirmed): detailed ISCO×ISIC cross-classification exists mainly where labour force surveys support it; many countries have major groups only. The coverage table encodes measured vs modelled per country — this is a feature, not a bug.
- License: ILO — free with attribution.

### O*NET — US occupations
- Current production release **31.0** ✓ (onetcenter.org/db_releases); ~1,000 detailed occupations (O*NET-SOC 2019 taxonomy; web services advertise "over 900").
- Provides: tasks, skills, knowledge, work context, wage links (BLS OES), industry distribution. Free download; USDOL/ETA sponsored; attribution.
- Crosswalk O*NET-SOC → ISCO-08: maintained in `xwalk_occupation` (ILO/community mappings; confidence-flagged).

### ESCO — EU occupations
- **v1.2.1** published 2025-12-22 ✓ (minor: translation adjustments); occupations pillar = **3,039 occupations** ✓, built on ISCO-08 top four levels ✓; multilingual (25+ languages) — useful for i18n later.
- Free EU download; reuse per Commission rules (attribution). Official ESCO↔ISCO-08 mapping available → canonical crosswalk anchor.

## 5. Entities (firm layer)

### GLEIF LEI — entity graph (no financials, no sector)
- API live **without a key** ✓: `api.gleif.org/v1` — **3,518,728** total LEI records; **3,247,498** with `entity.status=ACTIVE` ✓ (2026-12-07). Golden copy published daily (`publishDate 2026-12-06` ✓).
- Record attributes ✓: `lei`, `entity` (legalName, address, jurisdiction, status, legalForm, dates), `registration`, `bic`/`mic`/`ocid`/`qcc`, `gem`, `spglobal`, `conformityFlag`.
- **Correction to the brief's assumption:** there is **no industry sector field** in LEI records ✓. The firm layer = identity + status + jurisdiction + legal form + Level-2 ownership. Sector enrichment would require external registries or estimation → flagged estimated/missing, never fabricated.
- Level-2 ownership ("who owns whom") available via API links + golden copy ✓ — coverage is **partial** (not a complete UBO register); ownership edges carry provenance + completeness flags.
- License: GLEIF data free with attribution; golden-copy download requires accepting terms ✓.

## 6. Optional later layers (Phase 4) — quick status
- **BIS locational banking statistics**: `stats.bis.org` now redirects to `data.bis.org` ✓ (live). CLT tables available there.
- **IMF COFER**: via IMF datamapper/data portal (not probed this audit; low risk).
- **UNCTAD FDI + World Bank remittances**: WDI carries personal-remittances series; UNCTAD data portal live. Verify in Phase 4.

## 7. Coverage matrix (initial pass)

| Dimension | Measured | Modelled / imputed | Missing / gaps |
|---|---|---|---|
| GDP & population | ~200 countries 1960–2024 (WDI); 229 entities to 2031 (WEO incl. forecasts) | WEO projections (flagged) | smallest states/territories |
| Sector VA (ISIC sections) | WDI NV.* (~206 economies, partial years); EXIOBASE 49 regions × ~163 ind. 1995–2024 | EXIOBASE harmonization for non-covered countries (RoW aggregates) | **US sector detail in WDI (null ✓) → BEA**; most low-income countries → RoW aggregate |
| Bilateral trade (HS6) | BACI ~200 reporters × ~5,000 products, 1995–2024 | BACI reconciliation (zero-filling, CIF→FOB) — method documented | 2024 provisional; no separate Taiwan (490 proxy ✓) |
| Trade in value added | TiVA 84 economies × 50 activities, 1995–2024 | OECD gap-filling techniques (documented) | non-OECD members, most low-income countries |
| IO coefficients | EXIOBASE 49 regions; BEA/NATIO/ONS national | EXIOBASE estimation where national tables missing | sub-national detail |
| Employment by occupation × industry | survey countries (ISCO/ISIC detail varies) | ILO modelled estimates (ILOEST) + PROFILES share imputation | many countries: major groups only |
| Wages | O*NET/BLS OES (US); ILO wage series (select countries) | — | most countries: broad groups only |
| Firms | 3.25M active LEIs: identity, status, jurisdiction, legal form | — | **no sector, no revenue; ownership partial** |

## 8. Limitations to surface (brief §11 — confirmed)

1. **IO tables lag**: EXIOBASE files exist through 2024 but latest years need provisionality checks; TiVA through 2024; national tables lag 2–5 years. Proposed MVP reference year: **2023** (full-layer overlap); slider 1995–2024 with per-layer availability in the coverage view.
2. **Occupation granularity varies wildly** by country; ISCO unit-group (4-digit) detail is survey-dependent; many countries have major groups only → the coverage view is mandatory, not optional.
3. **Firm layer**: no revenue, no sector (GLEIF), partial ownership. Entity graph only.
4. **License constraints**: EXIOBASE NC (v3.9+), Eora2 paid, Comtrade full-API registration, OECD commercial terms to verify. The free-and-attribution backbone: BACI (Etalab 2.0), WDI, IMF, ILO, GLEIF, O*NET, ESCO.
5. **Data quality**: BACI 2024 provisional; WDI intermittently slow (cache + retry); ILOSTAT blocks raw scripted access (use official tooling).

## 9. Decisions needed from user

1. **EXIOBASE license posture** (non-commercial NC path vs commercial path) — see §3.
2. **Confirm Eora2 exclusion** (license) — see §3.
3. **Visual language** option A / B / C — see `visual-language.md`.
4. **Phase 1 scope approval**: 40–60 countries ≥ 90% world GDP; ISIC 1–2 digit industries; trade + IO edges; zoom/pan/search/inspector; provenance badges; deployed URL.