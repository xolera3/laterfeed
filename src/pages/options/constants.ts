/** Named constants and preset choices for the options page. */

export interface PresetOption<T extends string | number> {
  value: T;
  label: string;
}

export const SYNC_INTERVAL_PRESETS: readonly PresetOption<string>[] = [
  { value: '5', label: 'Every 5 minutes' },
  { value: '10', label: 'Every 10 minutes' },
  { value: '15', label: 'Every 15 minutes' },
  { value: '30', label: 'Every 30 minutes (Default)' },
  { value: '45', label: 'Every 45 minutes' },
  { value: '60', label: 'Every 1 hour' },
  { value: '120', label: 'Every 2 hours' },
  { value: '180', label: 'Every 3 hours' },
  { value: '360', label: 'Every 6 hours' },
  { value: '720', label: 'Every 12 hours' },
  { value: '1440', label: 'Every 24 hours' },
] as const;

export const MAX_VIDEOS_PRESETS: readonly PresetOption<number>[] = [
  { value: 50, label: '50 videos' },
  { value: 100, label: '100 videos' },
  { value: 200, label: '200 videos' },
  { value: 500, label: '500 videos (Default)' },
  { value: 1000, label: '1000 videos' },
  { value: 2000, label: '2000 videos' },
  { value: 5000, label: '5000 videos' },
] as const;

export const FULL_SYNC_INTERVAL_PRESETS: readonly PresetOption<string>[] = [
  { value: '60', label: 'Every 1 hour' },
  { value: '360', label: 'Every 6 hours' },
  { value: '720', label: 'Every 12 hours' },
  { value: '1440', label: 'Every 24 hours (Default)' },
  { value: '2880', label: 'Every 2 days' },
  { value: '10080', label: 'Every 7 days' },
] as const;
