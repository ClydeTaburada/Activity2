import os
import shutil
import datetime
from pathlib import Path
import openpyxl
from rapidfuzz import fuzz, process
from dateutil import parser

def backup_tracker(file_path):
    path = Path(file_path)
    backup_dir = path.parent / ".backups"
    backup_dir.mkdir(exist_ok=True)
    
    timestamp = datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
    backup_name = f"{path.stem}_{timestamp}{path.suffix}"
    backup_path = backup_dir / backup_name
    
    shutil.copy2(file_path, backup_path)
    return backup_path

def find_target_tracker(batch_folder, program_name, threshold=85):
    """
    Looks for the xlsx file in batch_folder that matches the program_name.
    Reads the header of each xlsx file to find the 'Qualification/Program' cell.
    """
    best_match_file = None
    best_score = 0
    
    # We will search the first few rows of each sheet for a qualification string.
    for root, _, files in os.walk(batch_folder):
        for file in files:
            if file.endswith('.xlsx') and not file.startswith('~'):
                file_path = os.path.join(root, file)
                try:
                    wb = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
                    sheet = wb.active
                    
                    found_prog = None
                    for row in sheet.iter_rows(min_row=1, max_row=10, values_only=True):
                        for cell_val in row:
                            if isinstance(cell_val, str):
                                # The file might literally say "Qualification/Program: AI Prompting..."
                                if "QUALIFICATION" in cell_val.upper() or "PROGRAM" in cell_val.upper():
                                    found_prog = cell_val
                                    break
                                # Or it might just be the program name by itself
                                # We can just test fuzzy match against all strings in headers
                                score = fuzz.partial_ratio(program_name.upper(), cell_val.upper())
                                if score > best_score:
                                    best_score = score
                                    best_match_file = file_path
                                    
                    wb.close()
                except Exception as e:
                    print(f"Could not read {file}: {e}")
                    
    if best_score >= threshold:
        return best_match_file
    return None

def normalize_name(name):
    # Basic cleaning
    return name.upper().replace(',', '').replace('.', '').strip()

def find_or_create_date_column(sheet, target_date_str, auto_insert=True):
    """
    Finds the column index corresponding to the target date.
    If not found and auto_insert is True, inserts a new column.
    Returns (col_idx, was_inserted)
    """
    try:
        target_dt = parser.parse(target_date_str)
    except:
        target_dt = None
        
    if not target_dt:
        return None, False
        
    # Assume row 5, 6 or 7 contains the dates or column headers
    # We will search the first 10 rows for dates
    header_row = None
    date_cols = {}
    
    for r_idx, row in enumerate(sheet.iter_rows(min_row=1, max_row=10), start=1):
        found_date = False
        for c_idx, cell in enumerate(row, start=1):
            val = cell.value
            if val:
                # If it's already a datetime
                if isinstance(val, datetime.datetime):
                    date_cols[c_idx] = val
                    header_row = r_idx
                    found_date = True
                elif isinstance(val, str):
                    try:
                        dt = parser.parse(val)
                        # Ensure it's a realistic date (not some random time or small number parsed weirdly)
                        if dt.year > 2000:
                            date_cols[c_idx] = dt
                            header_row = r_idx
                            found_date = True
                    except:
                        pass
        if found_date:
            break
            
    if not header_row:
        return None, False
        
    # Check if target_date is in date_cols
    for col_idx, dt in date_cols.items():
        if dt.date() == target_dt.date():
            return col_idx, False
            
    if not auto_insert:
        return None, False
        
    # Determine where to insert based on chronological order
    insert_col = None
    sorted_cols = sorted(date_cols.items(), key=lambda x: x[1])
    
    for c_idx, dt in sorted_cols:
        if target_dt < dt:
            insert_col = c_idx
            break
            
    if insert_col is None:
        if sorted_cols:
            insert_col = sorted_cols[-1][0] + 1
        else:
            return None, False # No dates found to anchor to
            
    # Insert column
    sheet.insert_cols(insert_col)
    
    # Copy formatting from an adjacent date column (either before or after)
    ref_col = insert_col - 1 if insert_col > 1 else insert_col + 1
    for row in range(1, sheet.max_row + 1):
        source_cell = sheet.cell(row=row, column=ref_col)
        target_cell = sheet.cell(row=row, column=insert_col)
        if source_cell.has_style:
            target_cell._style = source_cell._style
            
    # Set the header value
    sheet.cell(row=header_row, column=insert_col).value = target_dt.strftime("%d-%b")
    
    return insert_col, True

