import React, { useMemo, useState, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  LayoutGrid,
  PackageCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { solarToVietnameseLunar, type LunarDateInfo } from '../../utils/vietnameseLunar';

type DayCategory = 'work' | 'week_off' | 'holiday' | 'inventory';

interface SpecialDateMeta {
  category: 'holiday' | 'inventory';
  labelEn: string;
  labelVi: string;
  /** Whether the date is counted as an off day (true) or highlighted working day (false). */
  isDayOff: boolean;
}

interface MonthMeta {
  monthIndex: number; // 0..11
  en: string;
  vi: string;
  note: string;
}

const CALENDAR_YEAR = 2027;
const PDF_ASSET_URL = '/assets/aistudio/2027_DMS_Working_Calendar_02__2__253307c8.pdf';
const NOTES_STORAGE_KEY = 'fih_dms_calendar_2027_notes';

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const WEEKDAY_FULL = [
  'Monday / Thứ Hai',
  'Tuesday / Thứ Ba',
  'Wednesday / Thứ Tư',
  'Thursday / Thứ Năm',
  'Friday / Thứ Sáu',
  'Saturday / Thứ Bảy',
  'Sunday / Chủ Nhật',
];

const MONTHS_META: MonthMeta[] = [
  { monthIndex: 0, en: 'JANUARY', vi: 'THÁNG 01', note: "01/01: New Year's Day (Tết Dương lịch)" },
  { monthIndex: 1, en: 'FEBRUARY', vi: 'THÁNG 02', note: '02/05 – 02/10: Lunar New Year (Tết Nguyên Đán)' },
  { monthIndex: 2, en: 'MARCH', vi: 'THÁNG 03', note: 'No public holidays (Không có ngày lễ)' },
  {
    monthIndex: 3,
    en: 'APRIL',
    vi: 'THÁNG 04',
    note: "04/16: Hung Kings' Anniversary (Giỗ Tổ Hùng Vương) | 30/04: Reunification Day (Giải phóng Miền Nam)",
  },
  { monthIndex: 4, en: 'MAY', vi: 'THÁNG 05', note: '05/01: International Labor Day (Quốc tế Lao động)' },
  { monthIndex: 5, en: 'JUNE', vi: 'THÁNG 06', note: 'No public holidays (Không có ngày lễ)' },
  {
    monthIndex: 6,
    en: 'JULY',
    vi: 'THÁNG 07',
    note: '07/27: War Invalids and Martyrs Day (Ngày Thương binh - Liệt sĩ)',
  },
  { monthIndex: 7, en: 'AUGUST', vi: 'THÁNG 08', note: 'No public holidays (Không có ngày lễ)' },
  { monthIndex: 8, en: 'SEPTEMBER', vi: 'THÁNG 09', note: '09/02 & 09/03: Vietnam National Day (Quốc khánh)' },
  { monthIndex: 9, en: 'OCTOBER', vi: 'THÁNG 10', note: 'No public holidays (Không có ngày lễ)' },
  { monthIndex: 10, en: 'NOVEMBER', vi: 'THÁNG 11', note: '11/24: Vietnamese Culture Day (Ngày Văn hóa Việt Nam)' },
  { monthIndex: 11, en: 'DECEMBER', vi: 'THÁNG 12', note: '12/29 – 12/31: Inventory Day (Kiểm kê)' },
];

const SPECIAL_DATES_2027: Record<string, SpecialDateMeta> = {
  '2027-01-01': {
    category: 'holiday',
    labelEn: "New Year's Day",
    labelVi: 'Tết Dương lịch',
    isDayOff: true,
  },
  '2027-02-05': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-02-06': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-02-07': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-02-08': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-02-09': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-02-10': {
    category: 'holiday',
    labelEn: 'Lunar New Year',
    labelVi: 'Tết Nguyên Đán',
    isDayOff: true,
  },
  '2027-04-16': {
    category: 'holiday',
    labelEn: "Hung Kings' Anniversary",
    labelVi: 'Giỗ Tổ Hùng Vương',
    isDayOff: true,
  },
  '2027-04-30': {
    category: 'holiday',
    labelEn: 'Reunification Day',
    labelVi: 'Giải phóng Miền Nam',
    isDayOff: true,
  },
  '2027-05-01': {
    category: 'holiday',
    labelEn: 'International Labor Day',
    labelVi: 'Quốc tế Lao động',
    isDayOff: true,
  },
  '2027-07-27': {
    category: 'holiday',
    labelEn: 'War Invalids and Martyrs Day (Working day)',
    labelVi: 'Ngày Thương binh - Liệt sĩ (Ngày làm việc)',
    isDayOff: false,
  },
  '2027-09-02': {
    category: 'holiday',
    labelEn: 'Vietnam National Day',
    labelVi: 'Quốc khánh',
    isDayOff: true,
  },
  '2027-09-03': {
    category: 'holiday',
    labelEn: 'Vietnam National Day',
    labelVi: 'Quốc khánh',
    isDayOff: true,
  },
  '2027-11-24': {
    category: 'holiday',
    labelEn: 'Vietnamese Culture Day',
    labelVi: 'Ngày Văn hóa Việt Nam',
    isDayOff: true,
  },
  '2027-12-29': {
    category: 'inventory',
    labelEn: 'Inventory Day',
    labelVi: 'Kiểm kê',
    isDayOff: false,
  },
  '2027-12-30': {
    category: 'inventory',
    labelEn: 'Inventory Day',
    labelVi: 'Kiểm kê',
    isDayOff: false,
  },
  '2027-12-31': {
    category: 'inventory',
    labelEn: 'Inventory Day',
    labelVi: 'Kiểm kê',
    isDayOff: false,
  },
};

