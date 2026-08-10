from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
import os
import yaml
import json
import openpyxl
import io
from collections import defaultdict
import tempfile
import shutil
import dateutil.parser
from rapidfuzz import fuzz, process as fuzz_process

from pdf_parser import extract_header_fields, extract_trainee_rows
from hours_calculator import calculate_credited_hours

app = FastAPI(title="TESDA Attendance API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Config & Path Helpers ────────────────────────────────────────────────────

def load_config():
    try:
        with open("config.yaml", "r") as f:
            return yaml.safe_load(f)
    except FileNotFoundError:
        return {"trackers_root": "Attendance-Trackers", "fuzzy_match_threshold": 70}

def get_sf_path(batch: str, subfolder: str) -> str:
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    return os.path.join(root, batch, subfolder)

# ─── Tracker Helpers ──────────────────────────────────────────────────────────

def trainee_key(t: dict) -> str:
    """Generate a stable unique key for a trainee dict {last, first, middle, ext}."""
    return f"{t.get('last','').strip()}|{t.get('first','').strip()}|{t.get('middle','').strip()}|{t.get('ext','').strip()}"

def sort_trainees(trainees: list) -> list:
    """Sort trainees alphabetically by last name, then first name."""
    return sorted(trainees, key=lambda t: (t.get('last', '').upper(), t.get('first', '').upper()))

def default_tracker() -> dict:
    return {
        "metadata": {
            "tvi": "",
            "qualification": "",
            "training_date": "",
            "entrep_date": "N/A"
        },
        "trainees": [],
        "dates": [],
        "hours": {}
    }

def load_tracker(sf_path: str) -> dict:
    tracker_file = os.path.join(sf_path, "tracker.json")
    if os.path.exists(tracker_file):
        with open(tracker_file, "r", encoding="utf-8") as f:
            data = json.load(f)
            # Migrate old string-based trainees to new object format
            if data.get("trainees") and isinstance(data["trainees"][0], str):
                new_trainees = []
                new_hours = {}
                for name in data["trainees"]:
                    t = parse_name_parts(name)
                    new_trainees.append(t)
                    key = trainee_key(t)
                    if name in data.get("hours", {}):
                        new_hours[key] = data["hours"][name]
                data["trainees"] = new_trainees
                data["hours"] = new_hours
            if "metadata" not in data:
                data["metadata"] = default_tracker()["metadata"]
            return data
    return default_tracker()

def save_tracker(sf_path: str, tracker: dict):
    with open(os.path.join(sf_path, "tracker.json"), "w", encoding="utf-8") as f:
        json.dump(tracker, f, indent=2, ensure_ascii=False)

def parse_name_parts(full_name: str) -> dict:
    """
    Parse a combined name string (e.g. 'ACOT, CHAIM NOAH BALDOMERO')
    into {last, first, middle, ext}.
    """
    name = full_name.strip().upper()
    if ',' in name:
        parts = name.split(',', 1)
        last = parts[0].strip()
        rest = parts[1].strip().split()
        first = rest[0] if rest else ""
        middle = " ".join(rest[1:]) if len(rest) > 1 else ""
    else:
        # No comma - assume first word is last name
        parts = name.split()
        last = parts[0] if parts else ""
        first = parts[1] if len(parts) > 1 else ""
        middle = " ".join(parts[2:]) if len(parts) > 2 else ""
    return {"last": last, "first": first, "middle": middle, "ext": ""}

def normalize_name(name: str) -> str:
    return name.upper().replace(",", "").replace(".", "").replace("  ", " ").strip()

def full_name_from_parts(t: dict) -> str:
    parts = [t.get("last", ""), t.get("first", ""), t.get("middle", ""), t.get("ext", "")]
    return " ".join(p for p in parts if p).strip()

def fuzzy_match_trainee(pdf_name: str, roster: list, threshold: int = 70):
    """
    roster is a list of {last, first, middle, ext} dicts.
    Returns the matched dict or None.
    """
    if not roster:
        return None
    pdf_norm = normalize_name(pdf_name)
    candidates = [normalize_name(full_name_from_parts(t)) for t in roster]
    result = fuzz_process.extractOne(pdf_norm, candidates, scorer=fuzz.token_sort_ratio)
    if result and result[1] >= threshold:
        return roster[result[2]]
    return None

def get_folder_schedule(sf_path: str) -> dict:
    schedule_file = os.path.join(sf_path, "schedule.json")
    defaults = {
        "rounding": 0.5,
        "auto_insert": True,
        "weekday": {
            "session_start": "17:00",
            "session_end": "21:00",
            "break_start": "19:00",
            "break_end": "20:00",
            "no_break": True
        },
        "weekend": {
            "session_start": "08:00",
            "session_end": "17:00",
            "break_start": "12:00",
            "break_end": "13:00",
            "no_break": False
        }
    }
    if os.path.exists(schedule_file):
        try:
            with open(schedule_file, "r") as f:
                saved = json.load(f)
                defaults.update(saved)
        except:
            pass
    return defaults

def fmt_date_col(date_str: str) -> str:
    """Format '2026-05-09' as '09-May-26'."""
    try:
        dt = dateutil.parser.parse(date_str)
        return dt.strftime("%d-%b-%y")
    except:
        return date_str

# ─── Batches ─────────────────────────────────────────────────────────────────

@app.get("/api/batches")
def list_batches():
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    if not os.path.exists(root):
        os.makedirs(root, exist_ok=True)
        return []
    return [d for d in os.listdir(root) if os.path.isdir(os.path.join(root, d))]

class CreateBatchRequest(BaseModel):
    name: str

@app.post("/api/batches")
def create_batch(req: CreateBatchRequest):
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    path = os.path.join(root, req.name)
    if not os.path.exists(path):
        os.makedirs(path)
        os.makedirs(os.path.join(path, "Artificial Intelligence (AI) Prompting for Automation Level III"), exist_ok=True)
        os.makedirs(os.path.join(path, "Data collection and annotation level II"), exist_ok=True)
    return {"message": "Success", "path": path}

@app.delete("/api/batches/{batch}")
def delete_batch(batch: str):
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    path = os.path.join(root, batch)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Batch not found")
    shutil.rmtree(path)
    return {"message": f"Batch '{batch}' deleted successfully"}

# ─── Subfolders ──────────────────────────────────────────────────────────────

@app.get("/api/batches/{batch}/subfolders")
def list_subfolders(batch: str):
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    base = os.path.join(root, batch)
    if not os.path.exists(base):
        raise HTTPException(status_code=404, detail="Batch not found")

    result = []
    for sf in [d for d in os.listdir(base) if os.path.isdir(os.path.join(base, d))]:
        sf_path = os.path.join(base, sf)
        schedule = get_folder_schedule(sf_path)
        tracker = load_tracker(sf_path)
        result.append({
            "name": sf,
            "schedule": schedule,
            "trainee_count": len(tracker.get("trainees", [])),
            "date_count": len(tracker.get("dates", []))
        })
    return result

class CreateSubfolderRequest(BaseModel):
    name: str

@app.post("/api/batches/{batch}/subfolders")
def create_subfolder(batch: str, req: CreateSubfolderRequest):
    config = load_config()
    root = config.get("trackers_root", "Attendance-Trackers")
    base = os.path.join(root, batch)
    if not os.path.exists(base):
        raise HTTPException(status_code=404, detail="Batch not found")
    os.makedirs(os.path.join(base, req.name), exist_ok=True)
    return {"message": f"Created {req.name} successfully"}

# ─── Schedule ────────────────────────────────────────────────────────────────

class DaySchedule(BaseModel):
    session_start: str
    session_end: str
    break_start: str
    break_end: str
    no_break: bool = False

class UpdateScheduleRequest(BaseModel):
    rounding: float
    auto_insert: bool
    weekday: DaySchedule
    weekend: DaySchedule

@app.post("/api/batches/{batch}/subfolders/{subfolder}/schedule")
def update_schedule(batch: str, subfolder: str, req: UpdateScheduleRequest):
    sf_path = get_sf_path(batch, subfolder)
    if not os.path.exists(sf_path):
        raise HTTPException(status_code=404, detail="Subfolder not found")
    with open(os.path.join(sf_path, "schedule.json"), "w") as f:
        json.dump(req.dict(), f, indent=4)
    return {"message": "Schedule updated"}

# ─── Tracker (Spreadsheet) ───────────────────────────────────────────────────

@app.get("/api/batches/{batch}/subfolders/{subfolder}/tracker")
def get_tracker(batch: str, subfolder: str):
    sf_path = get_sf_path(batch, subfolder)
    if not os.path.exists(sf_path):
        raise HTTPException(status_code=404, detail="Subfolder not found")
    return load_tracker(sf_path)

class TraineeData(BaseModel):
    last: str
    first: str
    middle: str = ""
    ext: str = ""

@app.post("/api/batches/{batch}/subfolders/{subfolder}/tracker/trainees")
def add_trainee(batch: str, subfolder: str, req: TraineeData):
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    t = {"last": req.last.strip().upper(), "first": req.first.strip().upper(),
         "middle": req.middle.strip().upper(), "ext": req.ext.strip().upper()}
    key = trainee_key(t)
    existing_keys = [trainee_key(x) for x in tracker["trainees"]]
    if key not in existing_keys:
        tracker["trainees"].append(t)
        if key not in tracker["hours"]:
            tracker["hours"][key] = {}
    tracker["trainees"] = sort_trainees(tracker["trainees"])
    save_tracker(sf_path, tracker)
    return tracker

@app.delete("/api/batches/{batch}/subfolders/{subfolder}/tracker/trainees")
def remove_trainee(batch: str, subfolder: str, last: str, first: str, middle: str = "", ext: str = ""):
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    key = trainee_key({"last": last, "first": first, "middle": middle, "ext": ext})
    tracker["trainees"] = [t for t in tracker["trainees"] if trainee_key(t) != key]
    tracker["hours"].pop(key, None)
    save_tracker(sf_path, tracker)
    return tracker

@app.delete("/api/batches/{batch}/subfolders/{subfolder}/tracker/dates")
def remove_date(batch: str, subfolder: str, date: str):
    """Remove an entire date column and all its hours data."""
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    tracker["dates"] = [d for d in tracker["dates"] if d != date]
    for key in tracker["hours"]:
        tracker["hours"][key].pop(date, None)
    save_tracker(sf_path, tracker)
    return tracker

class UpdateCellRequest(BaseModel):
    trainee_key: str
    date: str
    hours: Optional[float] = None

@app.put("/api/batches/{batch}/subfolders/{subfolder}/tracker/cell")
def update_cell(batch: str, subfolder: str, req: UpdateCellRequest):
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    if req.trainee_key not in tracker["hours"]:
        tracker["hours"][req.trainee_key] = {}
    if req.hours is None:
        tracker["hours"][req.trainee_key].pop(req.date, None)
    else:
        tracker["hours"][req.trainee_key][req.date] = req.hours
    save_tracker(sf_path, tracker)
    return tracker

class UpdateMetadataRequest(BaseModel):
    tvi: str = ""
    qualification: str = ""
    training_date: str = ""
    entrep_date: str = "N/A"

@app.put("/api/batches/{batch}/subfolders/{subfolder}/tracker/metadata")
def update_metadata(batch: str, subfolder: str, req: UpdateMetadataRequest):
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    tracker["metadata"] = req.dict()
    save_tracker(sf_path, tracker)
    return tracker

@app.get("/api/batches/{batch}/subfolders/{subfolder}/tracker/export")
def export_tracker(batch: str, subfolder: str):
    sf_path = get_sf_path(batch, subfolder)
    tracker = load_tracker(sf_path)
    meta = tracker.get("metadata", {})
    dates = tracker.get("dates", [])
    trainees = tracker.get("trainees", [])

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = subfolder[:31]

    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side, numbers
    hdr_font = Font(bold=True)
    label_font = Font(bold=True)
    thin = Side(style="thin", color="BBBBBB")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    # ── Header block ──
    ws.cell(row=1, column=1, value="TVI:").font = label_font
    ws.cell(row=1, column=2, value=meta.get("tvi", ""))
    ws.cell(row=2, column=1, value="QUALIFICATION :").font = label_font
    ws.cell(row=2, column=2, value=meta.get("qualification", ""))
    ws.cell(row=3, column=1, value="TRAINING DATE :").font = label_font
    ws.cell(row=3, column=2, value=meta.get("training_date", ""))
    ws.cell(row=4, column=1, value="ENTREP DATE:").font = label_font
    ws.cell(row=4, column=2, value=meta.get("entrep_date", "N/A"))

    # ── Column headers (row 7) ──
    HDR_ROW = 7
    header_fill = PatternFill("solid", fgColor="2E4057")
    date_fill   = PatternFill("solid", fgColor="F4A460")

    col_headers = ["", "LAST NAME", "FIRST NAME", "MIDDLE NAME", "EXT"]
    for c, hdr in enumerate(col_headers, start=1):
        cell = ws.cell(row=HDR_ROW, column=c, value=hdr)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border

    ws.column_dimensions["A"].width = 4
    ws.column_dimensions["B"].width = 18
    ws.column_dimensions["C"].width = 18
    ws.column_dimensions["D"].width = 18
    ws.column_dimensions["E"].width = 6

    for d_idx, date in enumerate(dates):
        col = 6 + d_idx
        cell = ws.cell(row=HDR_ROW, column=col, value=fmt_date_col(date))
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = date_fill
        cell.alignment = Alignment(horizontal="center")
        cell.border = border
        col_letter = ws.cell(row=HDR_ROW, column=col).column_letter
        ws.column_dimensions[col_letter].width = 12

    total_col = 6 + len(dates)
    total_cell = ws.cell(row=HDR_ROW, column=total_col, value="TOTAL")
    total_cell.font = Font(bold=True, color="FFFFFF")
    total_cell.fill = header_fill
    total_cell.alignment = Alignment(horizontal="center")
    total_cell.border = border
    ws.column_dimensions[total_cell.column_letter].width = 10

    # ── Data rows ──
    alt_fill = PatternFill("solid", fgColor="F8F8FF")
    for r_idx, t in enumerate(trainees, start=1):
        row = HDR_ROW + r_idx
        key = trainee_key(t)
        fill = alt_fill if r_idx % 2 == 0 else None

        ws.cell(row=row, column=1, value=r_idx).alignment = Alignment(horizontal="center")
        for c, field in [(2, "last"), (3, "first"), (4, "middle"), (5, "ext")]:
            cell = ws.cell(row=row, column=c, value=t.get(field, ""))
            if fill: cell.fill = fill
            cell.border = border

        total = 0.0
        for d_idx, date in enumerate(dates):
            col = 6 + d_idx
            h = tracker.get("hours", {}).get(key, {}).get(date)
            cell = ws.cell(row=row, column=col, value=h if h is not None else "")
            cell.alignment = Alignment(horizontal="center")
            if fill: cell.fill = fill
            cell.border = border
            if h: total += h

        tc = ws.cell(row=row, column=total_col, value=round(total, 2))
        tc.font = Font(bold=True)
        tc.alignment = Alignment(horizontal="center")
        if fill: tc.fill = fill
        tc.border = border

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    safe = "".join(c for c in subfolder if c.isalnum() or c in " -_")[:50]
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe}.xlsx"'}
    )