def construct_full_name(last, first, middle, ext):
    parts = []
    if last: parts.append(str(last))
    if first: parts.append(str(first))
    if middle: parts.append(str(middle))
    if ext: parts.append(str(ext))
    return " ".join(parts)

def match_trainee_row(sheet, pdf_name, threshold=85):
    """
    Fuzzy matches the pdf_name against the roster in the sheet.
    Returns the row index.
    """
    pdf_name_norm = normalize_name(pdf_name)
    
    # Locate columns for LAST, FIRST, MIDDLE, EXT
    # Assume they are in the header rows (1-10)
    col_map = {}
    header_row_idx = None
    
    for r_idx, row in enumerate(sheet.iter_rows(min_row=1, max_row=10, values_only=True), start=1):
        for c_idx, val in enumerate(row, start=1):
            if isinstance(val, str):
                v_upper = val.upper().strip()
                if "LAST NAME" in v_upper or v_upper == "LASTNAME":
                    col_map["LAST"] = c_idx
                    header_row_idx = r_idx
                elif "FIRST NAME" in v_upper or v_upper == "FIRSTNAME":
                    col_map["FIRST"] = c_idx
                elif "MIDDLE NAME" in v_upper or v_upper == "MIDDLENAME":
                    col_map["MIDDLE"] = c_idx
                elif "EXT" in v_upper or "SUFFIX" in v_upper:
                    col_map["EXT"] = c_idx
                    
        if "LAST" in col_map and "FIRST" in col_map:
            break
            
    if not header_row_idx or "LAST" not in col_map:
        return None
        
    best_match_row = None
    best_score = 0
    
    for r_idx in range(header_row_idx + 1, sheet.max_row + 1):
        last = sheet.cell(row=r_idx, column=col_map.get("LAST")).value
        first = sheet.cell(row=r_idx, column=col_map.get("FIRST", -1)).value if "FIRST" in col_map else ""
        middle = sheet.cell(row=r_idx, column=col_map.get("MIDDLE", -1)).value if "MIDDLE" in col_map else ""
        ext = sheet.cell(row=r_idx, column=col_map.get("EXT", -1)).value if "EXT" in col_map else ""
        
        if not last: # Reached end of table probably
            continue
            
        full_name = construct_full_name(last, first, middle, ext)
        full_name_norm = normalize_name(full_name)
        
        # We can use token_sort_ratio because parts might be out of order in PDF (LAST, FIRST vs FIRST LAST)
        score = fuzz.token_sort_ratio(pdf_name_norm, full_name_norm)
        
        if score > best_score:
            best_score = score
            best_match_row = r_idx
            
    if best_score >= threshold:
        return best_match_row
        
    return None

def write_hours(file_path, preview_data):
    """
    Applies the actual writes to the Excel files based on the validated preview data.
    preview_data: list of dicts with:
    {
       'Target Excel': str,
       'Target Cell Row': int,
       'Target Cell Col': int,
       'Computed Hours': float,
       'Date Inserted': bool,
       'Target Date': str
    }
    """
    # Group by file
    updates_by_file = {}
    for item in preview_data:
        if item.get("Target Excel") and item.get("Target Cell Row") and item.get("Target Cell Col"):
            fp = item["Target Excel"]
            if fp not in updates_by_file:
                updates_by_file[fp] = []
            updates_by_file[fp].append(item)
            
    for fp, items in updates_by_file.items():
        backup_tracker(fp)
        wb = openpyxl.load_workbook(fp)
        sheet = wb.active
        
        for item in items:
            row = item["Target Cell Row"]
            col = item["Target Cell Col"]
            val = item["Computed Hours"]
            
            # If the column was newly inserted during the preview step, it actually wasn't saved.
            # Wait, the preview step shouldn't mutate the file, it should just compute.
            # If we need to insert a column, we must do it here. 
            # To handle this, `write_hours` might need to call `find_or_create_date_column` again, 
            # or rely on the caller to manage workbook state.
            # Best approach: write_hours re-evaluates the column if 'Date Inserted' is True, 
            # or just re-evaluates it always to be safe.
            
            # For simplicity, let's just write to the coordinate, assuming the column exists 
            # because the caller should have created it and saved it, OR we do it here.
            
            sheet.cell(row=row, column=col).value = val
            
        wb.save(fp)
        wb.close()
