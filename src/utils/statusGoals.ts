import type { HealthDailyPoint } from './siteStatus';

export const GOAL_KEYS = ['steps', 'sleepMinutes', 'exerciseMinutes'] as const;
export type GoalKey = typeof GOAL_KEYS[number];
export type HealthGoals = Record<GoalKey, number>;

// Baselines for display only. Site owners can change all three together.
export const DEFAULT_GOALS: HealthGoals = { steps: 8000, sleepMinutes: 480, exerciseMinutes: 30 };
export const MAX_GOALS: HealthGoals = { steps: 100000, sleepMinutes: 1440, exerciseMinutes: 1440 };

export function parseGoals(input: unknown): HealthGoals | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const candidate = input as Partial<HealthGoals>;
  const goals = { ...DEFAULT_GOALS };
  for (const key of GOAL_KEYS) {
    const value = candidate[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_GOALS[key]) return null;
    goals[key] = value;
  }
  return goals;
}

export function goalState(row: HealthDailyPoint | undefined, key: GoalKey, goals: HealthGoals, today: string) {
  const value = row?.[key];
  if (value == null || (key === 'sleepMinutes' && value === 0)) return 'missing';
  if (value >= goals[key]) return 'met';
  return row?.date === today && key !== 'sleepMinutes' ? 'pending' : 'below';
}

export function goalCount(rows: HealthDailyPoint[], key: GoalKey, goals: HealthGoals, today: string) {
  let met = 0;
  let complete = 0;
  for (const row of rows) {
    const state = goalState(row, key, goals, today);
    if (state === 'met') met++;
    if (state === 'met' || state === 'below') complete++;
  }
  return { met, complete };
}
