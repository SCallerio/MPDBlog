# script/process_bsee_wells.py
import pandas as pd
import os
import re
import sys

# High-confidence terms: a single mention is enough to flag MPD-related
# activity. Only "CHOKE" is genuinely ambiguous with production operations
# (per review of real remark text) -- everything else here, including
# "BEARING", is specific enough to drilling/MPD equipment to stand alone.
MPD_HIGH_CONFIDENCE_TERMS = [
    "MPD", "MANAGED PRESSURE DRILLING", "ROTATING CONTROL DEVICE", "RCD",
    "SEALING ELEMENT", "BEARING", "SBP", "SURFACE BACK PRESSURE",
]
MPD_AMBIGUOUS_TERMS = ["CHOKE"]


def load_table(path):
    return pd.read_csv(path, sep=',', encoding='latin1', low_memory=False)


def coerce_dates(df):
    date_cols = [col for col in df.columns if ('DATE' in col) or ('DT' in col)]
    if date_cols:
        df[date_cols] = df[date_cols].apply(pd.to_datetime, errors='coerce')
    return df


def numeric_api_key(series):
    # Merge key only -- never overwrites the real API_WELL_NUMBER column,
    # so its dtype in the exported JSON (currently plain int64) doesn't change.
    return pd.to_numeric(series, errors='coerce').astype('Int64')


def load_war_spud_and_status(war_dir):
    """mv_war_boreholes_view.txt is already one row per borehole, so this
    is a straight groupby -- no join needed. Gives the factual spud date
    (WELL_SPUD_DATE) BSEE's APD data doesn't reliably carry, plus a
    borehole status date used as a fallback end date if EOR has none."""
    path = os.path.join(war_dir, "mv_war_boreholes_view.txt")
    if not os.path.exists(path):
        print(f"Warning: WAR boreholes view not found at {path} -- ACTUAL_SPUD_DATE will be unavailable")
        return pd.DataFrame(columns=['API_WELL_NUMBER', 'ACTUAL_SPUD_DATE', 'WAR_BOREHOLE_STAT_DT'])

    print("Loading WAR boreholes view...")
    war_bh = coerce_dates(load_table(path))
    war_bh['API_WELL_NUMBER'] = numeric_api_key(war_bh['API_WELL_NUMBER'])
    return (
        war_bh.dropna(subset=['API_WELL_NUMBER'])
        .groupby('API_WELL_NUMBER')
        .agg(ACTUAL_SPUD_DATE=('WELL_SPUD_DATE', 'min'),
             WAR_BOREHOLE_STAT_DT=('BOREHOLE_STAT_DT', 'max'))
        .reset_index()
    )


def load_eor_status(eor_dir):
    """mv_eor_mainquery.txt -- the more semantically authoritative "end of
    operations" source. A well can have multiple EOR filings over its life
    (sidetracks, workovers); keep the most recent borehole status + date."""
    path = os.path.join(eor_dir, "mv_eor_mainquery.txt")
    if not os.path.exists(path):
        print(f"Warning: EOR main query not found at {path} -- ACTUAL_END_DATE will fall back to WAR only")
        return pd.DataFrame(columns=['API_WELL_NUMBER', 'EOR_BOREHOLE_STAT_DT', 'BOREHOLE_STAT'])

    print("Loading EOR main query...")
    eor = coerce_dates(load_table(path))
    eor['API_WELL_NUMBER'] = numeric_api_key(eor['API_WELL_NUMBER'])
    return (
        eor.dropna(subset=['API_WELL_NUMBER'])
        .sort_values('BOREHOLE_STAT_DT')
        .groupby('API_WELL_NUMBER')
        .agg(EOR_BOREHOLE_STAT_DT=('BOREHOLE_STAT_DT', 'last'),
             BOREHOLE_STAT=('BOREHOLE_STAT_CD', 'last'))
        .reset_index()
    )


_NEGATION_WINDOW_CHARS = 20
_NEGATION_RE = re.compile(r'\b(NO|NOT|WITHOUT|NON)\b[\s-]*$')