const QUICK_EVENTS: Array<{
  dateKey: string;
  monthIndex: number;
  range: string;
  titleEn: string;
  titleVi: string;
  type: 'holiday' | 'inventory';
}> = [
  { dateKey: '2027-01-01', monthIndex: 0, range: '01/01', titleEn: "New Year's Day", titleVi: 'Tết Dương lịch', type: 'holiday' },
  { dateKey: '2027-02-05', monthIndex: 1, range: '02/05 – 02/10', titleEn: 'Lunar New Year', titleVi: 'Tết Nguyên Đán', type: 'holiday' },
  { dateKey: '2027-04-16', monthIndex: 3, range: '04/16', titleEn: "Hung Kings' Anniversary", titleVi: 'Giỗ Tổ Hùng Vương', type: 'holiday' },
  { dateKey: '2027-04-30', monthIndex: 3, range: '04/30', titleEn: 'Reunification Day', titleVi: 'Giải phóng Miền Nam', type: 'holiday' },
  { dateKey: '2027-05-01', monthIndex: 4, range: '05/01', titleEn: 'International Labor Day', titleVi: 'Quốc tế Lao động', type: 'holiday' },
  { dateKey: '2027-07-27', monthIndex: 6, range: '07/27', titleEn: 'War Invalids & Martyrs Day', titleVi: 'Thương binh - Liệt sĩ (Làm việc)', type: 'holiday' },
  { dateKey: '2027-09-02', monthIndex: 8, range: '09/02 – 09/03', titleEn: 'Vietnam National Day', titleVi: 'Quốc khánh', type: 'holiday' },
  { dateKey: '2027-11-24', monthIndex: 10, range: '11/24', titleEn: 'Vietnamese Culture Day', titleVi: 'Ngày Văn hóa Việt Nam', type: 'holiday' },
  { dateKey: '2027-12-29', monthIndex: 11, range: '12/29 – 12/31', titleEn: 'Inventory Day', titleVi: 'Kiểm kê', type: 'inventory' },
];

interface CalendarDayCell {
  dateKey: string;
  year: number;
  monthIndex: number;
  day: number;
  isCurrentMonth: boolean;
  mondayIndex: number; // 0=Mon..6=Sun
  category: DayCategory;
  isDayOff: boolean;
  special?: SpecialDateMeta;
  lunar: LunarDateInfo;
}

interface CalendarWeekRow {
  days: CalendarDayCell[];
  offCount: number;
  workCount: number;
}

