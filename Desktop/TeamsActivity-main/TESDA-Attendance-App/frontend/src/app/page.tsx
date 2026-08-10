"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  Folder, FolderPlus, Upload, Settings, Save,
  ChevronRight, Home as HomeIcon, CalendarDays, CalendarCheck,
  Clock, Download, UserPlus, Trash2, X, CheckCircle,
  AlertCircle, Users, Building2, GraduationCap, CalendarRange,
  TableProperties, ShieldCheck, Lock
} from "lucide-react";

// ─── Types ────────────────────────────────────────────────────────────────────

type ViewState = "batches" | "subfolders" | "program";

type Trainee = { last: string; first: string; middle: string; ext: string };

type TrackerMetadata = {
  tvi: string;
  qualification: string;
  training_date: string;
  entrep_date: string;
};

type TrackerData = {
  metadata: TrackerMetadata;
  trainees: Trainee[];
  dates: string[];
  hours: Record<string, Record<string, number | null>>;
};

type PreviewRow = {
  pdf_file: string;
  date: string;
  date_display: string;
  trainee_pdf: string;
  trainee_matched: Trainee | null;
  trainee_key: string | null;
  match_source: "existing_roster" | "current_upload" | "new_trainee";
  name_parts: Trainee;
  hours: number;
  batch_folder: string;
  subfolder: string;
  is_new_trainee: boolean;
  is_new_date: boolean;
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const fmtDateCol = (dateStr: string) => {
  try {
    const d = new Date(dateStr + "T00:00:00");
    const day = String(d.getDate()).padStart(2, "0");
    return `${day}-${MONTHS[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
  } catch { return dateStr; }
};

const fmtDayOfWeek = (dateStr: string) => {
  try {
    return new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" });
  } catch { return ""; }
};

const traineeKey = (t: Trainee) =>
  `${t.last}|${t.first}|${t.middle}|${t.ext}`;

const fullName = (t: Trainee) =>
  [t.last, t.first, t.middle, t.ext].filter(Boolean).join(" ");

const to24 = (t: string) => {
  if (!t) return "";
  if (t.toUpperCase().includes("M")) {
    const [time, mod] = t.split(" ");
    let [h, m] = time.split(":");
    if (h === "12") h = "00";
    if (mod?.toUpperCase() === "PM") h = String(parseInt(h) + 12);
    return `${h.padStart(2, "0")}:${m}`;
  }
  return t;
};

// ─── Main Component ───────────────────────────────────────────────────────────

export default function Home() {
  const [view, setView] = useState<ViewState>("batches");
  const [batches, setBatches] = useState<string[]>([]);
  const [selectedBatch, setSelectedBatch] = useState("");
  const [newBatchName, setNewBatchName] = useState("");

  const [subfolders, setSubfolders] = useState<any[]>([]);
  const [selectedSubfolder, setSelectedSubfolder] = useState<any>(null);
  const [newSubfolderName, setNewSubfolderName] = useState("");

  const [tracker, setTracker] = useState<TrackerData | null>(null);
  const [editingCell, setEditingCell] = useState<{ key: string; date: string } | null>(null);
  const [editingValue, setEditingValue] = useState("");

  const [showSettings, setShowSettings] = useState(false);
  const [showAddTrainee, setShowAddTrainee] = useState(false);
  const [newTrainee, setNewTrainee] = useState<Trainee>({ last: "", first: "", middle: "", ext: "" });

  const [pdfPreview, setPdfPreview] = useState<PreviewRow[]>([]);
  const [showPreview, setShowPreview] = useState(false);

  // Inline expanded program row: { sfName, tracker }
  const [expandedProgram, setExpandedProgram] = useState<{ sfName: string; tracker: TrackerData } | null>(null);
  const [expandLoading, setExpandLoading] = useState("");

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ─── Delete Batch PIN Modal ─────────────────────────────────────────────────
  const [deletePinModal, setDeletePinModal] = useState<{ batch: string } | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState(false);
  const DELETE_PIN = "tesda2026!";

  // ─── Data Fetching ──────────────────────────────────────────────────────────

  useEffect(() => { fetchBatches(); }, []);
  useEffect(() => { if (selectedBatch) { fetchSubfolders(); setExpandedProgram(null); } }, [selectedBatch]);
  useEffect(() => { if (selectedSubfolder && selectedBatch) fetchTracker(); }, [selectedSubfolder?.name, selectedBatch]);

  const fetchBatches = async () => {
    try { const r = await fetch(`${API}/api/batches`); if (r.ok) setBatches(await r.json()); } catch { }
  };

  const fetchSubfolders = async () => {
    try {
      const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders`);
      if (r.ok) setSubfolders(await r.json());
    } catch { }
  };

  const fetchTracker = async () => {
    if (!selectedSubfolder || !selectedBatch) return;
    try {
      const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker`);
      if (r.ok) setTracker(await r.json());
    } catch { }
  };

  // ─── Toggle inline program row ──────────────────────────────────────────────

  const handleToggleProgram = async (sf: any) => {
    if (expandedProgram?.sfName === sf.name) { setExpandedProgram(null); return; }
    setExpandLoading(sf.name);
    try {
      const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(sf.name)}/tracker`);
      if (r.ok) setExpandedProgram({ sfName: sf.name, tracker: await r.json() });
    } catch { }
    setExpandLoading("");
  };

  // ─── Batch Delete ───────────────────────────────────────────────────────────

  const openDeleteModal = (e: React.MouseEvent, batch: string) => {
    e.stopPropagation();
    setPinInput("");
    setPinError(false);
    setDeletePinModal({ batch });
  };

  const handleConfirmDelete = async () => {
    if (pinInput !== DELETE_PIN) { setPinError(true); return; }
    if (!deletePinModal) return;
    setLoading(true);
    await fetch(`${API}/api/batches/${encodeURIComponent(deletePinModal.batch)}`, { method: "DELETE" });
    setDeletePinModal(null);
    setPinInput("");
    await fetchBatches();
    setLoading(false);
  };

  // ─── Batch / Subfolder Create ───────────────────────────────────────────────

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBatchName.trim()) return;
    setLoading(true);
    await fetch(`${API}/api/batches`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newBatchName }) });
    setNewBatchName(""); await fetchBatches(); setLoading(false);
  };

  const handleCreateSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubfolderName.trim()) return;
    setLoading(true);
    await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newSubfolderName }) });
    setNewSubfolderName(""); await fetchSubfolders(); setLoading(false);
  };

  // ─── Trainee Actions ────────────────────────────────────────────────────────

  const handleAddTrainee = async () => {
    if (!newTrainee.last.trim() || !newTrainee.first.trim()) return;
    setLoading(true);
    const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/trainees`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newTrainee)
    });
    if (r.ok) setTracker(await r.json());
    setNewTrainee({ last: "", first: "", middle: "", ext: "" });
    setShowAddTrainee(false); setLoading(false);
  };

  const handleRemoveTrainee = async (t: Trainee) => {
    if (!confirm(`Remove "${fullName(t)}"?`)) return;
    const params = new URLSearchParams({ last: t.last, first: t.first, middle: t.middle, ext: t.ext });
    const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/trainees?${params}`, { method: "DELETE" });
    if (r.ok) setTracker(await r.json());
  };

  const handleDeleteDate = async (date: string) => {
    if (!selectedSubfolder || !selectedBatch) return;
    if (!confirm(`Delete the date "${date}" and ALL its hours? This cannot be undone.`)) return;
    const r = await fetch(
      `${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/dates?date=${encodeURIComponent(date)}`,
      { method: "DELETE" }
    );
    if (r.ok) setTracker(await r.json());
  };

  const handleDeleteDateInline = async (date: string, sfName: string) => {
    if (!selectedBatch) return;
    if (!confirm(`Delete the date "${date}" and ALL its hours? This cannot be undone.`)) return;
    const r = await fetch(
      `${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(sfName)}/tracker/dates?date=${encodeURIComponent(date)}`,
      { method: "DELETE" }
    );
    if (r.ok) {
      const updatedTracker = await r.json();
      setExpandedProgram(prev => prev ? { ...prev, tracker: updatedTracker } : null);
    }
  };

  // ─── Cell Editing ───────────────────────────────────────────────────────────

  const startEdit = (key: string, date: string) => {
    const val = tracker?.hours?.[key]?.[date];
    setEditingCell({ key, date });
    setEditingValue(val !== undefined && val !== null ? String(val) : "");
  };

  const commitEdit = async () => {
    if (!editingCell) return;
    const val = editingValue.trim() === "" ? null : parseFloat(editingValue);
    const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/cell`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trainee_key: editingCell.key, date: editingCell.date, hours: val })
    });
    if (r.ok) setTracker(await r.json());
    setEditingCell(null); setEditingValue("");
  };

  // ─── Metadata Save ─────────────────────────────────────────────────────────

  const handleSaveMetadata = async () => {
    if (!tracker) return;
    setLoading(true);
    await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/metadata`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tracker.metadata)
    });
    setLoading(false);
  };

  // ─── Schedule Save ──────────────────────────────────────────────────────────

  const handleSaveSchedule = async () => {
    setLoading(true);
    await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/schedule`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(selectedSubfolder.schedule)
    });
    setLoading(false);
  };

  const updateDaySched = (day: "weekday" | "weekend", field: string, val: any) => {
    setSelectedSubfolder({ ...selectedSubfolder, schedule: { ...selectedSubfolder.schedule, [day]: { ...selectedSubfolder.schedule?.[day], [field]: val } } });
  };

  // ─── PDF Upload ─────────────────────────────────────────────────────────────

  const processFiles = async (fileList: FileList) => {
    setUploading(true);
    const fd = new FormData();
    for (let i = 0; i < fileList.length; i++) fd.append("files", fileList[i]);
    fd.append("batch_folder", selectedBatch);
    fd.append("subfolder", selectedSubfolder.name);
    try {
      const r = await fetch(`${API}/api/process`, { method: "POST", body: fd });
      if (r.ok) { setPdfPreview(await r.json()); setShowPreview(true); }
    } catch { }
    setUploading(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    if (e.dataTransfer.files.length) processFiles(e.dataTransfer.files);
  };

  // ─── Apply ──────────────────────────────────────────────────────────────────

  const handleApply = async () => {
    setLoading(true);
    const r = await fetch(`${API}/api/apply`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: pdfPreview })
    });
    if (r.ok) { setShowPreview(false); setPdfPreview([]); await fetchTracker(); }
    setLoading(false);
  };

  // ─── Export ─────────────────────────────────────────────────────────────────

  const handleExport = async () => {
    const r = await fetch(`${API}/api/batches/${encodeURIComponent(selectedBatch)}/subfolders/${encodeURIComponent(selectedSubfolder.name)}/tracker/export`);
    if (r.ok) {
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${selectedSubfolder.name}.xlsx`;
      a.click();
    }
  };

  // ─── Totals ──────────────────────────────────────────────────────────────────

  const getTotal = (key: string) =>
    Object.values(tracker?.hours?.[key] || {}).reduce((a: number, b) => a + (b || 0), 0 as number);

  // ─── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen flex flex-col" onClick={() => { if (editingCell) commitEdit(); }}>

      {/* Top Bar */}
      <header className="px-6 pt-5 pb-4 bg-white/90 border-b border-slate-200 backdrop-blur-md mb-4 shadow-xs w-full">
        <div className="w-full flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20 font-black text-xl">
              T
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
                TESDA Attendance System
              </h1>
              <p className="text-xs text-slate-500 font-medium">BSRS Biometric Sheet & Hours Calculator</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm font-medium text-slate-600 bg-slate-100/80 px-3 py-1.5 rounded-lg border border-slate-200/80">
            <button onClick={() => { setView("batches"); setSelectedBatch(""); setSelectedSubfolder(null); setTracker(null); }}
              className="flex items-center gap-1 hover:text-blue-600 transition-colors">
              <HomeIcon className="w-4 h-4 text-slate-500" /> Home
            </button>
            {selectedBatch && (<>
              <ChevronRight className="w-3 h-3 text-slate-400" />
              <button onClick={() => { setView("subfolders"); setSelectedSubfolder(null); setTracker(null); }}
                className="flex items-center gap-1 hover:text-blue-600 transition-colors">
                <Folder className="w-4 h-4 text-blue-500" /> {selectedBatch}
              </button>
            </>)}
            {selectedSubfolder && (<>
              <ChevronRight className="w-3 h-3 text-slate-400" />
              <span className="flex items-center gap-1 text-blue-600 font-semibold">
                <Folder className="w-4 h-4" /> {selectedSubfolder.name}
              </span>
            </>)}
          </div>
        </div>
      </header>

      <main className="flex-1 px-6 pb-6 flex flex-col gap-4 w-full">

        {/* ═══════ BATCHES ═══════ */}
        {view === "batches" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
            {batches.map(b => (
              <div key={b} className="relative group/card">
                <button onClick={() => { setSelectedBatch(b); setView("subfolders"); }}
                  className="glass-panel p-6 flex flex-col items-center justify-center gap-3 hover:border-blue-500 hover:shadow-md hover:scale-[1.01] transition-all cursor-pointer group h-44 bg-white border border-slate-200 w-full">
                  <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                    <Folder className="w-8 h-8 text-blue-600" />
                  </div>
                  <span className="text-base font-bold text-slate-800 group-hover:text-blue-600 transition-colors text-center">{b}</span>
                </button>
                <button
                  onClick={(e) => openDeleteModal(e, b)}
                  title="Delete batch"
                  className="absolute top-2 right-2 p-1.5 rounded-lg opacity-0 group-hover/card:opacity-100 bg-white hover:bg-rose-500 text-slate-400 hover:text-white border border-slate-200 hover:border-rose-500 transition-all shadow-xs z-10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <form onSubmit={handleCreateBatch}
              className="glass-panel p-6 flex flex-col items-center justify-center gap-3 border-dashed border-2 border-slate-300 hover:border-blue-500 bg-slate-50/50 hover:bg-white transition-all h-44 rounded-2xl">
              <FolderPlus className="w-8 h-8 text-slate-400" />
              <input type="text" placeholder="New Batch Name…" value={newBatchName}
                onChange={e => setNewBatchName(e.target.value)}
                className="bg-white border border-slate-300 rounded-lg p-2 text-sm text-center w-full focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 text-slate-800" />
              <button type="submit" disabled={loading || !newBatchName}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded-lg text-sm w-full font-semibold shadow-xs disabled:opacity-50 transition-colors">
                Create Batch
              </button>
            </form>
          </div>
        )}

        {/* ═══════ SUBFOLDERS TABLE ═══════ */}
        {view === "subfolders" && (
          <div className="flex flex-col gap-4">

            {/* Header bar */}
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Folder className="w-5 h-5 text-blue-600" /> {selectedBatch}
                <span className="text-xs font-semibold text-slate-500 ml-1">— {subfolders.length} program{subfolders.length !== 1 ? "s" : ""}</span>
              </h2>
              {/* Add program inline form */}
              <form onSubmit={handleCreateSubfolder} className="flex items-center gap-2">
                <input type="text" placeholder="New program name…" value={newSubfolderName}
                  onChange={e => setNewSubfolderName(e.target.value)}
                  className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 text-slate-800 w-56 shadow-xs" />
                <button type="submit" disabled={loading || !newSubfolderName}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg text-sm font-semibold shadow-xs disabled:opacity-50 transition-colors">
                  <FolderPlus className="w-4 h-4" /> Add Program
                </button>
              </form>
            </div>

            {/* Programs table */}
            <div className="glass-panel overflow-hidden bg-white border border-slate-200 shadow-sm rounded-2xl">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-bold text-xs w-8">#</th>
                    <th className="px-4 py-3 text-left font-bold text-xs">PROGRAM / QUALIFICATION</th>
                    <th className="px-4 py-3 text-center font-bold text-xs w-28">
                      <Users className="w-3.5 h-3.5 inline mr-1 text-blue-600" />SCHOLARS
                    </th>
                    <th className="px-4 py-3 text-center font-bold text-xs w-28">
                      <CalendarDays className="w-3.5 h-3.5 inline mr-1 text-amber-600" />SESSIONS
                    </th>
                    <th className="px-4 py-3 text-center font-bold text-xs w-40">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {subfolders.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-8 py-12 text-center text-slate-400">
                        <FolderPlus className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                        <p className="text-sm font-medium">No programs yet. Add one above.</p>
                      </td>
                    </tr>
                  )}
                  {subfolders.map((sf, idx) => {
                    const isExpanded = expandedProgram?.sfName === sf.name;
                    const isLoading = expandLoading === sf.name;
                    const epTracker = isExpanded ? expandedProgram!.tracker : null;
                    return (
                      <React.Fragment key={sf.name}>
                        {/* Program row */}
                        <tr key={sf.name}
                          className={`border-b border-slate-100 cursor-pointer transition-colors ${isExpanded ? "bg-blue-50/60" : "hover:bg-slate-50"
                            }`}
                          onClick={() => handleToggleProgram(sf)}
                        >
                          <td className="px-4 py-3 text-slate-400 text-xs font-mono">{idx + 1}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <ChevronRight className={`w-4 h-4 text-blue-600 transition-transform duration-200 ${isExpanded ? "rotate-90" : ""
                                }`} />
                              <span className={`font-semibold ${isExpanded ? "text-blue-700 font-bold" : "text-slate-800"}`}>{sf.name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="inline-flex items-center justify-center bg-blue-100 text-blue-800 text-xs font-bold px-2.5 py-0.5 rounded-full border border-blue-200">
                              {sf.trainee_count}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="inline-flex items-center justify-center bg-amber-100 text-amber-800 text-xs font-bold px-2.5 py-0.5 rounded-full border border-amber-200">
                              {sf.date_count}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center" onClick={e => e.stopPropagation()}>
                            <button
                              onClick={() => { setSelectedSubfolder(sf); setView("program"); }}
                              className="inline-flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors"
                            >
                              <TableProperties className="w-3.5 h-3.5" /> Open Editor
                            </button>
                          </td>
                        </tr>

                        {/* Inline Excel Tracker expansion */}
                        {isExpanded && epTracker && (
                          <tr key={`${sf.name}-expanded`}>
                            <td colSpan={5} className="bg-slate-50/80 border-b border-blue-200 p-0">
                              <div className="px-6 py-4">

                                {/* Metadata */}
                                {(epTracker.metadata.tvi || epTracker.metadata.qualification) && (
                                  <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-1 mb-4 text-xs bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
                                    {epTracker.metadata.tvi && <div><span className="font-bold text-slate-500 mr-1">TVI:</span><span className="text-slate-800 font-medium">{epTracker.metadata.tvi}</span></div>}
                                    {epTracker.metadata.qualification && <div><span className="font-bold text-slate-500 mr-1">QUAL:</span><span className="text-slate-800 font-medium">{epTracker.metadata.qualification}</span></div>}
                                    {epTracker.metadata.training_date && <div><span className="font-bold text-slate-500 mr-1">TRAINING DATE:</span><span className="text-slate-800 font-medium">{epTracker.metadata.training_date}</span></div>}
                                    {epTracker.metadata.entrep_date && <div><span className="font-bold text-slate-500 mr-1">ENTREP:</span><span className="text-slate-800 font-medium">{epTracker.metadata.entrep_date}</span></div>}
                                  </div>
                                )}

                                {epTracker.trainees.length === 0 && epTracker.dates.length === 0 ? (
                                  <p className="text-xs text-slate-500 text-center py-6">No data yet — click <strong>Open Editor</strong> to add trainees or upload PDFs.</p>
                                ) : (
                                  <div className="overflow-auto max-h-[550px] custom-scrollbar rounded-xl border border-slate-200 bg-white shadow-xs w-full">
                                    <table className="w-full border-collapse text-xs">
                                      <thead>
                                        <tr className="bg-slate-100 border-b border-slate-200">
                                          <th className="sticky top-0 left-0 z-30 bg-slate-100 border-r border-slate-200 px-3 py-2.5 text-center text-slate-600 font-bold w-10" style={{ left: 0 }}>#</th>
                                          <th className="sticky top-0 z-30 bg-slate-100 border-r border-slate-200 px-4 py-2.5 text-left font-bold text-slate-700 whitespace-nowrap min-w-[160px]" style={{ left: "65px" }}>LAST NAME</th>
                                          <th className="sticky top-0 z-30 bg-slate-100 border-r border-slate-200 px-4 py-2.5 text-left font-bold text-slate-700 whitespace-nowrap min-w-[140px]" style={{ left: "250px" }}>FIRST NAME</th>
                                          <th className="sticky top-0 z-30 bg-slate-100 border-r border-slate-200 px-4 py-2.5 text-left font-bold text-slate-700 whitespace-nowrap min-w-[130px]" style={{ left: "415px" }}>MIDDLE NAME</th>
                                          <th className="sticky top-0 z-30 bg-slate-100 border-r border-slate-200 px-3 py-2.5 text-left font-bold text-slate-700 whitespace-nowrap min-w-[65px]" style={{ left: "570px" }}>EXT</th>
                                          {epTracker.dates.map(date => (
                                            <th key={date} className="sticky top-0 z-10 bg-sky-600 border-r border-sky-700 px-3 py-2.5 text-center font-bold text-white whitespace-nowrap min-w-[100px] group/idate relative">
                                              <div>{fmtDateCol(date)}</div>
                                              <div className="text-[10px] font-normal opacity-80">{fmtDayOfWeek(date)}</div>
                                              <button
                                                onClick={() => handleDeleteDateInline(date, sf.name)}
                                                title={`Delete column: ${date}`}
                                                className="absolute top-1 right-1 p-0.5 rounded opacity-0 group-hover/idate:opacity-100 bg-red-600 hover:bg-red-700 text-white transition-all shadow-xs"
                                              >
                                                <X className="w-3 h-3" />
                                              </button>
                                            </th>
                                          ))}
                                          {epTracker.dates.length > 0 && (
                                            <th className="sticky top-0 right-0 z-30 bg-emerald-600 border-l border-emerald-700 px-4 py-2.5 text-center font-bold text-white whitespace-nowrap min-w-[95px]">TOTAL</th>
                                          )}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {epTracker.trainees.map((t, ri) => {
                                          const k = traineeKey(t);
                                          const tot = Object.values(epTracker.hours?.[k] || {}).reduce((a: number, b) => a + (b ?? 0), 0);
                                          const bgClass = ri % 2 === 0 ? "bg-white" : "bg-slate-50/60";
                                          const stickyBgClass = bgClass.replace("/60", "").replace("/50", "");
                                          return (
                                            <tr key={k} className={`${bgClass} border-b border-slate-100 hover:bg-blue-50/40 transition-colors`}>
                                              <td className={`sticky left-0 z-20 ${bgClass} border-r border-slate-200 px-3 py-2 text-center text-slate-400 font-mono`} style={{ left: 0, backgroundColor: stickyBgClass === "bg-white" ? "#ffffff" : "#f8fafc" }}>{ri + 1}</td>
                                              <td className={`sticky z-20 ${bgClass} border-r border-slate-200 px-4 py-2 font-bold text-slate-800`} style={{ left: "65px", backgroundColor: stickyBgClass === "bg-white" ? "#ffffff" : "#f8fafc" }}>{t.last}</td>
                                              <td className={`sticky z-20 ${bgClass} border-r border-slate-200 px-4 py-2 text-slate-700`} style={{ left: "250px", backgroundColor: stickyBgClass === "bg-white" ? "#ffffff" : "#f8fafc" }}>{t.first}</td>
                                              <td className={`sticky z-20 ${bgClass} border-r border-slate-200 px-4 py-2 text-slate-600`} style={{ left: "415px", backgroundColor: stickyBgClass === "bg-white" ? "#ffffff" : "#f8fafc" }}>{t.middle}</td>
                                              <td className={`sticky z-20 ${bgClass} border-r border-slate-200 px-3 py-2 text-slate-500`} style={{ left: "570px", backgroundColor: stickyBgClass === "bg-white" ? "#ffffff" : "#f8fafc" }}>{t.ext}</td>
                                              {epTracker.dates.map(date => {
                                                const val = epTracker.hours?.[k]?.[date];
                                                const isAbsent = val === 0;
                                                const isPresent = val != null && val > 0;
                                                return (
                                                  <td key={date} className={`border-r border-slate-200 px-3 py-2 text-center font-bold text-xs transition-colors ${
                                                    isAbsent ? "bg-red-50 text-red-600 font-extrabold border-r border-slate-200" : isPresent ? "text-blue-600 font-bold" : "text-slate-300"
                                                  }`}>
                                                    {val != null ? val : "—"}
                                                  </td>
                                                );
                                              })}
                                              {epTracker.dates.length > 0 && (
                                                <td className={`sticky right-0 z-20 ${bgClass} border-l border-emerald-200 bg-emerald-50/50 px-4 py-2 text-center font-extrabold text-emerald-700`}>{tot.toFixed(1)}</td>
                                              )}
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}

                        {/* Loading row */}
                        {isLoading && (
                          <tr key={`${sf.name}-loading`}>
                            <td colSpan={5} className="px-6 py-4 text-center text-xs text-slate-500 bg-slate-50">
                              <div className="inline-block w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mr-2" />
                              Loading tracker…
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ═══════ PROGRAM (Spreadsheet Editor) ═══════ */}
        {view === "program" && selectedSubfolder && tracker && (
          <div className="flex flex-col gap-4" onClick={e => e.stopPropagation()}>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => setShowAddTrainee(true)}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl text-sm font-semibold shadow-xs transition-colors">
                <UserPlus className="w-4 h-4" /> Add Scholar
              </button>
              <button onClick={() => setShowSettings(!showSettings)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                  showSettings ? "bg-amber-500 text-white border-amber-600" : "bg-white hover:bg-slate-100 text-slate-700 border-slate-200 shadow-xs"
                }`}>
                <Settings className="w-4 h-4" /> Settings
              </button>
              <button onClick={handleExport}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-sm font-semibold shadow-xs transition-colors">
                <Download className="w-4 h-4" /> Export Excel
              </button>

              {/* PDF Drop Zone */}
              <div
                className={`relative ml-auto flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border-2 border-dashed cursor-pointer transition-all
                  ${dragging ? "border-blue-500 bg-blue-100/60 text-blue-700" : "border-blue-200 bg-blue-50/50 hover:bg-blue-50 hover:border-blue-400 text-blue-700"}`}
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <input ref={fileInputRef} type="file" multiple accept=".pdf" className="hidden"
                  onChange={e => e.target.files?.length && processFiles(e.target.files)} />
                <Upload className={`w-4 h-4 ${uploading ? "animate-bounce text-blue-600" : "text-blue-500"}`} />
                {uploading ? "Processing PDFs…" : dragging ? "Drop here!" : "Drop PDFs / Click to Upload"}
              </div>
            </div>

            {/* Settings Panel */}
            {showSettings && (
              <div className="glass-panel p-5 space-y-5 bg-white border border-slate-200 rounded-2xl shadow-sm">

                {/* Metadata */}
                <div>
                  <h3 className="text-base font-bold text-amber-700 mb-3 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-amber-600" /> Program Information
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 mb-1">TVI</label>
                      <input type="text" value={tracker.metadata.tvi}
                        onChange={e => setTracker({ ...tracker, metadata: { ...tracker.metadata, tvi: e.target.value } })}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 mb-1">QUALIFICATION</label>
                      <input type="text" value={tracker.metadata.qualification}
                        onChange={e => setTracker({ ...tracker, metadata: { ...tracker.metadata, qualification: e.target.value } })}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 mb-1">TRAINING DATE</label>
                      <input type="text" placeholder="e.g. MAY 9, 2026 - AUGUST 6, 2026"
                        value={tracker.metadata.training_date}
                        onChange={e => setTracker({ ...tracker, metadata: { ...tracker.metadata, training_date: e.target.value } })}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 mb-1">ENTREP DATE</label>
                      <input type="text" value={tracker.metadata.entrep_date}
                        onChange={e => setTracker({ ...tracker, metadata: { ...tracker.metadata, entrep_date: e.target.value } })}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
                    </div>
                  </div>
                  <button onClick={handleSaveMetadata} disabled={loading}
                    className="mt-3 flex items-center gap-2 bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-lg text-sm font-semibold shadow-xs">
                    <Save className="w-4 h-4" /> Save Info
                  </button>
                </div>

                <div className="border-t border-slate-200 pt-5">
                  <h3 className="text-base font-bold text-blue-700 mb-3 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-600" /> Attendance Schedule
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {(["weekday", "weekend"] as const).map(day => {
                      const noBreak = selectedSubfolder.schedule?.[day]?.no_break ?? false;
                      return (
                        <div key={day} className="bg-slate-50/80 rounded-xl p-4 border border-slate-200">
                          <h4 className={`font-bold mb-3 flex items-center gap-2 text-sm ${day === "weekday" ? "text-blue-700" : "text-amber-700"}`}>
                            {day === "weekday" ? <CalendarDays className="w-4 h-4" /> : <CalendarCheck className="w-4 h-4" />}
                            {day === "weekday" ? "Weekday (Mon–Fri)" : "Weekend (Sat–Sun)"}
                          </h4>
                          <div className="grid grid-cols-2 gap-2">
                            {["session_start", "session_end"].map(f => (
                              <div key={f}>
                                <label className="block text-xs font-semibold text-slate-500 mb-1">{f === "session_start" ? "Start" : "End"}</label>
                                <input type="time" value={to24(selectedSubfolder.schedule?.[day]?.[f] || "")}
                                  onChange={e => updateDaySched(day, f, e.target.value)}
                                  className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-sm text-slate-900" />
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center gap-2 mt-3 pt-2 border-t border-slate-200">
                            <input type="checkbox" id={`nb-${day}`} checked={noBreak}
                              onChange={e => updateDaySched(day, "no_break", e.target.checked)}
                              className="w-4 h-4 accent-blue-600" />
                            <label htmlFor={`nb-${day}`} className="text-xs font-semibold text-slate-700 cursor-pointer">No Break</label>
                          </div>
                          {!noBreak && (
                            <div className="grid grid-cols-2 gap-2 mt-2">
                              {["break_start", "break_end"].map(f => (
                                <div key={f}>
                                  <label className="block text-xs font-semibold text-slate-500 mb-1">{f === "break_start" ? "Break Start" : "Break End"}</label>
                                  <input type="time" value={to24(selectedSubfolder.schedule?.[day]?.[f] || "")}
                                    onChange={e => updateDaySched(day, f, e.target.value)}
                                    className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-sm text-slate-900" />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-4 mt-3">
                    <label className="text-sm font-semibold text-slate-600">Rounding:</label>
                    <input type="number" step="0.25" min="0" max="1"
                      value={selectedSubfolder.schedule?.rounding ?? 0.5}
                      onChange={e => setSelectedSubfolder({ ...selectedSubfolder, schedule: { ...selectedSubfolder.schedule, rounding: parseFloat(e.target.value) } })}
                      className="w-20 bg-white border border-slate-300 rounded-lg p-1.5 text-sm text-slate-900 font-bold text-center" />
                    <button onClick={handleSaveSchedule} disabled={loading}
                      className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-semibold shadow-xs">
                      <Save className="w-4 h-4" /> Save Schedule
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Metadata Header Block */}
            {(tracker.metadata.tvi || tracker.metadata.qualification) && (
              <div className="glass-panel px-5 py-3 text-sm grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1 bg-white border border-slate-200 rounded-xl shadow-xs">
                {tracker.metadata.tvi && <div><span className="font-bold text-slate-500 mr-2">TVI:</span><span className="text-slate-900 font-semibold">{tracker.metadata.tvi}</span></div>}
                {tracker.metadata.qualification && <div><span className="font-bold text-slate-500 mr-2">QUALIFICATION:</span><span className="text-slate-900 font-semibold">{tracker.metadata.qualification}</span></div>}
                {tracker.metadata.training_date && <div><span className="font-bold text-slate-500 mr-2">TRAINING DATE:</span><span className="text-slate-900 font-semibold">{tracker.metadata.training_date}</span></div>}
                {tracker.metadata.entrep_date && <div><span className="font-bold text-slate-500 mr-2">ENTREP DATE:</span><span className="text-slate-900 font-semibold">{tracker.metadata.entrep_date}</span></div>}
              </div>
            )}

            {/* ── Spreadsheet Grid ── */}
            <div className="glass-panel overflow-hidden bg-white border border-slate-200 rounded-2xl shadow-sm w-full">
              <div className="overflow-auto max-h-[82vh] custom-scrollbar w-full">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="sticky top-0 z-20 bg-slate-100">
                      {/* Fixed columns */}
                      <th className="sticky top-0 left-0 z-30 bg-slate-100 w-12 px-3 py-3 text-center text-slate-600 font-bold border-b border-r border-slate-200 text-xs" style={{ left: 0 }}>#</th>
                      <th className="sticky top-0 z-30 bg-slate-100 px-4 py-3 text-left font-bold text-slate-700 border-b border-r border-slate-200 text-xs min-w-[170px]" style={{ left: "50px" }}>LAST NAME</th>
                      <th className="sticky top-0 z-30 bg-slate-100 px-4 py-3 text-left font-bold text-slate-700 border-b border-r border-slate-200 text-xs min-w-[150px]" style={{ left: "220px" }}>FIRST NAME</th>
                      <th className="sticky top-0 z-30 bg-slate-100 px-4 py-3 text-left font-bold text-slate-700 border-b border-r border-slate-200 text-xs min-w-[140px]" style={{ left: "370px" }}>MIDDLE NAME</th>
                      <th className="sticky top-0 z-30 bg-slate-100 px-3 py-3 text-left font-bold text-slate-700 border-b border-r border-slate-200 text-xs min-w-[70px]" style={{ left: "510px" }}>EXT</th>
                      {/* Date columns */}
                      {tracker.dates.map(date => (
                        <th key={date} className="px-3 py-3 font-bold text-slate-700 border-b border-r border-slate-200 text-center min-w-[105px] bg-slate-100 text-xs group/date relative">
                          <div>{fmtDateCol(date)}</div>
                          <div className="text-xs font-normal text-slate-500 mt-0.5">{fmtDayOfWeek(date)}</div>
                          <button
                            onClick={() => handleDeleteDate(date)}
                            title={`Delete column: ${date}`}
                            className="absolute top-1 right-1 p-0.5 rounded opacity-0 group-hover/date:opacity-100 bg-slate-200 hover:bg-rose-500 text-slate-500 hover:text-white transition-all shadow-xs"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </th>
                      ))}
                      {/* Total */}
                      {tracker.dates.length > 0 && (
                        <th className="sticky right-0 z-30 bg-slate-100 px-4 py-3 font-bold text-slate-800 border-b border-l border-slate-200 text-center min-w-[100px] text-xs">
                          TOTAL
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {tracker.trainees.length === 0 && (
                      <tr>
                        <td colSpan={100} className="px-8 py-16 text-center text-slate-400">
                          <UserPlus className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                          <p className="font-medium text-slate-600">No scholars yet. Click <strong>Add Scholar</strong> or drop a PDF to auto-add names.</p>
                        </td>
                      </tr>
                    )}
                    {tracker.trainees.map((t, rowIdx) => {
                      const key = traineeKey(t);
                      const bgClass = rowIdx % 2 === 0 ? "bg-white" : "bg-slate-50/50";
                      const stickyBg = bgClass === "bg-white" ? "#ffffff" : "#f8fafc";
                      return (
                        <tr key={key}
                          className={`${bgClass} hover:bg-blue-50/60 group transition-colors border-b border-slate-100`}>
                          <td className={`sticky left-0 z-10 ${bgClass} px-3 py-2.5 text-center text-xs font-mono text-slate-400 border-r border-slate-200`} style={{ left: 0, backgroundColor: stickyBg }}>{rowIdx + 1}</td>
                          {/* Name cells */}
                          <td className={`sticky z-10 ${bgClass} px-4 py-2.5 border-r border-slate-200 text-slate-900 text-sm font-bold`} style={{ left: "50px", backgroundColor: stickyBg }}>{t.last}</td>
                          <td className={`sticky z-10 ${bgClass} px-4 py-2.5 border-r border-slate-200 text-slate-800 text-sm font-medium`} style={{ left: "220px", backgroundColor: stickyBg }}>{t.first}</td>
                          <td className={`sticky z-10 ${bgClass} px-4 py-2.5 border-r border-slate-200 text-slate-600 text-sm`} style={{ left: "370px", backgroundColor: stickyBg }}>{t.middle}</td>
                          <td className={`sticky z-10 ${bgClass} px-3 py-2.5 border-r border-slate-200 text-slate-500 text-sm`} style={{ left: "510px", backgroundColor: stickyBg }}>
                            <div className="flex items-center justify-between gap-1">
                              <span>{t.ext}</span>
                              <button onClick={() => handleRemoveTrainee(t)}
                                className="opacity-0 group-hover:opacity-100 text-slate-300 hover:text-rose-500 transition-all p-0.5"
                                title="Remove Scholar">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          {/* Hour cells */}
                          {tracker.dates.map(date => {
                            const val = tracker.hours?.[key]?.[date];
                            const isEditing = editingCell?.key === key && editingCell?.date === date;
                            const isAbsent = val === 0;
                            const isPresent = val != null && val > 0;
                            return (
                              <td key={date}
                                className={`border-r border-slate-100 text-center cursor-pointer transition-colors px-3 py-2.5
                                  ${isAbsent ? "bg-rose-50 text-rose-600 font-extrabold" : isPresent ? "text-blue-600 font-bold" : "text-slate-300"}
                                  ${isEditing ? "bg-blue-50 border-blue-300" : "hover:bg-blue-50/50"}`}
                                onClick={e => { e.stopPropagation(); startEdit(key, date); }}>
                                {isEditing ? (
                                  <input autoFocus type="number" step="0.5" min="0"
                                    value={editingValue}
                                    onChange={e => setEditingValue(e.target.value)}
                                    onBlur={commitEdit}
                                    onKeyDown={e => { if (e.key === "Enter") commitEdit(); if (e.key === "Escape") setEditingCell(null); }}
                                    onClick={e => e.stopPropagation()}
                                    className="w-16 bg-white text-center text-blue-700 font-bold outline-none border-b-2 border-blue-500 shadow-xs" />
                                ) : (
                                  <span className="block px-1 py-1">{val !== undefined && val !== null ? val : "—"}</span>
                                )}
                              </td>
                            );
                          })}
                          {/* Total */}
                          {tracker.dates.length > 0 && (
                            <td className={`sticky right-0 z-10 ${bgClass} border-l border-slate-200 bg-slate-50/80 px-4 py-2.5 text-center font-bold text-slate-800 text-sm`}>
                              {getTotal(key).toFixed(1)}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Add Trainee Modal */}
            {showAddTrainee && (
              <div className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm flex items-center justify-center z-50 p-4"
                onClick={() => setShowAddTrainee(false)}>
                <div className="glass-panel p-6 w-full max-w-md bg-white border border-slate-200 shadow-2xl rounded-2xl" onClick={e => e.stopPropagation()}>
                  <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100">
                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <UserPlus className="w-5 h-5 text-blue-600" /> Add Scholar
                    </h3>
                    <button onClick={() => setShowAddTrainee(false)} className="text-slate-400 hover:text-slate-600 transition-colors"><X className="w-5 h-5" /></button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 mb-5">
                    {([
                      { field: "last" as const, label: "Last Name*", placeholder: "DELA CRUZ", full: true },
                      { field: "first" as const, label: "First Name*", placeholder: "JUAN PEDRO", full: true },
                      { field: "middle" as const, label: "Middle Name", placeholder: "REYES", full: false },
                      { field: "ext" as const, label: "Ext/Suffix", placeholder: "JR.", full: false },
                    ]).map(({ field, label, placeholder, full }) => (
                      <div key={field} className={full ? "col-span-2" : ""}>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">{label}</label>
                        <input type="text" placeholder={placeholder}
                          value={newTrainee[field]}
                          onChange={e => setNewTrainee({ ...newTrainee, [field]: e.target.value.toUpperCase() })}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-sm text-slate-900 focus:bg-white focus:outline-none focus:border-blue-400" />
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-3 pt-2">
                    <button onClick={() => setShowAddTrainee(false)}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-xl font-semibold text-sm transition-colors border border-slate-200">Cancel</button>
                    <button onClick={handleAddTrainee} disabled={loading || !newTrainee.last || !newTrainee.first}
                      className="flex-1 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50 transition-colors shadow-xs">
                      Add to Roster
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* PDF Preview Modal */}
            {showPreview && pdfPreview.length > 0 && (
              <div className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm flex items-center justify-center z-50 p-6">
                <div className="glass-panel p-6 w-full max-w-3xl max-h-[85vh] flex flex-col bg-white border border-slate-200 shadow-2xl rounded-2xl">
                  <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                    <h3 className="text-lg font-bold text-slate-900">PDF Import Preview</h3>
                    <button onClick={() => setShowPreview(false)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
                  </div>
                  <p className="text-xs text-slate-500 mb-3 bg-slate-50 p-2.5 rounded-lg border border-slate-100 flex items-center gap-4 flex-wrap">
                    <span><strong className="text-emerald-600">✓ Matched</strong> = found in the existing roster.</span>
                    <span><strong className="text-sky-600">🔵 Upload</strong> = matched from an earlier file in this upload.</span>
                    <span><strong className="text-amber-600">🟡 New</strong> = will be auto-added to roster.</span>
                  </p>
                  <div className="overflow-auto flex-1 custom-scrollbar border border-slate-100 rounded-xl">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 sticky top-0 border-b border-slate-100 text-slate-600 font-bold">
                        <tr>
                          <th className="px-3 py-2.5 text-left text-xs">Status</th>
                          <th className="px-3 py-2.5 text-left text-xs">Name from PDF</th>
                          <th className="px-3 py-2.5 text-left text-xs">Matched / Will Add As</th>
                          <th className="px-3 py-2.5 text-center text-xs">Date</th>
                          <th className="px-3 py-2.5 text-center text-xs">Hours</th>
                          <th className="px-3 py-2.5 text-center text-xs w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {pdfPreview.map((row, i) => (
                          <tr key={i} className={`border-b border-slate-100 ${row.is_new_trainee ? "bg-amber-50/30" : "bg-white"}`}>
                            <td className="px-3 py-2">
                              {row.is_new_trainee
                                ? <AlertCircle className="w-4 h-4 text-amber-500" />
                                : <CheckCircle className="w-4 h-4 text-emerald-500" />}
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-slate-800">{row.trainee_pdf}</td>
                            <td className="px-3 py-2 font-mono text-xs">
                              <div className="flex flex-col gap-1">
                                {row.trainee_matched
                                  ? <span className="text-blue-700 font-bold">{fullName(row.trainee_matched)}</span>
                                  : <span className="text-amber-700 font-semibold italic">Auto-add: {fullName(row.name_parts)}</span>}
                                {row.match_source === "current_upload" && (
                                  <span className="inline-flex items-center gap-1 w-fit rounded-full bg-sky-100 text-sky-700 px-2 py-0.5 font-semibold uppercase tracking-wide text-[10px]">
                                    <Users className="w-3 h-3" /> Earlier in this upload
                                  </span>
                                )}
                                {row.match_source === "existing_roster" && (
                                  <span className="inline-flex items-center gap-1 w-fit rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 font-semibold uppercase tracking-wide text-[10px]">
                                    <CheckCircle className="w-3 h-3" /> Existing roster
                                  </span>
                                )}
                                {row.match_source === "new_trainee" && (
                                  <span className="inline-flex items-center gap-1 w-fit rounded-full bg-amber-100 text-amber-700 px-2 py-0.5 font-semibold uppercase tracking-wide text-[10px]">
                                    <AlertCircle className="w-3 h-3" /> Will be added
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-center text-slate-600 text-xs">{row.date_display}</td>
                            <td className="px-3 py-2 text-center">
                              {row.hours === 0 ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-rose-50 text-rose-600 font-bold text-xs border border-rose-100">
                                  0 (Absent)
                                </span>
                              ) : (
                                <span className="font-bold text-blue-600">{row.hours}</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <button
                                onClick={() => setPdfPreview(prev => prev.filter((_, idx) => idx !== i))}
                                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
                                title="Remove this row"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex gap-3 mt-4 pt-3 border-t border-slate-100">
                    <button onClick={() => setShowPreview(false)}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-xl font-semibold text-sm border border-slate-200 transition-colors">Cancel</button>
                    <button onClick={handleApply} disabled={loading || pdfPreview.length === 0}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50 transition-colors shadow-xs">
                      ✓ Apply {pdfPreview.length} Record{pdfPreview.length !== 1 ? "s" : ""}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ═══ PIN-Protected Delete Batch Modal ═══ */}
      {deletePinModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => setDeletePinModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center">
                <Lock className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Delete Batch</h3>
                <p className="text-xs text-slate-500">This action is permanent and irreversible.</p>
              </div>
            </div>

            <div className="my-4 p-3 bg-rose-50 rounded-xl border border-rose-100">
              <p className="text-sm text-rose-700 font-semibold text-center">
                🗑 &quot;{deletePinModal.batch}&quot; and all its data will be deleted.
              </p>
            </div>

            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              <ShieldCheck className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
              Enter PIN to confirm
            </label>
            <input
              id="delete-batch-pin"
              type="password"
              autoFocus
              placeholder="Enter PIN…"
              value={pinInput}
              onChange={e => { setPinInput(e.target.value); setPinError(false); }}
              onKeyDown={e => { if (e.key === "Enter") handleConfirmDelete(); if (e.key === "Escape") setDeletePinModal(null); }}
              className={`w-full border rounded-xl px-4 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 transition-all ${
                pinError
                  ? "border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-200"
                  : "border-slate-300 bg-slate-50 text-slate-900 focus:border-blue-400 focus:ring-blue-100"
              }`}
            />
            {pinError && (
              <p className="text-xs text-rose-600 font-semibold mt-1.5 flex items-center gap-1">
                <X className="w-3 h-3" /> Incorrect PIN. Please try again.
              </p>
            )}

            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setDeletePinModal(null)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-xl font-semibold text-sm border border-slate-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={loading || !pinInput}
                className="flex-1 bg-rose-600 hover:bg-rose-700 text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50 transition-colors shadow-xs"
              >
                {loading ? "Deleting…" : "Delete Batch"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