# ─── Process PDFs ─────────────────────────────────────────────────────────────

@app.post("/api/process")
async def process_pdfs(
    files: List[UploadFile] = File(...),
    batch_folder: str = Form(...),
    subfolder: str = Form(...),
    threshold: int = Form(70)
):
    sf_path = get_sf_path(batch_folder, subfolder)
    if not os.path.exists(sf_path):
        raise HTTPException(status_code=400, detail="Subfolder does not exist")

    schedule = get_folder_schedule(sf_path)
    tracker = load_tracker(sf_path)
    roster = list(tracker.get("trainees", []))
    seen_upload_keys = set()

    preview_data = []

    def add_seen_trainee(name: str):
        name_parts = parse_name_parts(name)
        if not name_parts.get("last") or not name_parts.get("first"):
            return None

        trainee = {
            "last": name_parts.get("last", ""),
            "first": name_parts.get("first", ""),
            "middle": name_parts.get("middle", ""),
            "ext": name_parts.get("ext", "")
        }
        trainee_key_value = trainee_key(trainee)
        if not any(trainee_key(existing) == trainee_key_value for existing in roster):
            roster.append(trainee)
        seen_upload_keys.add(trainee_key_value)
        return next(existing for existing in roster if trainee_key(existing) == trainee_key_value)

    for file in files:
        temp_dir = tempfile.mkdtemp()
        temp_pdf = os.path.join(temp_dir, file.filename)
        with open(temp_pdf, "wb") as f:
            f.write(await file.read())

        header = extract_header_fields(temp_pdf)
        date_str = header.get("Date")

        try:
            dt = dateutil.parser.parse(date_str) if date_str else None
            is_weekend = dt.weekday() >= 5 if dt else False
            date_key = dt.strftime("%Y-%m-%d") if dt else (date_str or "unknown")
            date_display = fmt_date_col(date_key) if dt else (date_str or "Unknown")
        except:
            dt = None
            is_weekend = False
            date_key = date_str or "unknown"
            date_display = date_str or "Unknown"

        day_sched = schedule["weekend"] if is_weekend else schedule["weekday"]
        rounding = float(schedule.get("rounding", 0.5))
        no_break = day_sched.get("no_break", False)
        b_start = day_sched["session_start"] if no_break else day_sched["break_start"]
        b_end   = day_sched["session_start"] if no_break else day_sched["break_end"]

        trainees_from_pdf = extract_trainee_rows(temp_pdf)

        for t in trainees_from_pdf:
            hrs = calculate_credited_hours(
                t["TIME IN"], t["TIME OUT"],
                day_sched["session_start"], day_sched["session_end"],
                b_start, b_end, rounding
            )
            matched = fuzzy_match_trainee(t["NAME"], roster, threshold)
            match_source = "existing_roster"
            if matched is None:
                matched = add_seen_trainee(t["NAME"])
                match_source = "current_upload" if matched and trainee_key(matched) in seen_upload_keys else "new_trainee"
            elif matched and trainee_key(matched) in seen_upload_keys:
                match_source = "current_upload"
            # Parse the PDF name into parts for auto-add
            name_parts = parse_name_parts(t["NAME"])

            preview_data.append({
                "pdf_file": file.filename,
                "date": date_key,
                "date_display": date_display,
                "is_weekend": is_weekend,
                "trainee_pdf": t["NAME"],
                "trainee_matched": matched,           # dict or None
                "trainee_key": trainee_key(matched) if matched else None,
                "match_source": match_source,
                "name_parts": name_parts,             # for auto-add
                "hours": hrs,
                "batch_folder": batch_folder,
                "subfolder": subfolder,
                "is_new_trainee": matched is None,
                "is_new_date": date_key not in tracker.get("dates", [])
            })

        try:
            shutil.rmtree(temp_dir)
        except:
            pass

    return preview_data

