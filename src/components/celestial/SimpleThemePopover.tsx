import React, { useState, useRef, useEffect } from 'react';
import { Palette, RotateCcw, Check } from 'lucide-react';
import {
  SimpleThemePrefs,
  DEFAULT_SIMPLE_THEME,
  ACCENT_COLOR_PRESETS,
  FONT_COLOR_PRESETS,
} from './simpleThemeConfig';

interface SimpleThemePopoverProps {
  prefs: SimpleThemePrefs;
  onChange: (next: SimpleThemePrefs) => void;
}

export const SimpleThemePopover: React.FC<SimpleThemePopoverProps> = ({
  prefs,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const isDefault =
    prefs.accentColor.toLowerCase() === DEFAULT_SIMPLE_THEME.accentColor.toLowerCase() &&
    prefs.fontColor.toLowerCase() === DEFAULT_SIMPLE_THEME.fontColor.toLowerCase();

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors cursor-pointer"
        style={{ color: prefs.fontColor }}
        title="Customize font & accent colors"
      >
        <Palette className="w-3.5 h-3.5 shrink-0" style={{ color: prefs.accentColor }} />
        <span className="hidden sm:inline">Color</span>
        <span className="flex items-center gap-0.5 ml-0.5">
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/15"
            style={{ backgroundColor: prefs.accentColor }}
          />
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/15"
            style={{ backgroundColor: prefs.fontColor }}
          />
        </span>
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl p-4 z-50 space-y-4 simple-popover-surface"
          style={{ color: prefs.fontColor }}
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <div className="flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5" style={{ color: prefs.accentColor }} />
              <span className="text-xs font-bold">Theme &amp; Font Colors</span>
            </div>
            <button
              type="button"
              onClick={() => onChange(DEFAULT_SIMPLE_THEME)}
              disabled={isDefault}
              className="flex items-center gap-1 text-[10.5px] font-medium text-slate-500 hover:text-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-default"
              title="Reset to default Simple colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {/* Font / Text Color Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold">Font Color</span>
              <span className="font-mono text-[10px] text-slate-500 uppercase">
                {prefs.fontColor}
              </span>
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              {FONT_COLOR_PRESETS.map((preset) => {
                const active =
                  prefs.fontColor.toLowerCase() === preset.value.toLowerCase();
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => onChange({ ...prefs, fontColor: preset.value })}
                    title={preset.name}
                    className={`w-6 h-6 rounded-full flex items-center justify-center border transition-transform hover:scale-110 cursor-pointer ${
                      active ? 'ring-2 ring-offset-1 ring-slate-400 border-white' : 'border-black/15'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  >
                    {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100 transition-colors">
              <span className="text-[11px] font-medium text-slate-600">Custom font color</span>
              <input
                type="color"
                value={prefs.fontColor}
                onChange={(e) => onChange({ ...prefs, fontColor: e.target.value })}
                className="w-6 h-5 rounded border-0 bg-transparent cursor-pointer p-0"
              />
            </label>
          </div>

          {/* Accent Color Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold">Accent Color</span>
              <span className="font-mono text-[10px] text-slate-500 uppercase">
                {prefs.accentColor}
              </span>
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              {ACCENT_COLOR_PRESETS.map((preset) => {
                const active =
                  prefs.accentColor.toLowerCase() === preset.value.toLowerCase();
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => onChange({ ...prefs, accentColor: preset.value })}
                    title={preset.name}
                    className={`w-6 h-6 rounded-full flex items-center justify-center border transition-transform hover:scale-110 cursor-pointer ${
                      active ? 'ring-2 ring-offset-1 ring-slate-400 border-white' : 'border-black/15'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  >
                    {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100 transition-colors">
              <span className="text-[11px] font-medium text-slate-600">Custom accent color</span>
              <input
                type="color"
                value={prefs.accentColor}
                onChange={(e) => onChange({ ...prefs, accentColor: e.target.value })}
                className="w-6 h-5 rounded border-0 bg-transparent cursor-pointer p-0"
              />
            </label>
          </div>

          {/* Live Preview Strip */}
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Preview
              </div>
              <div className="text-sm font-bold tabular-nums" style={{ color: prefs.fontColor }}>
                97.45% FPY
              </div>
            </div>
            <span
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white simple-keep-white"
              style={{ backgroundColor: prefs.accentColor }}
            >
              Active
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
