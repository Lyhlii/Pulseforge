import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, AudioLines, Check, ChevronDown, ChevronLeft,
  ChevronRight, ChevronUp, Circle, CircleHelp, Copy, Download, Dice5, Disc3, Eraser,
  FileJson, FileMusic, FolderOpen, GripVertical, HardDrive, Headphones, Keyboard, ListMusic,
  Maximize, Minimize, Minus, Music2, PanelRight, Pause, Pencil, Piano, Play, Plus, Redo2, Repeat2,
  Save, Shuffle, SlidersHorizontal, SlidersVertical, Sparkles, Square, Trash2, Undo2, Upload,
  Volume2, VolumeX, WandSparkles, X, Zap, AudioWaveform, BadgeCheck, MonitorPlay,
  ListStart, Layers3, Menu, RotateCcw, Drum, CircleDot, CheckCheck, Rows3, Gauge, Radio,
} from 'lucide';

const icons = {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, AudioLines, Check, ChevronDown, ChevronLeft,
  ChevronRight, ChevronUp, Circle, CircleHelp, Copy, Download, Dice5, Disc3, Eraser,
  FileJson, FileMusic, FolderOpen, GripVertical, HardDrive, Headphones, Keyboard, ListMusic,
  Maximize, Minimize, Minus, Music2, PanelRight, Pause, Pencil, Piano, Play, Plus, Redo2, Repeat2,
  Save, Shuffle, SlidersHorizontal, SlidersVertical, Sparkles, Square, Trash2, Undo2, Upload,
  Volume2, VolumeX, WandSparkles, X, Zap, AudioWaveform, BadgeCheck, MonitorPlay,
  ListStart, Layers3, Menu, RotateCcw, Drum, CircleDot, CheckCheck, Rows3, Gauge, Radio,
};

// All icon names and SVG attributes come from bundled Lucide definitions.
export function icon(name, size = 18) {
  if (!Object.hasOwn(icons, name)) throw new Error('Unknown icon: ' + name);
  const parts = icons[name].map(([tag, attrs]) => {
    const fields = Object.entries(attrs).map(([k, v]) => `${k}="${v}"`);
    return `<${tag} ${fields.join(' ')}/>`;
  });
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</svg>`;
}
