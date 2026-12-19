/** Central icon set (lucide-react v1 names) so renames stay in one place. */
export {
  Activity,
  ArrowRightLeft,
  ArrowUpDown,
  Bell,
  Calendar,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleExclamationPoint as CircleAlert,
  CirclePlay,
  CircleX,
  ClockArrowLeft as HistoryIcon,
  Clock,
  CloudUpload,
  Database,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  Film,
  FileSpreadsheet,
  GripVertical,
  HardDrive,
  ImageOff,
  Inbox,
  LayoutDashboard,
  ListChecks,
  LoaderCircle,
  LogOut,
  Menu,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shuffle,
  Sparkles,
  Trash,
  TriangleExclamationPoint as TriangleAlert,
  Undo2,
  Upload,
  X,
} from "lucide-react";

/** Simple camera-glyph used for "Instagram" (brand marks are not bundled in lucide v1). */
export function InstagramGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
    </svg>
  );
}
