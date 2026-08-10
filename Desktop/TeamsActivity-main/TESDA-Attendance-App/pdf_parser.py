import pdfplumber
import re

# Regex to match a time value like "07:41 AM" or "5:00 PM"
TIME_RE = re.compile(r'\b((?:0?[1-9]|1[0-2]):[0-5]\d\s*[AaPp][Mm])\b')


def _clean_time(raw: str) -> str:
    """
    Extract the first HH:MM AM/PM pattern from a raw cell value.
    Returns '-' if nothing found (absent / merged garbage).
    """
    if not raw or str(raw).strip() in ("-", "None", ""):
        return "-"
    m = TIME_RE.search(str(raw))
    if m:
        # Normalize spacing: "07:41AM" -> "07:41 AM"
        t = m.group(1).strip()
        t = re.sub(r'([0-9])([AaPp][Mm])', r'\1 \2', t).upper()
        return t
    return "-"


def extract_header_fields(pdf_path):
    """
    Extracts header information from the first page of the PDF.
    Returns dict with TVI, Program, Date, Session_Start, Session_End.
    """
    header_data = {
        "TVI": None,
        "Program": None,
        "Date": None,
        "Session_Start": None,
        "Session_End": None
    }

    with pdfplumber.open(pdf_path) as pdf:
        first_page_text = pdf.pages[0].extract_text() or ""

    if not first_page_text:
        return header_data

    # TVI name
    tvi_match = re.search(
        r"Name of TVI\s*[:\-]?\s*(.+?)(?:Date\s*[:\-]|Session Start|$)",
        first_page_text, re.IGNORECASE | re.DOTALL
    )
    if tvi_match:
        header_data["TVI"] = tvi_match.group(1).strip().split('\n')[0].strip()

    # Qualification/Program — stop before "Name of Trainer"
    prog_match = re.search(
        r"Qualification/Program\s*[:\-]?\s*(.+?)(?:Name of Trainer|$)",
        first_page_text, re.IGNORECASE | re.DOTALL
    )
    if prog_match:
        header_data["Program"] = prog_match.group(1).strip().split('\n')[0].strip()

    # Date — e.g. "Date: JUN 27, 2026"
    date_match = re.search(
        r"Date\s*[:\-]?\s*([A-Za-z]{3}\s+\d{1,2},\s*\d{4}|\d{1,2}/\d{1,2}/\d{4})",
        first_page_text, re.IGNORECASE
    )
    if date_match:
        header_data["Date"] = date_match.group(1).strip()

    # Session Start/End — "Session Start/End: 07:08 AM - 05:00 PM"
    session_match = re.search(
        r"Session\s+Start(?:/End)?\s*[:\-]?\s*"
        r"((?:0?[1-9]|1[0-2]):[0-5]\d\s*[AaPp][Mm])"
        r"\s*[-–]\s*"
        r"((?:0?[1-9]|1[0-2]):[0-5]\d\s*[AaPp][Mm])",
        first_page_text, re.IGNORECASE
    )
    if session_match:
        header_data["Session_Start"] = _clean_time(session_match.group(1))
        header_data["Session_End"]   = _clean_time(session_match.group(2))
    else:
        # Fallback: first time range found on the page
        fb = re.search(
            r"((?:0?[1-9]|1[0-2]):[0-5]\d\s*[AaPp][Mm])"
            r"\s*[-–]\s*"
            r"((?:0?[1-9]|1[0-2]):[0-5]\d\s*[AaPp][Mm])",
            first_page_text
        )
        if fb:
            header_data["Session_Start"] = _clean_time(fb.group(1))
            header_data["Session_End"]   = _clean_time(fb.group(2))

    return header_data


def extract_trainee_rows(pdf_path):
    """
    Extracts scholar attendance rows across all pages.
    Returns a list of dicts:
      [{'NAME': 'SMITH, JOHN', 'TIME IN': '08:00 AM', 'TIME OUT': '05:00 PM'}, ...]

    Handles:
    - Merged TIME OUT + DURATION column (e.g. "05:00 PM 9:0")
    - Stray watermark characters in cells
    - Multi-line addresses
    - Absent scholars (dash entries)
    """
    scholars = []

    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            tables = page.extract_tables()
            for table in tables:
                if not table or len(table) < 2:
                    continue

                # Find the header row (first row containing "NAME")
                header = None
                data_start = 0
                for ri, row in enumerate(table[:3]):
                    normalized = [
                        str(c).strip().upper().replace('\n', ' ') if c else ""
                        for c in row
                    ]
                    if any("NAME" in cell for cell in normalized):
                        header = normalized
                        data_start = ri + 1
                        break

                if header is None:
                    continue

                # Map column indices
                col_map = {}
                for idx, col in enumerate(header):
                    if "NAME" in col and "TIME" not in col:
                        col_map.setdefault("NAME", idx)
                    if "TIME IN" in col:
                        col_map["TIME IN"] = idx
                    if "TIME OUT" in col:
                        col_map["TIME OUT"] = idx

                if "NAME" not in col_map:
                    continue

                for row in table[data_start:]:
                    if not any(row):
                        continue

                    name_col = col_map["NAME"]
                    if name_col >= len(row):
                        continue

                    name_raw = str(row[name_col] or "").strip().replace('\n', ' ').strip()

                    # Skip blank, header repeats, or page-footer rows
                    if not name_raw or "NAME" in name_raw.upper():
                        continue
                    # Skip rows that are clearly not scholar names (only digits/short noise)
                    if len(name_raw) < 3:
                        continue

                    # Extract and clean times
                    time_in_raw  = ""
                    time_out_raw = ""

                    if "TIME IN" in col_map and col_map["TIME IN"] < len(row):
                        time_in_raw = str(row[col_map["TIME IN"]] or "")
                    if "TIME OUT" in col_map and col_map["TIME OUT"] < len(row):
                        time_out_raw = str(row[col_map["TIME OUT"]] or "")

                    time_in  = _clean_time(time_in_raw)
                    time_out = _clean_time(time_out_raw)

                    scholars.append({
                        "NAME": name_raw,
                        "TIME IN": time_in,
                        "TIME OUT": time_out,
                    })

    return scholars
