import { daysFromToday, formatDate } from '../format.js';
import { useText } from '../hooks.js';

export function DueDate({ date, done = false }: { date: string; done?: boolean }) {
  const { t, language } = useText();
  const days = daysFromToday(date);
  const text = formatDate(date, language);
  const overdue = days < 0 && !done;
  const label = overdue
    ? t('overdue', { date: text })
    : days === 0
      ? t('dueToday')
      : days === 1
        ? t('dueTomorrow')
        : t('dueOn', { date: text });
  return (
    <time dateTime={date} className={overdue ? 'overdue' : undefined}>
      {label}
    </time>
  );
}