interface BuiltMonthData {
  meta: MonthMeta;
  weeks: CalendarWeekRow[];
  totalDays: number;
  offCount: number;
  workCount: number;
}

function toDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function getMondayIndex(date: Date): number {
  const jsDay = date.getDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 6 : jsDay - 1;
}

function buildDayCell(
  year: number,
  monthIndex: number,
  day: number,
  isCurrentMonth: boolean
): CalendarDayCell {
  const d = new Date(year, monthIndex, day);
  const mondayIndex = getMondayIndex(d);
  const dateKey = toDateKey(d.getFullYear(), d.getMonth(), d.getDate());
  const special = d.getFullYear() === CALENDAR_YEAR ? SPECIAL_DATES_2027[dateKey] : undefined;
  const isSunday = mondayIndex === 6;

  let category: DayCategory = 'work';
  let isDayOff = false;

  if (special) {
    category = special.category;
    isDayOff = special.isDayOff;
  } else if (isSunday) {
    category = 'week_off';
    isDayOff = true;
  }

  const lunar = solarToVietnameseLunar(d.getDate(), d.getMonth() + 1, d.getFullYear());

  return {
    dateKey,
    year: d.getFullYear(),
    monthIndex: d.getMonth(),
    day: d.getDate(),
    isCurrentMonth,
    mondayIndex,
    category,
    isDayOff,
    special,
    lunar,
  };
}

function buildCalendar2027(): BuiltMonthData[] {
  return MONTHS_META.map((meta) => {
    const firstOfMonth = new Date(CALENDAR_YEAR, meta.monthIndex, 1);
    const totalDays = new Date(CALENDAR_YEAR, meta.monthIndex + 1, 0).getDate();
    const leadingOffset = getMondayIndex(firstOfMonth);
    const totalCellsNeeded = leadingOffset + totalDays;
    const numWeeks = Math.ceil(totalCellsNeeded / 7);

    const weeks: CalendarWeekRow[] = [];
    let monthOff = 0;
    let monthWork = 0;

    for (let w = 0; w < numWeeks; w++) {
      const days: CalendarDayCell[] = [];
      let offCount = 0;
      let workCount = 0;

      for (let col = 0; col < 7; col++) {
        const offset = w * 7 + col - leadingOffset;
        const isCurrentMonth = offset >= 0 && offset < totalDays;
        const cell = buildDayCell(CALENDAR_YEAR, meta.monthIndex, offset + 1, isCurrentMonth);
        days.push(cell);
        if (isCurrentMonth) {
          if (cell.isDayOff) {
            offCount += 1;
            monthOff += 1;
          } else {
            workCount += 1;
            monthWork += 1;
          }
        }
      }

      weeks.push({ days, offCount, workCount });
    }

    return {
      meta,
      weeks,
      totalDays,
      offCount: monthOff,
      workCount: monthWork,
    };
  });
}