def _term_mentioned(term, text_upper):
    """A word-boundary match for `term` that isn't immediately preceded by a
    negator ("no MPD equipment", "not RCD-equipped") -- remark text
    routinely denies MPD use in the same breath it names the term."""
    pattern = re.compile(r'\b' + re.escape(term) + r'\b')
    for m in pattern.finditer(text_upper):
        window = text_upper[max(0, m.start() - _NEGATION_WINDOW_CHARS):m.start()]
        if not _NEGATION_RE.search(window):
            return True
    return False


def detect_mpd(text):
    text_upper = str(text).upper()
    high_matches = [t for t in MPD_HIGH_CONFIDENCE_TERMS if _term_mentioned(t, text_upper)]
    if not high_matches:
        return False, ''
    ambiguous_matches = [t for t in MPD_AMBIGUOUS_TERMS if _term_mentioned(t, text_upper)]
    return True, ', '.join(high_matches + ambiguous_matches)


def load_mpd_mentions(war_dir):
    """mv_war_main_prop_remark.txt (SN_WAR, TEXT_REMARK) has no well
    identifier of its own -- join through mv_war_main.txt (SN_WAR ->
    API_WELL_NUMBER) first, then keyword-scan the concatenated remarks
    per well. This is a keyword heuristic, not NLP disambiguation."""
    main_path = os.path.join(war_dir, "mv_war_main.txt")
    remarks_path = os.path.join(war_dir, "mv_war_main_prop_remark.txt")
    if not (os.path.exists(main_path) and os.path.exists(remarks_path)):
        print(f"Warning: WAR main/remarks not found under {war_dir} -- MPD_MENTIONED will be unavailable")
        return pd.DataFrame(columns=['API_WELL_NUMBER', 'MPD_MENTIONED', 'MPD_KEYWORDS_MATCHED'])

    print("Loading WAR remarks for MPD-mention detection...")
    war_main_keys = load_table(main_path)[['SN_WAR', 'API_WELL_NUMBER']].copy()
    war_main_keys['API_WELL_NUMBER'] = numeric_api_key(war_main_keys['API_WELL_NUMBER'])

    remarks = load_table(remarks_path).merge(war_main_keys, on='SN_WAR', how='inner')
    remarks_by_well = (
        remarks.dropna(subset=['API_WELL_NUMBER'])
        .groupby('API_WELL_NUMBER')['TEXT_REMARK']
        .apply(lambda texts: ' '.join(str(t) for t in texts if pd.notna(t)))
        .reset_index()
    )

    detection = remarks_by_well['TEXT_REMARK'].apply(detect_mpd)
    remarks_by_well['MPD_MENTIONED'] = detection.apply(lambda r: r[0])
    remarks_by_well['MPD_KEYWORDS_MATCHED'] = detection.apply(lambda r: r[1])
    return remarks_by_well[['API_WELL_NUMBER', 'MPD_MENTIONED', 'MPD_KEYWORDS_MATCHED']]


def merge_on_api_well_number(left, right):
    """Merges `right` (indexed by API_WELL_NUMBER) onto `left` via a
    disposable numeric key, so `left`'s own API_WELL_NUMBER column is
    never touched (dtype/values stay exactly as before this script ran)."""
    right = right.rename(columns={'API_WELL_NUMBER': '_API_KEY'})
    left = left.copy()
    left['_API_KEY'] = numeric_api_key(left['API_WELL_NUMBER'])
    merged = left.merge(right, on='_API_KEY', how='left')
    return merged.drop(columns=['_API_KEY'])


