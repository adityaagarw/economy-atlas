"""Phase 2 labor tile assembly (docs/phase2/labor-contract.md v1.0).

Builds occ.json (+ wages.json when a real ILOSTAT earnings series is present),
the labor provenance records, the labor manifest sources and the checks.json
extension. Consumes the raw ILOSTAT rows from ilo.fetch() plus the Phase-1
context (MVP set in GDP order, l2 tiles for labor_supply target validation).

Data decisions (all recorded in provenance / checks notes):
  * Reference year: the latest year ILOSTAT publishes total employment
    (SEX_T x OCU_ISCO08_TOTAL, EMP_TEMP_SEX_OCU_NB_A) for any MVP country -
    2025 on the 2026-12 access. Countries are included only if they publish
    that year; earlier-year-only countries are listed in
    occ_missing_countries, never imputed (contract: honest empties).
  * by_occ: published ISCO-08 major-group values; the residual
    (total - sum of published majors), which ILOSTAT labels "X. Not elsewhere
    classified", is folded into the largest group per the contract and
    recorded in the pid derivation + checks notes. Countries whose published
    majors are inconsistent with their total (>0.5% unexplained), or that
    publish fewer than 9 of 10 major groups, are excluded with a reason.
  * labor_supply: measured edges from EMP_TEMP_ECO_OCU_NB_A (ISCO-08 major
    x ISIC Rev.4 section), each at its country's latest published
    cross-tab year. Countries whose l2 ring uses the WDI fallback sectors
    (AGR/IND/SRV) map ILOSTAT ECO_SECTOR_AGR/IND/SER onto those nodes.
    The contract's global-share-matrix imputation is implemented but only
    fires for included countries with no cross-tab at all.
  * wages.json: ILOSTAT average monthly earnings of employees (gross
    earnings concept) by occupation in local currency and USD PPP
    (EAR_EMTA_SEX_OCU_CUR_NB_A), at each country's latest published year.
"""
from __future__ import annotations

ISCO_LABELS = {
    "0": "Armed forces",
    "1": "Managers",
    "2": "Professionals",
    "3": "Technicians and associate professionals",
    "4": "Clerical support workers",
    "5": "Service and sales workers",
    "6": "Skilled agricultural, forestry and fishery workers",
    "7": "Craft and related trades workers",
    "8": "Plant and machine operators, and assemblers",
    "9": "Elementary occupations",
}
MAJOR_CODES = [f"OCU_ISCO08_{i}" for i in range(10)]
TOTAL_CODE = "OCU_ISCO08_TOTAL"
X_CODE = "OCU_ISCO08_X"

# ILO sector aggregates -> WDI fallback l2 sector codes (contract's non-ISIC
# rings); used only for countries whose l2 tile has AGR/IND/SRV nodes.
SECTOR_MAP = {"ECO_SECTOR_AGR": "AGR", "ECO_SECTOR_IND": "IND",
              "ECO_SECTOR_SER": "SRV"}

ILO_LICENSE = ("CC BY 4.0 (ILO Open Access policy, IGDS 607, effective "
               "2023-05-03; https://www.ilo.org/rights-and-permissions) - "
               "attribution to ILOSTAT required")
ILO_SOURCE = "ILOSTAT (International Labour Organization)"
API_SNAPSHOT = "ILOSTAT API snapshot 2026-12-07 (rplumber.ilo.org, ILOSTAT API 1.1.0)"

DF_NAMES = {
    "ocu": "DF_EMP_TEMP_SEX_OCU_NB_A",
    "crosstab": "DF_EMP_TEMP_ECO_OCU_NB_A",
    "modelled": "DF_EMP_2EMP_SEX_AGE_NB_A",
    "earnings": "DF_EAR_EMTA_SEX_OCU_CUR_NB_A",
    "eco": "DF_EMP_TEMP_SEX_ECO_NB_A",
}
FLOW_DATASET = {
    "ocu": "Employment by sex and occupation (thousands), ILO-harmonized "
           "national sources, ISCO-08 major groups",
    "crosstab": "Employment by economic activity and occupation (thousands), "
                "ISCO-08 major groups x ISIC Rev.4 sections / ILO sectors",
    "modelled": "Employment by sex and age - ILO modelled estimates "
                "(Nov-2026 vintage, thousands)",
    "earnings": "Average monthly earnings of employees by sex, occupation "
                "and currency (LCU / USD / USD PPP)",
    "eco": "Employment by sex and economic activity (thousands), "
           "ISCO-08-independent sector totals",
}


