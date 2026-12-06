/**
 * Domyślny interwał sprawdzania reguł harmonogramu (30 s, z deduplikacją po minucie).
 */
export const DEFAULT_SCHEDULE_CHECK_INTERVAL_MS = 30_000;

/**
 * @interface ScheduleTimeContext
 * @property {number} dayIndex - Dzień tygodnia w formacie aplikacji/schematów: 0 = Poniedziałek, ..., 6 = Niedziela.
 * @property {string} currentTime - Aktualna godzina w formacie `HH:mm`.
 * @property {string} minuteKey - Unikalny klucz minuty (`YYYY-MM-DD-HH:mm`) zapobiegający wielokrotnemu wykonaniu w tej samej minucie.
 * @description Interfejs reprezentujący kontekst czasu dla harmonogramu, używany do oceny reguł i zapobiegania powtórzeniom w tej samej minucie.
 */
export interface ScheduleTimeContext {
  dayIndex: number;
  currentTime: string;
  minuteKey: string;
}

/**
 * @const getScheduleTimeContext
 * @description Wylicza kontekst czasu (dzień tygodnia 0-6 od poniedziałku, `HH:mm` oraz klucz minuty) dla Date
 *
 * @param now - Opcjonalna data referencyjna (domyślnie bieżący czas systemowy).
 * @returns {ScheduleTimeContext} - Obiekt kontekstu czasu harmonogramu.
 */
export const getScheduleTimeContext = (now: Date = new Date()): ScheduleTimeContext => {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const currentTime = `${hours}:${minutes}`;
  const dayIndex = (now.getDay() + 6) % 7;
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const minuteKey = `${now.getFullYear()}-${month}-${day}-${currentTime}`;

  return { dayIndex, currentTime, minuteKey };
};

/**
 * @const resolveTargetStateForRule
 * @description Określa docelowy stan (`1` przy `startTime`, `0` przy `endTime`, lub `null`) dla danej reguły i godziny.
 *
 * @param rule - Reguła zawierająca pola `startTime` i `endTime` w formacie `HH:mm`.
 * @param currentTime - Aktualna godzina w formacie `HH:mm`.
 * @returns {0 | 1 | null - `1`} (włącz/otwórz), `0` (wyłącz/zamknij) lub `null`, jeśli godzina nie pasuje.
 */
export const resolveTargetStateForRule = (
  rule: { startTime: string; endTime: string },
  currentTime: string,
): 0 | 1 | null => {
  if (rule.startTime === rule.endTime) {
    return null;
  }
  if (rule.startTime === currentTime) {
    return 1;
  }
  if (rule.endTime === currentTime) {
    return 0;
  }
  return null;
};