# ─── Apply ───────────────────────────────────────────────────────────────────

class ApplyDataRequest(BaseModel):
    data: List[Dict[str, Any]]

@app.post("/api/apply")
def apply_changes(req: ApplyDataRequest):
    if not req.data:
        return {"message": "No data to apply"}

    groups = defaultdict(list)
    for row in req.data:
        key = (row.get("batch_folder", ""), row.get("subfolder", ""))
        groups[key].append(row)

    for (batch_folder, subfolder), rows in groups.items():
        if not batch_folder or not subfolder:
            continue
        sf_path = get_sf_path(batch_folder, subfolder)
        tracker = load_tracker(sf_path)

        for row in rows:
            date = row.get("date")
            hours = row.get("hours")
            if not date or hours is None:
                continue

            # Determine trainee: use matched or auto-add from name_parts
            if row.get("trainee_key") and row.get("trainee_matched"):
                tkey = row["trainee_key"]
                # Ensure trainee is in roster (shouldn't be missing, but just in case)
                existing_keys = [trainee_key(t) for t in tracker["trainees"]]
                if tkey not in existing_keys:
                    tracker["trainees"].append(row["trainee_matched"])
            elif row.get("name_parts"):
                # Auto-add unmatched trainee from PDF
                np = row["name_parts"]
                t_obj = {"last": np.get("last",""), "first": np.get("first",""),
                          "middle": np.get("middle",""), "ext": np.get("ext","")}
                tkey = trainee_key(t_obj)
                existing_keys = [trainee_key(t) for t in tracker["trainees"]]
                if tkey not in existing_keys:
                    tracker["trainees"].append(t_obj)
            else:
                continue

            # Add date if new
            if date not in tracker["dates"]:
                tracker["dates"].append(date)
                tracker["dates"].sort()

            # Write hours
            if tkey not in tracker["hours"]:
                tracker["hours"][tkey] = {}
            tracker["hours"][tkey][date] = hours

        # Sort trainees alphabetically after all rows processed
        tracker["trainees"] = sort_trainees(tracker["trainees"])
        save_tracker(sf_path, tracker)

    return {"message": "Applied successfully"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
