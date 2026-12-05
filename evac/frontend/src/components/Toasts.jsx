import { AnimatePresence, motion } from 'framer-motion';
import { useEvac } from '../App';

const styleByType = {
  info: 'border-l-[#1A73E8]',
  warn: 'border-l-[#F59E0B]',
  purple: 'border-l-[#9333EA]',
  error: 'border-l-[#D93025]',
};

export default function Toasts() {
  const { state } = useEvac();
  const isDark = state.theme === 'dark';

  return (
    <div className="pointer-events-none fixed top-4 left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-2">
      <AnimatePresence>
        {state.toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className={`rounded-xl border border-l-4 px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
              isDark
                ? 'border-slate-700 bg-slate-900/95 text-slate-100'
                : 'border-slate-200 bg-white/95 text-slate-800'
            } ${styleByType[t.type] || styleByType.info}`}
          >
            {t.message}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