def main():
    raw_dir = "data/raw/eWellAPDRawData"
    main_file = os.path.join(raw_dir, "mv_apd_main.txt")  # Common filename; adjust if needed

    if not os.path.exists(main_file):
        print(f"Error: Main APD file not found at {main_file}")
        print("Available files:", os.listdir(raw_dir))
        sys.exit(1)

    print("Loading APD data...")
    # Use sep='|' since it's pipe-delimited
    APD = pd.read_csv(main_file, sep=',', encoding='latin1', low_memory=False)

    # Convert all columns containing 'DATE' or 'DT' to datetime
    date_cols = [col for col in APD.columns if ('DATE' in col) or ('DT' in col)]
    print(f"Converting {len(date_cols)} date columns to datetime...")
    APD[date_cols] = APD[date_cols].apply(pd.to_datetime, errors='coerce')

    # --- Factual activity dates (WAR) + crosscheck end date (EOR), and
    # MPD-mention detection (WAR remarks) -- additive columns on the same
    # APD records, merged before the trailing-12-months filter below. ---
    war_dir = "data/raw/eWellWARRawData"
    eor_dir = "data/raw/eWellEORRawData"

    war_agg = load_war_spud_and_status(war_dir)
    eor_agg = load_eor_status(eor_dir)
    mpd_agg = load_mpd_mentions(war_dir)

    APD = merge_on_api_well_number(APD, war_agg)
    APD = merge_on_api_well_number(APD, eor_agg)
    APD = merge_on_api_well_number(APD, mpd_agg)

    # EOR is the more semantically authoritative "end of operations" source
    # (falls back to WAR's own borehole status date when a well has no EOR
    # filing yet) -- a genuine two-source crosscheck, not a single lookup.
    APD['ACTUAL_END_DATE'] = APD['EOR_BOREHOLE_STAT_DT'].combine_first(APD['WAR_BOREHOLE_STAT_DT'])
    APD = APD.drop(columns=['EOR_BOREHOLE_STAT_DT', 'WAR_BOREHOLE_STAT_DT'])

    APD['MPD_MENTIONED'] = APD['MPD_MENTIONED'].fillna(False)
    APD['MPD_KEYWORDS_MATCHED'] = APD['MPD_KEYWORDS_MATCHED'].fillna('')

    # Filter for wells approved on or after January 1, 2025
    print("Filtering for last 12 months-approved wells...")
    # Filter Only wells from the last 12 months from now
    current_date = pd.Timestamp.now()
    date_12_months_ago = current_date - pd.DateOffset(months=12)

    date_mask = (APD['APD_STATUS_DT'] > date_12_months_ago)
    # date_mask = APD['APD_STATUS_DT'] >= pd.to_datetime('2025-01-01')
    APD_2025 = APD[date_mask].copy()

    print(f"Found {len(APD_2025):,} wells approved in the last 12 months.")

    new_well_mask = APD_2025['PERMIT_TYPE'].isin(['New Well', 'Revised New Well'])
    if new_well_mask.any():
        spud_match_rate = APD_2025.loc[new_well_mask, 'ACTUAL_SPUD_DATE'].notna().mean() * 100
        print(f"ACTUAL_SPUD_DATE match rate among New Well permits: {spud_match_rate:.1f}%")
    if len(APD_2025):
        mpd_rate = APD_2025['MPD_MENTIONED'].mean() * 100
        print(f"MPD mention rate among last-12-months wells: {mpd_rate:.1f}%")

    # Save as JSON instead of CSV
    output_dir = "data/processed"
    os.makedirs(output_dir, exist_ok=True)
    output_path = os.path.join(output_dir, "gom_2025_wells.json")

    # orient='records' → perfect for JavaScript: array of objects
    APD_2025.to_json(output_path, orient='records', date_format='iso', force_ascii=False)

    print(f"Saved filtered BSEE wells as JSON to {output_path}")
    print(f"   -> {len(APD_2025):,} wells ready for web plotting")

    # Optional: Print summary
    if not APD_2025.empty:
        print("\nSample of 2025 wells:")
        print(APD_2025[['WELL_NAME', 'API_WELL_NUMBER', 'BUS_ASC_NAME', 'APD_STATUS_DT', 'WATER_DEPTH',
                         'ACTUAL_SPUD_DATE', 'ACTUAL_END_DATE', 'MPD_MENTIONED']].head())


if __name__ == "__main__":
    main()