function loadSavedNotes(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export const CelestialCalendarPage: React.FC = () => {
  const months = useMemo(() => buildCalendar2027(), []);

  const annualTotals = useMemo(() => {
    let totalDays = 0;
    let workDays = 0;
    let offDays = 0;
    months.forEach((m) => {
      totalDays += m.totalDays;
      workDays += m.workCount;
      offDays += m.offCount;
    });
    const holidayOffCount = Object.values(SPECIAL_DATES_2027).filter(
      (s) => s.category === 'holiday' && s.isDayOff
    ).length;
    const inventoryCount = Object.values(SPECIAL_DATES_2027).filter(
      (s) => s.category === 'inventory'
    ).length;
    return { totalDays, workDays, offDays, holidayOffCount, inventoryCount };
  }, [months]);

  const todayKey = useMemo(() => {
    const now = new Date();
    return toDateKey(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const [viewMode, setViewMode] = useState<'year' | 'month'>('year');
  const [focusedMonth, setFocusedMonth] = useState<number>(() => {
    const now = new Date();
    return now.getFullYear() === CALENDAR_YEAR ? now.getMonth() : 0;
  });
  const [selectedDateKey, setSelectedDateKey] = useState<string>('2027-02-05');
  const [statusFilter, setStatusFilter] = useState<'all' | DayCategory>('all');
  const [showLunar, setShowLunar] = useState<boolean>(true);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [notesByDate, setNotesByDate] = useState<Record<string, string>>(loadSavedNotes);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    setNoteDraft(notesByDate[selectedDateKey] || '');
  }, [selectedDateKey, notesByDate]);

  useEffect(() => {
    if (!showPdfModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPdfModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPdfModal]);

  const selectedCell = useMemo<CalendarDayCell>(() => {
    const [y, m, d] = selectedDateKey.split('-').map(Number);
    if (!y || !m || !d) return buildDayCell(CALENDAR_YEAR, 0, 1, true);
    return buildDayCell(y, m - 1, d, true);
  }, [selectedDateKey]);

  const selectedMonthData = months[selectedCell.monthIndex] ?? months[0];

  const handleSelectCell = (cell: CalendarDayCell) => {
    if (cell.year !== CALENDAR_YEAR) return;
    setSelectedDateKey(cell.dateKey);
    setFocusedMonth(cell.monthIndex);
  };

  const handleSaveNote = () => {
    const trimmed = noteDraft.trim();
    const next = { ...notesByDate };
    if (trimmed) {
      next[selectedDateKey] = trimmed;
    } else {
      delete next[selectedDateKey];
    }
    setNotesByDate(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
    }
  };

  const getCellStyle = (cell: CalendarDayCell, compact: boolean) => {
    const isSelected = cell.isCurrentMonth && cell.dateKey === selectedDateKey;
    const isToday = cell.isCurrentMonth && cell.dateKey === todayKey;
    const isDimmedByFilter =
      cell.isCurrentMonth && statusFilter !== 'all' && cell.category !== statusFilter;

    if (!cell.isCurrentMonth) {
      return 'text-slate-600/45 bg-transparent border-transparent cursor-default';
    }

    let base = 'bg-[#12141c] text-slate-200 border-slate-800/70 hover:border-blue-500/60';
    if (cell.category === 'week_off') {
      base = 'bg-slate-700/35 text-slate-300 border-slate-700/60 hover:border-slate-500';
    } else if (cell.category === 'holiday') {
      base = 'bg-rose-500/20 text-rose-200 border-rose-500/40 font-bold hover:border-rose-400';
    } else if (cell.category === 'inventory') {
      base = 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40 font-bold hover:border-cyan-400';
    }

    const ring = isSelected
      ? ' ring-2 ring-blue-500 z-10 shadow-sm'
      : isToday
        ? ' ring-1 ring-emerald-400'
        : '';
    const dim = isDimmedByFilter ? ' opacity-25' : '';
    const size = compact
      ? showLunar
        ? 'h-10 text-[11px] flex-col gap-0.5 leading-none'
        : 'h-8 text-[11px]'
      : 'h-20 sm:h-[88px] p-2 flex-col items-start justify-between';

    return `${base}${ring}${dim} ${size} border transition-all cursor-pointer`;
  };

  const renderMonthCard = (month: BuiltMonthData, compact: boolean) => (
    <div
      key={month.meta.monthIndex}
      className="bg-[#181a24] border border-slate-700/60 rounded-xl overflow-hidden shadow-lg flex flex-col"
    >
      {/* Navy Month Header (matches PDF header layout) */}
      <div className="px-3 py-2 bg-[#1c202e] border-b border-slate-700/70 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setFocusedMonth(month.meta.monthIndex);
            setViewMode('month');
          }}
          className="text-left group cursor-pointer"
          title="Open month focus view"
        >
          <div className="text-xs font-extrabold tracking-wide text-white group-hover:text-blue-300 transition-colors">
            {month.meta.en}{' '}
            <span className="text-slate-400 font-semibold">| {month.meta.vi}</span>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px]">
          <span className="px-2 py-0.5 rounded bg-slate-700/50 border border-slate-600/60 text-slate-200 font-semibold">
            Off: {month.offCount}
          </span>
          <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-semibold">
            Work: {month.workCount}
          </span>
        </div>
      </div>

      {/* Weekday Header + Weekly Off/Work Summary Columns */}
      <div className="p-2.5 flex-1">
        <div className="grid grid-cols-9 gap-1 text-center text-[10px] font-bold pb-1.5 border-b border-slate-800/80 mb-1.5">
          {WEEKDAY_HEADERS.map((wd, idx) => (
            <span
              key={wd}
              className={idx === 6 ? 'text-rose-400' : 'text-slate-400'}
            >
              {wd}
            </span>
          ))}
          <span className="text-slate-300 border-l border-slate-800 pl-0.5 leading-tight" title="Off/Holiday days in week">
            Off
          </span>
          <span className="text-emerald-400 leading-tight" title="Working days in week">
            Work
          </span>
        </div>

        <div className="space-y-1">
          {month.weeks.map((week, wIdx) => (
            <div key={wIdx} className="grid grid-cols-9 gap-1 items-center">
              {week.days.map((cell) => {
                const hasNote = Boolean(cell.isCurrentMonth && notesByDate[cell.dateKey]);
                const titleParts = [cell.dateKey, cell.lunar.fullLabel];
                if (cell.special) titleParts.push(`${cell.special.labelEn} (${cell.special.labelVi})`);
                else if (cell.category === 'week_off') titleParts.push('Week Off / Chủ Nhật');
                else titleParts.push('Work day / Ngày làm việc');
                if (hasNote) titleParts.push(`Note: ${notesByDate[cell.dateKey]}`);

                const lunarAccentClass = cell.lunar.isFirstOfLunarMonth
                  ? cell.category === 'holiday'
                    ? 'text-rose-200 font-bold'
                    : 'text-rose-400 font-bold'
                  : cell.category === 'holiday'
                    ? 'text-rose-200/85'
                    : cell.category === 'inventory'
                      ? 'text-cyan-200/85'
                      : cell.category === 'week_off'
                        ? 'text-slate-300/80'
                        : 'text-slate-400';

                return (
                  <button
                    key={`${wIdx}-${cell.dateKey}`}
                    type="button"
                    disabled={!cell.isCurrentMonth}
                    onClick={() => handleSelectCell(cell)}
                    title={cell.isCurrentMonth ? titleParts.join(' · ') : undefined}
                    className={`relative rounded-md flex items-center justify-center font-mono ${getCellStyle(cell, compact)}`}
                  >
                    {compact ? (
                      <>
                        <span className={showLunar ? 'text-[11px] font-bold leading-none' : ''}>
                          {cell.day}
                        </span>
                        {showLunar && cell.isCurrentMonth && (
                          <span className={`text-[8.5px] leading-none tracking-tight ${lunarAccentClass}`}>
                            {cell.lunar.compactLabel}
                          </span>
                        )}
                        {hasNote && (
                          <span className="w-1 h-1 rounded-full bg-amber-400 absolute top-0.5 right-0.5" />
                        )}
                      </>
                    ) : (
                      <>
                        <div className="w-full flex items-start justify-between gap-1">
                          <div className="flex flex-col items-start leading-tight">
                            <span className="text-xs font-bold">{cell.day}</span>
                            {showLunar && cell.isCurrentMonth && (
                              <span className={`text-[10px] leading-none mt-0.5 ${lunarAccentClass}`}>
                                {cell.lunar.compactLabel}
                              </span>
                            )}
                          </div>
                          {hasNote && (
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0 mt-0.5" />
                          )}
                        </div>
                        {cell.isCurrentMonth && cell.special && (
                          <span className="text-[9.5px] leading-tight line-clamp-2 text-left font-sans font-medium opacity-95">
                            {cell.special.labelVi}
                          </span>
                        )}
                        {cell.isCurrentMonth && !cell.special && cell.category === 'week_off' && (
                          <span className="text-[9px] font-sans text-slate-400">Off</span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}

              {/* Weekly Off / Work Subtotal Cells */}
              <div
                className={`${
                  compact ? (showLunar ? 'h-10' : 'h-8') + ' text-[10.5px]' : 'h-20 sm:h-[88px] text-xs'
                } border-l border-slate-800/80 pl-0.5 flex items-center justify-center font-mono font-semibold text-slate-300`}
              >
                {week.offCount}
              </div>
              <div
                className={`${
                  compact ? (showLunar ? 'h-10' : 'h-8') + ' text-[10.5px]' : 'h-20 sm:h-[88px] text-xs'
                } flex items-center justify-center font-mono font-semibold text-emerald-300`}
              >
                {week.workCount}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Month Footer Bilingual Note */}
      <div className="px-3 py-1.5 bg-[#12141c] border-t border-slate-800 text-[10.5px] text-slate-300 flex items-center gap-1.5">
        <Info className="w-3 h-3 text-rose-400 shrink-0" />
        <span className="truncate" title={month.meta.note}>
          {month.meta.note}
        </span>
      </div>
    </div>
  );

  const focusedMonthData = months[focusedMonth] ?? months[0];

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight flex flex-wrap items-center gap-2">
            <CalendarDays className="w-5 h-5 text-blue-400 shrink-0" />
            <span>FUSHAN DMS PRODUCTION WORKING CALENDAR</span>
            <span className="px-2 py-0.5 text-[10.5px] font-mono bg-blue-500/20 text-blue-300 border border-blue-500/40 rounded">
              2027
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Lịch sản xuất năm 2027 · Click any date to inspect details or add local shift notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 bg-[#181a24] border border-slate-700/70 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('year')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'year'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Full Year</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'month'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              <span>Month Focus</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowLunar((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              showLunar
                ? 'bg-rose-500/15 border-rose-500/45 text-rose-300'
                : 'bg-[#181a24] hover:bg-slate-800 border-slate-700/70 text-slate-400'
            }`}
            title="Show/hide Vietnamese lunar calendar (GMT+7)"
          >
            <span>Âm lịch: {showLunar ? 'ON' : 'OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPdfModal(true)}
            className="px-3 py-1.5 rounded-lg bg-[#181a24] hover:bg-slate-800 border border-slate-700/70 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-rose-400" />
            <span>Original PDF</span>
          </button>
        </div>
      </div>

      {/* Annual KPI Summary Strip (matches PDF top bar) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-400">Total Days / Tổng số ngày</p>
            <p className="text-2xl font-extrabold font-mono text-white mt-0.5">
              {annualTotals.totalDays}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center">
            <CalendarDays className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-[#181a24] border border-emerald-500/30 rounded-xl p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-400">Work Days / Ngày làm việc</p>
            <p className="text-2xl font-extrabold font-mono text-emerald-400 mt-0.5">
              {annualTotals.workDays}
            </p>
          </div>
          <div className="text-right">
            <span className="text-[11px] font-mono font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded">
              {((annualTotals.workDays / annualTotals.totalDays) * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="bg-[#181a24] border border-rose-500/30 rounded-xl p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-400">Off / Holiday / Ngày nghỉ</p>
            <p className="text-2xl font-extrabold font-mono text-rose-400 mt-0.5">
              {annualTotals.offDays}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
            <Sun className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-[#181a24] border border-cyan-500/30 rounded-xl p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-400">Holidays &amp; Inventory</p>
            <p className="text-sm font-bold text-white mt-1 font-mono">
              <span className="text-rose-300">{annualTotals.holidayOffCount} off</span>
              <span className="text-slate-500 mx-1.5">·</span>
              <span className="text-cyan-300">{annualTotals.inventoryCount} inv</span>
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 flex items-center justify-center">
            <PackageCheck className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Status Notes / Interactive Filter Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#181a24] border border-slate-700/60 rounded-xl px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-400 mr-1">
            Status Notes / Chú thích:
          </span>
          {(
            [
              { id: 'all', label: 'All Days', swatch: 'bg-blue-500' },
              { id: 'work', label: 'Work day', swatch: 'bg-[#12141c] border border-slate-500' },
              { id: 'week_off', label: 'Week Off / Chủ Nhật', swatch: 'bg-slate-600' },
              { id: 'holiday', label: 'Holiday / Lễ, Tết', swatch: 'bg-rose-500/70' },
              { id: 'inventory', label: 'Inventory / Kiểm kê', swatch: 'bg-cyan-500/70' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                statusFilter === item.id
                  ? 'bg-blue-600/20 border-blue-500/60 text-white'
                  : 'bg-[#12141c] border-slate-800 text-slate-300 hover:border-slate-600'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-sm ${item.swatch}`} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <span className="text-[11px] text-slate-400 font-mono">
          {Object.keys(notesByDate).length} saved note(s)
        </span>
      </div>

      {/* Main Content */}
      {viewMode === 'year' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* 12 Months Grid (2 columns like PDF) */}
          <div className="xl:col-span-9 grid grid-cols-1 md:grid-cols-2 gap-4">
            {months.map((m) => renderMonthCard(m, true))}
          </div>

          {/* Right Sticky Inspector & Key Holidays List */}
          <div className="xl:col-span-3 space-y-4 xl:sticky xl:top-20">
            {/* Selected Day Card */}
            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4 space-y-3 shadow-lg">
              <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
                <div>
                  <p className="text-[10.5px] font-mono text-slate-400">
                    {selectedCell.dateKey}
                  </p>
                  <p className="text-[11px] font-semibold text-rose-400 mt-0.5">
                    {selectedCell.lunar.fullLabel}
                  </p>
                  <h3 className="text-sm font-bold text-white mt-0.5">
                    {WEEKDAY_FULL[selectedCell.mondayIndex]}
                  </h3>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                    selectedCell.category === 'holiday'
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      : selectedCell.category === 'inventory'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : selectedCell.category === 'week_off'
                          ? 'bg-slate-700/60 text-slate-200 border border-slate-600'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                  }`}
                >
                  {selectedCell.isDayOff ? 'Off' : 'Work'}
                </span>
              </div>

              {selectedCell.special ? (
                <div
                  className={`p-2.5 rounded-lg border text-xs space-y-0.5 ${
                    selectedCell.category === 'inventory'
                      ? 'bg-cyan-500/10 border-cyan-500/35 text-cyan-200'
                      : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                  }`}
                >
                  <p className="font-bold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>{selectedCell.special.labelEn}</span>
                  </p>
                  <p className="text-[11px] opacity-85">{selectedCell.special.labelVi}</p>
                </div>
              ) : (
                <p className="text-xs text-slate-300">
                  {selectedCell.category === 'week_off'
                    ? 'Standard Sunday rest day (Chủ Nhật nghỉ hàng tuần).'
                    : 'Standard production working day (Ngày sản xuất bình thường).'}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="px-2.5 py-1.5 rounded-lg bg-[#12141c] border border-slate-800">
                  <span className="text-slate-400 block text-[10px] font-sans">Month Work</span>
                  <span className="font-bold text-emerald-400">{selectedMonthData.workCount} days</span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-[#12141c] border border-slate-800">
                  <span className="text-slate-400 block text-[10px] font-sans">Month Off</span>
                  <span className="font-bold text-rose-400">{selectedMonthData.offCount} days</span>
                </div>
              </div>

              {/* Personal / Plant Note (localStorage) */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <label className="text-[11px] font-semibold text-slate-300 block">
                  Shift / Maintenance Note (Local)
                </label>
                <textarea
                  rows={2}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Add note for this date..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#12141c] border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500 resize-none"
                />
                <div className="flex justify-end gap-1.5">
                  {notesByDate[selectedDateKey] && (
                    <button
                      type="button"
                      onClick={() => {
                        setNoteDraft('');
                        const next = { ...notesByDate };
                        delete next[selectedDateKey];
                        setNotesByDate(next);
                        localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
                      }}
                      className="px-2.5 py-1 rounded-md text-[11px] text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveNote}
                    className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            </div>

            {/* Key Holidays & Inventory Quick Jump */}
            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4 space-y-2.5 shadow-lg">
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                2027 Key Dates
              </h4>
              <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-0.5">
                {QUICK_EVENTS.map((ev) => (
                  <button
                    key={ev.dateKey}
                    type="button"
                    onClick={() => {
                      setSelectedDateKey(ev.dateKey);
                      setFocusedMonth(ev.monthIndex);
                    }}
                    className={`w-full text-left p-2 rounded-lg border transition-colors cursor-pointer ${
                      selectedDateKey === ev.dateKey
                        ? 'bg-blue-600/15 border-blue-500/50'
                        : 'bg-[#12141c] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span
                        className={`font-mono font-bold ${
                          ev.type === 'inventory' ? 'text-cyan-300' : 'text-rose-300'
                        }`}
                      >
                        {ev.range}
                      </span>
                      <span
                        className={`text-[9.5px] uppercase font-bold ${
                          ev.type === 'inventory' ? 'text-cyan-400' : 'text-rose-400'
                        }`}
                      >
                        {ev.type === 'inventory' ? 'Inventory' : 'Holiday'}
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-white mt-0.5">
                      {ev.titleEn}
                    </p>
                    <p className="text-[10px] text-slate-400">{ev.titleVi}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Month Focus View */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#181a24] border border-slate-700/60 rounded-xl px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFocusedMonth((prev) => (prev + 11) % 12)}
                className="p-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-sm font-bold text-white min-w-[190px] text-center">
                {focusedMonthData.meta.en} · {focusedMonthData.meta.vi}
              </span>
              <button
                type="button"
                onClick={() => setFocusedMonth((prev) => (prev + 1) % 12)}
                className="p-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1">
              {MONTHS_META.map((m) => (
                <button
                  key={m.monthIndex}
                  type="button"
                  onClick={() => setFocusedMonth(m.monthIndex)}
                  className={`px-2 py-1 rounded text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                    focusedMonth === m.monthIndex
                      ? 'bg-blue-600 text-white'
                      : 'bg-[#12141c] text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  T{String(m.monthIndex + 1).padStart(2, '0')}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-9">{renderMonthCard(focusedMonthData, false)}</div>
            <div className="lg:col-span-3 space-y-4">
              <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4 space-y-3 shadow-lg">
                <div className="pb-2 border-b border-slate-800">
                  <p className="text-[11px] font-mono text-slate-400">{selectedCell.dateKey}</p>
                  <p className="text-[11px] font-semibold text-rose-400 mt-0.5">
                    {selectedCell.lunar.fullLabel}
                  </p>
                  <h3 className="text-sm font-bold text-white mt-0.5">
                    {WEEKDAY_FULL[selectedCell.mondayIndex]}
                  </h3>
                </div>
                {selectedCell.special ? (
                  <div
                    className={`p-2.5 rounded-lg border text-xs ${
                      selectedCell.category === 'inventory'
                        ? 'bg-cyan-500/10 border-cyan-500/35 text-cyan-200'
                        : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                    }`}
                  >
                    <p className="font-bold">{selectedCell.special.labelEn}</p>
                    <p className="text-[11px] opacity-85">{selectedCell.special.labelVi}</p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300">
                    {selectedCell.category === 'week_off'
                      ? 'Sunday rest day (Chủ Nhật nghỉ).'
                      : 'Working day (Ngày làm việc).'}
                  </p>
                )}

                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <label className="text-[11px] font-semibold text-slate-300 block">
                    Shift / Maintenance Note (Local)
                  </label>
                  <textarea
                    rows={3}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Add note for this date..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#12141c] border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500 resize-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={handleSaveNote}
                      className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save Note
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inline Original PDF Viewer Modal */}
      {showPdfModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPdfModal(false);
          }}
        >
          <div className="w-full max-w-5xl h-[88vh] bg-[#181a24] border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col">
            <div className="px-5 py-3 border-b border-slate-800 bg-[#1c202e] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-rose-400" />
                <span className="text-sm font-bold text-white">
                  2027 DMS Working Calendar (Original PDF)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={PDF_ASSET_URL}
                  download="2027_DMS_Working_Calendar.pdf"
                  className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                >
                  Download PDF
                </a>
                <button
                  type="button"
                  onClick={() => setShowPdfModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Close PDF viewer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              src={PDF_ASSET_URL}
              title="2027 DMS Working Calendar PDF"
              className="w-full flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
};
