import datetime
from dateutil import parser

def parse_time(time_str):
    if not time_str or time_str.strip() == "-":
        return None
    try:
        return parser.parse(time_str).time()
    except Exception:
        return None

def time_to_datetime(t, base_date=datetime.date(2000, 1, 1)):
    if t is None:
        return None
    return datetime.datetime.combine(base_date, t)

def calculate_credited_hours(
    time_in_str, 
    time_out_str, 
    session_start_str, 
    session_end_str, 
    break_start_str="12:00 PM", 
    break_end_str="01:00 PM", 
    rounding_increment=0.5
):
    """
    Computes credited hours based on actual punches, session window, and break window.
    """
    time_in = parse_time(time_in_str)
    time_out = parse_time(time_out_str)
    
    if time_in is None or time_out is None:
        return 0.0
    
    session_start = parse_time(session_start_str)
    session_end = parse_time(session_end_str)
    break_start = parse_time(break_start_str)
    break_end = parse_time(break_end_str)
    
    if not all([session_start, session_end, break_start, break_end]):
        return 0.0

    dummy_day = datetime.date(2000, 1, 1)
    
    dt_in = time_to_datetime(time_in, dummy_day)
    dt_out = time_to_datetime(time_out, dummy_day)
    s_start = time_to_datetime(session_start, dummy_day)
    s_end = time_to_datetime(session_end, dummy_day)
    b_start = time_to_datetime(break_start, dummy_day)
    b_end = time_to_datetime(break_end, dummy_day)

    # Handle overnight logic if end time is before start time
    if dt_out < dt_in:
        dt_out += datetime.timedelta(days=1)
    if s_end < s_start:
        s_end += datetime.timedelta(days=1)
    if b_end < b_start:
        b_end += datetime.timedelta(days=1)
    
    # 3. Clip punches to the session window
    eff_in = max(dt_in, s_start)
    eff_out = min(dt_out, s_end)
    
    if eff_out <= eff_in:
        return 0.0

    # Compute actual break overlap with the person's effective window
    # Only deduct break time the person was actually present during
    break_deduction = 0.0
    if break_start and break_end and b_start and b_end:
        # Overlap = max(0, min(eff_out, b_end) - max(eff_in, b_start))
        overlap_start = max(eff_in, b_start)
        overlap_end   = min(eff_out, b_end)
        if overlap_end > overlap_start:
            break_deduction = (overlap_end - overlap_start).total_seconds() / 3600.0

    # Credited hours = effective duration minus break actually overlapped
    raw_hours = (eff_out - eff_in).total_seconds() / 3600.0
    credited_hours = max(0.0, raw_hours - break_deduction)

    # Cap at session max (session duration minus full break, if break is within session)
    b_overlap_session_start = max(s_start, b_start)
    b_overlap_session_end   = min(s_end, b_end)
    session_break = 0.0
    if b_overlap_session_end > b_overlap_session_start:
        session_break = (b_overlap_session_end - b_overlap_session_start).total_seconds() / 3600.0
    session_max_hours = max(0.0, (s_end - s_start).total_seconds() / 3600.0 - session_break)
    credited_hours = min(credited_hours, session_max_hours)

    # Rounding
    if rounding_increment > 0:
        credited_hours = round(credited_hours / rounding_increment) * rounding_increment

    return credited_hours
