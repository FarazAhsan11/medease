// CALL-06: the doctor's one-tap "running late" message. The database accepts
// only these choices (send_running_late, appointments_running_late_check).
export const RUNNING_LATE_MINUTES = [5, 10, 15, 20, 30] as const;

export type RunningLate = {
  minutes: number;
  sentAt: string;
};