def _persons(value_thousands: float) -> int:
    return int(round(value_thousands * 1000.0))


def _url(flow_key: str) -> str:
    from ilo import FLOWS, BASE
    flow_id, start, end = FLOWS[flow_key]
    return (f"{BASE}/{flow_id}/1.0?startPeriod={start}&endPeriod={end}"
            "&format=csv")


def _prov_record(flow_key: str, year, derivation: str,
                 retrieved: dict, version: str | None = None) -> dict:
    return {
        "source": ILO_SOURCE,
        "dataset": f"ILOSTAT {DF_NAMES[flow_key]} - {FLOW_DATASET[flow_key]}",
        "version": version or f"database vintage as accessed 2026-12-07; "
                              f"per-country source vintages vary (SOURCE column)",
        "year": year,
        "url": _url(flow_key),
        "license": ILO_LICENSE,
        "retrieved_at": retrieved[flow_key],
        "derivation": derivation,
    }


def build(ctx: dict, ilo: dict, l2_tiles: dict) -> dict:
    mvp: list[str] = ctx["mvp"]  # GDP order
    retrieved = ilo["retrieved"]
    l2_secs = {iso3: {n["id"].split(":")[-1] for n in t["nodes"]}
               for iso3, t in l2_tiles.items()}

    # ------------------------------------------------------------ parse flows
    occ: dict[tuple[str, str], dict[str, float]] = {}
    occ_labels: dict[str, str] = {}
    for r in ilo["ocu"]:
        if r["SEX"] != "SEX_T":
            continue
        occ.setdefault((r["REF_AREA"], r["TIME_PERIOD"]), {})[r["OCU"]] = \
            r["OBS_VALUE"]
        if r["OCU"].startswith("OCU_ISCO08_") and r.get("OCU_LABEL"):
            occ_labels[r["OCU"]] = r["OCU_LABEL"]

    crosstab: dict[tuple[str, str], dict[tuple[str, str], float]] = {}
    for r in ilo["crosstab"]:
        if not (r["ECO"].startswith("ECO_ISIC4_")
                or r["ECO"] in SECTOR_MAP):
            continue
        crosstab.setdefault((r["REF_AREA"], r["TIME_PERIOD"]), {})[
            (r["ECO"], r["OCU"])] = r["OBS_VALUE"]

    modelled: dict[tuple[str, str], float] = {}
    for r in ilo["modelled"]:
        if r["SEX"] == "SEX_T" and r["AGE"] == "AGE_YTHADULT_YGE15":
            modelled[(r["REF_AREA"], r["TIME_PERIOD"])] = r["OBS_VALUE"]

    eco: dict[tuple[str, str], dict[str, float]] = {}
    for r in ilo["eco"]:
        if r["SEX"] == "SEX_T":
            eco.setdefault((r["REF_AREA"], r["TIME_PERIOD"]), {})[r["ECO"]] = \
                r["OBS_VALUE"]

    earnings: dict[tuple[str, str, str, str], float] = {}
    for r in ilo["earnings"]:
        if r["SEX"] == "SEX_T":
            earnings[(r["REF_AREA"], r["OCU"], r["CUR"],
                      r["TIME_PERIOD"])] = r["OBS_VALUE"]

    # ------------------------------------------------------------ reference year
    mvp_years = {y for (c, y), d in occ.items()
                 if c in set(mvp) and TOTAL_CODE in d}
    year = int(max(mvp_years))

    # ------------------------------------------------------------ inclusion gate
    included: list[str] = []
    country_data: dict[str, dict] = {}
    missing: list[str] = []
    missing_reasons: dict[str, str] = []
    x_folds: list[str] = []
    for iso3 in mvp:
        rows_any = [y for (c, y) in occ if c == iso3]
        d = occ.get((iso3, str(year)), {})
        total = d.get(TOTAL_CODE)
        if not rows_any:
            missing_reasons.append(f"{iso3}: no ILOSTAT ISCO-08 occupation "
                                   "series")
            continue
        if total is None or total <= 0:
            latest = max(rows_any)
            missing_reasons.append(
                f"{iso3}: latest occupation year {latest} < {year}"
                + (" (publishes ISCO-88, not ISCO-08)"
                   if any(k.startswith("OCU_ISCO88")
                          for (c, y), dd in occ.items() if c == iso3
                          for k in dd) else ""))
            continue
        majors = {m: d[m] for m in MAJOR_CODES if m in d}
        if len(majors) < 9:
            missing_reasons.append(
                f"{iso3}: publishes only {len(majors)} of 10 ISCO-08 major "
                "groups")
            continue
        x = d.get(X_CODE, 0.0)
        residual = total - sum(majors.values())
        if abs(residual - x) > 0.005 * total:
            missing_reasons.append(
                f"{iso3}: published major-group sum inconsistent with total "
                f"({residual / total * 100:+.2f}% unexplained)")
            continue
        included.append(iso3)
        largest = max(majors, key=lambda m: majors[m])
        country_data[iso3] = {
            "total": total, "majors": majors, "residual": residual,
            "largest": largest, "x": x,
        }
        if x > 0.005 * total:
            x_folds.append(f"{iso3} {x / total * 100:.2f}%")

    # ------------------------------------------------------------ occ.json
    def occ_label(code: str) -> str:
        raw = occ_labels.get(f"OCU_ISCO08_{code}", "")
        prefix = f"Occupation (ISCO-08): {code}. "
        return raw[len(prefix):] if raw.startswith(prefix) else \
            ISCO_LABELS[code]

    occupations = [{"id": f"occ:{c}", "code": c, "label": occ_label(c),
                    "pid": "ilo:isco08-majors:defs"} for c in
                   [str(i) for i in range(10)]]

    countries = []
    for iso3 in included:
        cd = country_data[iso3]
        by_occ = []
        for m in MAJOR_CODES:
            if m not in cd["majors"]:
                continue
            v = cd["majors"][m]
            if m == cd["largest"]:
                v += cd["residual"]  # contract: residual into largest group
            by_occ.append({
                "occ_id": f"occ:{m[-1]}",
                "persons": _persons(v),
                "pid": f"ilo:{DF_NAMES['ocu']}:{year}:by-occ",
            })
        countries.append({
            "iso3": iso3,
            "total_persons": _persons(cd["total"]),
            "pid": f"ilo:{DF_NAMES['ocu']}:{year}:total",
            "by_occ": by_occ,
            "coverage": "ilo",
        })

    # ------------------------------------------------------------ labor_supply
    prov: dict[str, dict] = {}
    prov[f"ilo:isco08-majors:defs"] = _prov_record(
        "ocu", year,
        "ISCO-08 major-group definitions; labels as published by ILOSTAT in "
        "the flow's OCU_LABEL (codelist CL_OCU_ISCO08).", retrieved,
        version="CL_OCU_ISCO08 as served in the flow metadata, accessed "
                "2026-12-07")
    prov[f"ilo:{DF_NAMES['ocu']}:{year}:total"] = _prov_record(
        "ocu", year,
        f"SEX_T x OCU_ISCO08_TOTAL employment (thousands x 1000) for "
        f"{year}, MVP countries passing the contract's reconciliation gate.",
        retrieved)
    fold_note = ("Residual = total - sum(published majors); where ILOSTAT "
                 "publishes the X ('Not elsewhere classified') cell it equals "
                 "that cell, folded into the largest major group per "
                 "contract; per-country X shares >0.5% listed in checks "
                 "notes." if x_folds else
                 "Residual = total - sum(published majors) (rounding only), "
                 "folded into the largest major group per contract.")
    prov[f"ilo:{DF_NAMES['ocu']}:{year}:by-occ"] = _prov_record(
        "ocu", year,
        f"SEX_T x OCU_ISCO08_0..9 employment (thousands x 1000) for {year}. "
        + fold_note, retrieved)

    labor_supply: list[dict] = []
    ct_years_used: dict[str, str] = {}
    for iso3 in mvp:
        cyears = sorted({y for (c, y) in crosstab if c == iso3})
        if not cyears:
            continue
        cy = cyears[-1]
        ct_years_used[iso3] = cy
        d = crosstab[(iso3, cy)]
        secs = l2_secs.get(iso3, set())
        pid = f"ilo:{DF_NAMES['crosstab']}:{cy}:measured"
        if secs & set("ABCDEFGHJKLMNPRSTUV"):
            for eco_code in sorted({e for (e, o) in d
                                    if e.startswith("ECO_ISIC4_")}):
                sec = eco_code[len("ECO_ISIC4_"):]
                if sec not in secs or sec in ("TOTAL", "X"):
                    continue
                for m in MAJOR_CODES:
                    v = d.get((eco_code, m))
                    if v is None:
                        continue
                    labor_supply.append({
                        "source": f"occ:{m[-1]}",
                        "target": f"industry:{iso3}:{sec}",
                        "persons": _persons(v),
                        "year": int(cy),
                        "pid": pid,
                        "is_estimate": False,
                    })
        else:
            for eco_code, l2_code in SECTOR_MAP.items():
                if l2_code not in secs:
                    continue
                for m in MAJOR_CODES:
                    v = d.get((eco_code, m))
                    if v is None:
                        continue
                    labor_supply.append({
                        "source": f"occ:{m[-1]}",
                        "target": f"industry:{iso3}:{l2_code}",
                        "persons": _persons(v),
                        "year": int(cy),
                        "pid": pid,
                        "is_estimate": False,
                    })
    for cy in sorted(set(ct_years_used.values())):
        key = f"ilo:{DF_NAMES['crosstab']}:{cy}:measured"
        if key not in prov:
            mapped = sorted({i for i, y in ct_years_used.items() if y == cy
                             and not (l2_secs.get(i, set())
                                      & set("ABCDEFGHJKLMNPRSTUV"))})
            mapped_txt = (", ".join(mapped) if mapped
                          else "no fallback-ring countries")
            prov[key] = _prov_record(
                "crosstab", int(cy),
                "Measured occupation x industry employment (thousands x "
                "1000): ISCO-08 major group x ISIC Rev.4 section edges "
                "target l2 industry nodes directly; for " + mapped_txt +
                " the l2 ring uses WDI fallback sectors, so ILOSTAT "
                "ECO_SECTOR_AGR/IND/SER map onto l2 nodes AGR/IND/SRV. "
                "Each country at its latest published cross-tab year ("
                + cy + " here).", retrieved)
    labor_supply.sort(key=lambda e: (e["target"], e["source"]))

    # ------------------------------------- contract imputation (rare fallback)
    imputed_countries: list[str] = []
    imputed_skipped: list[str] = []
    need_impute = [c for c in included if c not in ct_years_used]
    if need_impute:
        # global occupation-share matrix from the latest measured cross-tab
        gyear = max({y for (c, y) in crosstab})
        num: dict[tuple[str, str], float] = {}
        den: dict[tuple[str, str], float] = {}
        for (c, y), d in crosstab.items():
            if y != gyear:
                continue
            for (eco_code, ocu), v in d.items():
                if not ocu.startswith("OCU_ISCO08_"):
                    continue
                if ocu in MAJOR_CODES:
                    num[(eco_code, ocu)] = num.get((eco_code, ocu), 0.0) + v
                    den[(eco_code, "all")] = den.get((eco_code, "all"), 0.0) + v
        share: dict[tuple[str, str], float] = {}
        for (eco_code, ocu), v in num.items():
            tot = den.get((eco_code, "all"), 0.0)
            if tot > 0:
                share[(eco_code, ocu)] = v / tot
        imp_pid = f"ilo:{DF_NAMES['crosstab']}:{gyear}:global-share-imputed"
        for iso3 in need_impute:
            d = eco.get((iso3, str(year)), {})
            secs = l2_secs.get(iso3, set())
            if secs & set("ABCDEFGHJKLMNPRSTUV"):
                pairs = [(f"ECO_ISIC4_{s}", s) for s in sorted(secs)
                         if s not in ("TOTAL", "X")]
            else:
                pairs = [(e, l2) for e, l2 in SECTOR_MAP.items()
                         if l2 in secs]
            emitted = False
            for eco_code, sec in pairs:
                sec_emp = d.get(eco_code)
                if not sec_emp:
                    continue
                for m in MAJOR_CODES:
                    sh = share.get((eco_code, m))
                    if sh is None:
                        continue
                    labor_supply.append({
                        "source": f"occ:{m[-1]}",
                        "target": f"industry:{iso3}:{sec}",
                        "persons": _persons(sec_emp * sh),
                        "year": int(year),
                        "pid": imp_pid,
                        "is_estimate": True,
                    })
                    emitted = True
            if emitted:
                imputed_countries.append(iso3)
            else:
                imputed_skipped.append(iso3)
        if imp_pid in {e["pid"] for e in labor_supply}:
            prov[imp_pid] = _prov_record(
                "crosstab", int(gyear),
                "Contract-documented imputation for included countries with "
                "no measured occupation x industry cross-tab: each country's "
                f"section-level employment (EMP_TEMP_SEX_ECO_NB_A, {year}) "
                f"times a global occupation-share matrix computed from the "
                f"{gyear} measured cross-tab (share(i|S) = sum_c emp(c,i,S) "
                "/ sum_c,i emp(c,i,S), majors-only basis). Applied to " +
                (", ".join(imputed_countries) if imputed_countries
                 else "no countries") +
                ". All such edges carry is_estimate: true.",
                retrieved)

    # ------------------------------------------------------------ wages.json
    wages_countries = []
    wage_years_used: set[str] = set()
    for iso3 in mvp:
        ppp_years = sorted({y for (r, o, c, y) in earnings
                            if r == iso3 and c == "CUR_TYPE_PPP"
                            and o == TOTAL_CODE})
        if not ppp_years:
            continue
        wy = ppp_years[-1]
        wage_years_used.add(wy)
        by_occ = []
        for m in MAJOR_CODES:
            lcu = earnings.get((iso3, m, "CUR_TYPE_LCU", wy))
            ppp = earnings.get((iso3, m, "CUR_TYPE_PPP", wy))
            if lcu is None and ppp is None:
                continue
            by_occ.append({
                "occ_id": f"occ:{m[-1]}",
                "monthly_lcu": round(lcu, 2) if lcu is not None else None,
                "monthly_usd_ppp": round(ppp, 2) if ppp is not None else None,
                "pid": f"ilo:{DF_NAMES['earnings']}:{wy}:monthly-earnings",
            })
        total_lcu = earnings.get((iso3, TOTAL_CODE, "CUR_TYPE_LCU", wy))
        total_ppp = earnings.get((iso3, TOTAL_CODE, "CUR_TYPE_PPP", wy))
        if not by_occ and total_lcu is None and total_ppp is None:
            continue
        wages_countries.append({
            "iso3": iso3,
            "year": int(wy),
            "total": {
                "monthly_lcu": round(total_lcu, 2)
                if total_lcu is not None else None,
                "monthly_usd_ppp": round(total_ppp, 2)
                if total_ppp is not None else None,
                "pid": f"ilo:{DF_NAMES['earnings']}:{wy}:monthly-earnings",
            },
            "by_occ": by_occ,
        })
    wages = None
    if wages_countries:
        wages = {
            "year": year,
            "measure": "Average monthly earnings of employees (gross "
                       "earnings concept), ILOSTAT EAR_EMTA; monthly, local "
                       "currency and USD purchasing-power-parity",
            "note": "Per-country year = latest published year for that "
                    "country (may differ across countries); null = currency "
                    "not published for that cell.",
            "countries": wages_countries,
        }
        for wy in sorted(wage_years_used):
            key = f"ilo:{DF_NAMES['earnings']}:{wy}:monthly-earnings"
            prov[key] = _prov_record(
                "earnings", int(wy),
                f"SEX_T average monthly earnings of employees by ISCO-08 "
                f"major group, {wy}; local currency (CUR_TYPE_LCU) and USD "
                "PPP (CUR_TYPE_PPP) as published by ILOSTAT. Employees "
                "scope; gross earnings concept per ILOSTAT earnings "
                "definitions.", retrieved)

    # ------------------------------------------------------------ checks block
    emp_total = sum(c["total_persons"] for c in countries)
    ilo_pub = sum(_persons(modelled[(c, str(year))]) for c in included
                  if (c, str(year)) in modelled)
    delta = round((emp_total - ilo_pub) / ilo_pub * 100.0, 4) if ilo_pub \
        else None
    missing = [c for c in mvp if c not in set(included)]
    checks_notes: list[str] = []
    checks_notes.append(
        f"occ.json.year = {year}: latest year ILOSTAT publishes total "
        "employment (EMP_TEMP_SEX_OCU_NB_A, SEX_T x OCU_ISCO08_TOTAL; "
        "ILO-harmonized national survey sources) for any MVP country. "
        "Countries are included only with data for that year; countries "
        "whose latest occupation year is earlier are listed in "
        "occ_missing_countries and never imputed (contract: honest empties).")
    if missing_reasons:
        checks_notes.append(
            "occ.json exclusions: " + "; ".join(missing_reasons) + ".")
    if x_folds:
        checks_notes.append(
            "by_occ residual folded into the largest major group (contract): "
            "equals ILOSTAT's X 'Not elsewhere classified' cell where "
            "published; per-country X share: " + ", ".join(x_folds) + ".")
    checks_notes.append(
        "employment_total_persons = sum of occ.json total_persons "
        f"({len(included)} countries, {year}); ilo_published_total_persons = "
        "ILO modelled estimates (DF_EMP_2EMP_SEX_AGE_NB_A, Nov-2026 vintage, "
        "SEX_T x age 15+) for the same countries and year. The two series "
        "differ in definition (ICLS13 harmonized national sources vs ILO "
        "modelled) and method; deviations beyond +/-5% are flagged, not "
        "errors.")
    if delta is not None and abs(delta) > 5.0:
        checks_notes.append(
            f"FLAG: employment_delta_pct = {delta}% exceeds the +/-5% "
            "target (definition/method difference between ILOSTAT "
            "harmonized national totals and ILO modelled estimates).")
    if labor_supply:
        measured_n = sum(1 for e in labor_supply if not e["is_estimate"])
        checks_notes.append(
            f"labor_supply: {len(labor_supply)} measured edges "
            f"({measured_n} measured, {len(labor_supply) - measured_n} "
            "imputed via the global-share matrix) from "
            "EMP_TEMP_ECO_OCU_NB_A at each country's latest cross-tab year; "
            "fallback-ring countries map ECO_SECTOR_AGR/IND/SER onto l2 "
            "nodes AGR/IND/SRV.")
    if imputed_skipped:
        checks_notes.append(
            "labor_supply imputation skipped (no section-level employment "
            "published): " + ", ".join(imputed_skipped) + ".")
    if wages is not None:
        checks_notes.append(
            f"wages.json: ILOSTAT average monthly earnings of employees by "
            f"ISCO-08 major group in local currency and USD PPP "
            f"(DF_EAR_EMTA_SEX_OCU_CUR_NB_A); {len(wages_countries)} MVP "
            "countries, each at its latest published year. This is a real "
            "ILOSTAT earnings series, so wages.json is included (contract: "
            "optional file).")
    else:
        checks_notes.append(
            "wages.json omitted: no ILOSTAT earnings series by occupation "
            "with usable coverage (honest empty).")

    checks_add = {
        "employment_total_persons": emp_total,
        "ilo_published_total_persons": ilo_pub,
        "employment_delta_pct": delta,
        "occ_coverage_countries": len(included),
        "occ_missing_countries": missing,
    }

    # ------------------------------------------------------------ manifest sources
    sources = []
    for key in ("ocu", "crosstab", "modelled", "earnings", "eco"):
        if key == "eco" and not need_impute:
            continue
        version = "Nov-2026 modelled-estimates vintage" if key == "modelled" \
            else API_SNAPSHOT
        sources.append({
            "source": ILO_SOURCE,
            "dataset": f"ILOSTAT {DF_NAMES[key]} - {FLOW_DATASET[key]}",
            "version": version,
            "vintage_year": int(max(wage_years_used))
            if key == "earnings" and wage_years_used else int(year),
            "url": _url(key),
            "license": ILO_LICENSE,
            "retrieved_at": retrieved[key],
        })

    out = {
        "occ": {"year": year, "occupations": occupations,
                "countries": countries, "labor_supply": labor_supply},
        "wages": wages,
        "prov": prov,
        "checks": checks_add,
        "notes": checks_notes,
        "sources": sources,
    }
    return out