// The fixed world the eval runs in: same "today" and seed every time, so a change
// in the pass rate means the agent changed, not the data.
export const EVAL_TODAY = "2027-01-04"; // a Monday
export const EVAL_CALENDAR_END = "2027-03-04"; // EVAL_TODAY + SEED_HORIZON_DAYS - 1
